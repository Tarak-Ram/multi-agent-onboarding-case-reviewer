import type { AgentFinding, Recommendation, Run } from "@onboarding/shared";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { executeRunDecision } from "../actions/actionExecutor";
import { identityAgent } from "../agents/identityAgent";
import { recommendationAgent } from "../agents/recommendationAgent";
import { riskAgent } from "../agents/riskAgent";
import { openDatabase } from "../db/db";
import { createRepositories } from "../db/repositories";
import { SEED_CASES } from "../db/seedCases";
import { MockLlmClient } from "../llm/MockLlmClient";
import { applyAutonomy, autonomyPolicy } from "../orchestrator/autonomy";
import { decideRun, defaultAgents, reviewCase, RUN_BUDGET_MS, type Agents, type Deps } from "../orchestrator/supervisor";

const ASHA = "case-asha-verma";
const EXCEPTION = "REVIEW_ON_EXCEPTION";
const APPROVAL = "HUMAN_APPROVAL_REQUIRED";

let deps: Deps;
beforeEach(() => {
  // Fake timers drive the timeouts and the budget; the fixed date drives expiry and age checks.
  vi.useFakeTimers({ now: new Date("2026-06-15T12:00:00Z") });
  const repos = createRepositories(openDatabase(":memory:"));
  SEED_CASES.forEach((c) => repos.cases.insert(c));
  deps = { repos, agents: defaultAgents, llm: new MockLlmClient(), policy: autonomyPolicy, now: () => new Date() };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const withAgents = (agents: Partial<Agents>): Deps => ({ ...deps, agents: { ...defaultAgents, ...agents } });
const trace = (run: Run) => run.steps.map((s) => [s.agent, s.attempt, s.status]);
const caseStatus = (caseId: string) => deps.repos.cases.get(caseId).status;
const actions = (caseId: string) => deps.repos.actions.listByCase(caseId);
const code = (value: string) => expect.objectContaining({ code: value });
const hang = () => new Promise<never>(() => {});
const crash = () => Promise.reject(new Error("boom"));

test.each([
  ["case-asha-verma", APPROVAL, "APPROVE", "AWAITING_HUMAN", "PENDING_REVIEW"],
  ["case-asha-verma", EXCEPTION, "APPROVE", "COMPLETED", "APPROVED"],
  ["case-kiran-rao", APPROVAL, "REFER", "AWAITING_HUMAN", "PENDING_REVIEW"],
  ["case-kiran-rao", EXCEPTION, "REFER", "AWAITING_HUMAN", "PENDING_REVIEW"],
  ["case-nimbus-traders", APPROVAL, "REJECT", "AWAITING_HUMAN", "PENDING_REVIEW"],
  ["case-nimbus-traders", EXCEPTION, "REJECT", "AWAITING_HUMAN", "PENDING_REVIEW"],
  ["case-ravi-menon", APPROVAL, "APPROVE", "AWAITING_HUMAN", "PENDING_REVIEW"],
  ["case-ravi-menon", EXCEPTION, "APPROVE", "COMPLETED", "APPROVED"]
] as const)("%s in %s: %s, run %s, case %s", async (caseId, mode, decision, runStatus, status) => {
  const run = await reviewCase(caseId, mode, deps);

  expect(run.recommendation?.decision).toBe(decision);
  expect(run.status).toBe(runStatus);
  expect(caseStatus(caseId)).toBe(status);
  expect(actions(caseId).map((a) => [a.actor, a.policyLevel])).toEqual(
    status === "APPROVED" ? [["SYSTEM", 1]] : []
  );
});

test("each agent is handed only the fields it reads", async () => {
  const { steps } = await reviewCase(ASHA, EXCEPTION, deps);
  expect(steps.map((s) => [s.agent, Object.keys(s.input as object).sort()])).toEqual([
    ["RISK", ["employment", "riskIndicators"]],
    ["DOCUMENT", ["customerType", "documents"]],
    ["IDENTITY", ["address", "documents", "identity", "profile"]],
    ["RECOMMENDATION", ["errors", "findings"]]
  ]);
});

test("early stop: a sanctions hit skips the other specialists", async () => {
  const run = await reviewCase("case-nimbus-traders", EXCEPTION, deps);
  expect(trace(run)).toEqual([
    ["RISK", 1, "SUCCEEDED"],
    ["DOCUMENT", 0, "SKIPPED"],
    ["IDENTITY", 0, "SKIPPED"],
    ["RECOMMENDATION", 1, "SUCCEEDED"]
  ]);
});

test("retry: one failure, then success", async () => {
  const run = await reviewCase("case-ravi-menon", EXCEPTION, deps);
  expect(trace(run)).toEqual([
    ["RISK", 1, "SUCCEEDED"],
    ["DOCUMENT", 1, "SUCCEEDED"],
    ["IDENTITY", 1, "FAILED"],
    ["IDENTITY", 2, "SUCCEEDED"],
    ["RECOMMENDATION", 1, "SUCCEEDED"]
  ]);
});

test("two failures: REFER, never APPROVE, and no third attempt", async () => {
  const run = await reviewCase(ASHA, EXCEPTION, withAgents({ IDENTITY: { ...identityAgent, run: crash } }));

  expect(trace(run).filter(([agent]) => agent === "IDENTITY")).toEqual([
    ["IDENTITY", 1, "FAILED"],
    ["IDENTITY", 2, "FAILED"]
  ]);
  expect(run.recommendation).toMatchObject({ decision: "REFER", reasons: ["Agent IDENTITY could not complete"] });
  expect(run.status).toBe("AWAITING_HUMAN");
  expect(caseStatus(ASHA)).toBe("PENDING_REVIEW");
});

test("invalid output counts as a failure", async () => {
  const garbled = async () => ({ agent: "IDENTITY" }) as unknown as AgentFinding;
  const run = await reviewCase(ASHA, EXCEPTION, withAgents({ IDENTITY: { ...identityAgent, run: garbled } }));

  const identity = run.steps.filter((s) => s.agent === "IDENTITY");
  expect(identity.map((s) => s.status)).toEqual(["FAILED", "FAILED"]);
  expect(identity[0]?.error).toMatch(/^Invalid output: status/);
  expect(identity[0]?.output).toBeUndefined();
  expect(run.recommendation?.decision).toBe("REFER");
});

test("hang: each attempt is cut off after 5 seconds", async () => {
  const pending = reviewCase(ASHA, EXCEPTION, withAgents({ IDENTITY: { ...identityAgent, run: hang } }));
  await vi.advanceTimersByTimeAsync(4999);
  const [open] = deps.repos.runs.listByCase(ASHA);
  expect(trace(deps.repos.runs.get(open!.id)).at(-1)).toEqual(["IDENTITY", 1, "STARTED"]);
  await vi.advanceTimersByTimeAsync(5001);
  const run = await pending;

  expect(run.steps.filter((s) => s.agent === "IDENTITY").map((s) => [s.error, s.durationMs])).toEqual([
    ["Timed out after 5000 ms", 5000],
    ["Timed out after 5000 ms", 5000]
  ]);
  expect(run.recommendation?.decision).toBe("REFER");
});

test("budget exhausted: late agents are errors, and the run still ends within 30 seconds", async () => {
  const start = Date.now();
  let finishedAfter = Number.POSITIVE_INFINITY;
  const slow = { ...riskAgent, timeoutMs: 60_000, run: hang };
  const pending = reviewCase(ASHA, EXCEPTION, withAgents({ RISK: slow })).finally(() => {
    finishedAfter = Date.now() - start;
  });
  await vi.advanceTimersByTimeAsync(RUN_BUDGET_MS);
  const run = await pending;

  expect(trace(run)).toEqual([
    ["RISK", 1, "FAILED"],
    ["RISK", 2, "FAILED"],
    ["DOCUMENT", 1, "FAILED"],
    ["IDENTITY", 1, "FAILED"],
    ["RECOMMENDATION", 1, "SUCCEEDED"]
  ]);
  // The first attempt is cut at 25 s, which leaves 5 s for the Recommendation agent.
  expect(run.steps[0]?.error).toBe("Timed out after 25000 ms");
  expect(run.steps.slice(1, 4).every((s) => s.error?.startsWith("Run budget exhausted"))).toBe(true);
  expect(run.recommendation).toMatchObject({
    decision: "REFER",
    reasons: ["Agent RISK could not complete", "Agent DOCUMENT could not complete", "Agent IDENTITY could not complete"]
  });
  expect(finishedAfter).toBeLessThanOrEqual(RUN_BUDGET_MS);
});

test("recommendation failure: the run is FAILED and nothing is executed", async () => {
  const run = await reviewCase(ASHA, EXCEPTION, withAgents({ RECOMMENDATION: { ...recommendationAgent, run: crash } }));

  expect(run.status).toBe("FAILED");
  expect(run.recommendation).toBeUndefined();
  expect(trace(run).slice(-2)).toEqual([
    ["RECOMMENDATION", 1, "FAILED"],
    ["RECOMMENDATION", 2, "FAILED"]
  ]);
  expect(caseStatus(ASHA)).toBe("PENDING_REVIEW");
  expect(actions(ASHA)).toEqual([]);
});

test("APPROVE with a missing finding is invalid output, whatever the agent says", async () => {
  const eager = async (): Promise<Recommendation> => ({
    decision: "APPROVE",
    confidence: 1,
    reasons: ["trust me"],
    isException: false
  });
  const run = await reviewCase(
    ASHA,
    EXCEPTION,
    withAgents({ IDENTITY: { ...identityAgent, run: crash }, RECOMMENDATION: { ...recommendationAgent, run: eager } })
  );

  expect(run.status).toBe("FAILED");
  expect(run.steps.at(-1)?.error).toBe("Invalid output: APPROVE requires all three findings");
  expect(caseStatus(ASHA)).toBe("PENDING_REVIEW");
});

test("an unexpected error never leaves a run RUNNING", async () => {
  vi.spyOn(deps.repos.steps, "succeed").mockImplementation(() => {
    throw new Error("disk full");
  });
  await expect(reviewCase(ASHA, EXCEPTION, deps)).rejects.toThrow("disk full");
  expect(deps.repos.runs.listByCase(ASHA).map((r) => r.status)).toEqual(["FAILED"]);
});

test.each([
  [EXCEPTION, "APPROVE", 0.8, false, "COMPLETED"],
  [EXCEPTION, "APPROVE", 0.75, true, "AWAITING_HUMAN"],
  [EXCEPTION, "APPROVE", 0.75, false, "AWAITING_HUMAN"],
  [EXCEPTION, "REFER", 1, false, "AWAITING_HUMAN"],
  [EXCEPTION, "REJECT", 1, false, "AWAITING_HUMAN"],
  [APPROVAL, "APPROVE", 1, false, "AWAITING_HUMAN"]
] as const)("autonomy gate: %s %s %s exception=%s gives %s", (mode, decision, confidence, isException, status) => {
  const recommendation = { decision, confidence, isException, reasons: ["r"] };
  expect(applyAutonomy(autonomyPolicy, mode, recommendation).status).toBe(status);
});

test("in approval mode the case changes only when a human approves", async () => {
  const { id } = await reviewCase(ASHA, APPROVAL, deps);
  expect(caseStatus(ASHA)).toBe("PENDING_REVIEW");

  const done = decideRun(id, { action: "APPROVE" }, deps);

  expect(done).toMatchObject({ status: "COMPLETED", finalDecision: "APPROVE", decidedBy: "HUMAN" });
  expect(caseStatus(ASHA)).toBe("APPROVED");
  expect(actions(ASHA)).toMatchObject([{ runId: id, decision: "APPROVE", actor: "HUMAN", policyLevel: 1 }]);
  expect(() => decideRun(id, { action: "APPROVE" }, deps)).toThrow(code("RUN_NOT_AWAITING_HUMAN"));
});

test("an override needs a reason, keeps the recommendation and is what gets executed", async () => {
  const { id } = await reviewCase(ASHA, APPROVAL, deps);
  expect(() => decideRun(id, { action: "OVERRIDE", decision: "REJECT", reason: " " }, deps)).toThrow();
  expect(caseStatus(ASHA)).toBe("PENDING_REVIEW");

  const done = decideRun(id, { action: "OVERRIDE", decision: "REJECT", reason: "Failed a phone check" }, deps);

  expect(done.recommendation?.decision).toBe("APPROVE");
  expect(caseStatus(ASHA)).toBe("REJECTED");
  expect(actions(ASHA)).toMatchObject([{ decision: "REJECT", actor: "HUMAN", reason: "Failed a phone check" }]);
});

test("a decided case cannot be decided or reviewed again", async () => {
  const first = await reviewCase(ASHA, APPROVAL, deps);
  const second = await reviewCase(ASHA, APPROVAL, deps);
  decideRun(first.id, { action: "APPROVE" }, deps);

  expect(() => decideRun(second.id, { action: "APPROVE" }, deps)).toThrow(code("CASE_NOT_PENDING_REVIEW"));
  expect(deps.repos.runs.get(second.id).status).toBe("AWAITING_HUMAN"); // rolled back
  await expect(reviewCase(ASHA, EXCEPTION, deps)).rejects.toEqual(code("CASE_NOT_PENDING_REVIEW"));
  expect(deps.repos.runs.listByCase(ASHA)).toHaveLength(2);
  expect(actions(ASHA)).toHaveLength(1);
});

test("a case decided while a run is in flight is not acted on twice", async () => {
  const waiting = await reviewCase(ASHA, APPROVAL, deps);
  const decideMidRun: Agents["IDENTITY"]["run"] = (input, ctx) => {
    decideRun(waiting.id, { action: "APPROVE" }, deps);
    return identityAgent.run(input, ctx);
  };
  const run = await reviewCase(ASHA, EXCEPTION, withAgents({ IDENTITY: { ...identityAgent, run: decideMidRun } }));

  expect(run.status).toBe("AWAITING_HUMAN");
  expect(actions(ASHA)).toMatchObject([{ runId: waiting.id, actor: "HUMAN" }]);
});

test("the Action Executor refuses a run that has no recorded decision", async () => {
  const { id } = await reviewCase(ASHA, APPROVAL, deps);
  expect(() => executeRunDecision(deps.repos, id, 1)).toThrow(code("RUN_NOT_COMPLETED"));
  expect(caseStatus(ASHA)).toBe("PENDING_REVIEW");
});

test("only the Action Executor changes case status", () => {
  const src = fileURLToPath(new URL("..", import.meta.url));
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => file.endsWith(".ts") && !file.startsWith("__tests__"));
  const containing = (pattern: RegExp) => files.filter((file) => pattern.test(readFileSync(join(src, file), "utf8")));

  expect(containing(/\.setStatus\b/)).toEqual(["actions/actionExecutor.ts"]);
  expect(containing(/UPDATE\s+cases\b/i)).toEqual(["db/repositories.ts"]);
});
