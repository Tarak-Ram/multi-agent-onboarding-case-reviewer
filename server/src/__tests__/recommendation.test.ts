import type { AgentFinding, RecommendationInput, SpecialistName } from "@onboarding/shared";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { LLM_TIMEOUT_MS, recommendationAgent } from "../agents/recommendationAgent";
import type { LlmClient } from "../llm/LlmClient";
import { context, findingsFor, recommend, seedCase } from "./helpers";

const ASHA = "case-asha-verma";
const KIRAN = "case-kiran-rao";
const KIRAN_RESULT = {
  decision: "REFER",
  confidence: 0.6,
  isException: true,
  reasons: ["Address proof is missing.", "ID proof postcode does not match the address."]
};

const run = (input: RecommendationInput) => recommendationAgent.run(input, context());

test("APPROVE: a clean case", async () => {
  expect(await recommend(seedCase(ASHA))).toEqual({
    decision: "APPROVE",
    confidence: 1,
    isException: false,
    reasons: ["All checks passed"]
  });
});

test("REFER: the failed checks are the reasons", async () => {
  expect(await recommend(seedCase(KIRAN))).toEqual(KIRAN_RESULT);
});

test("REJECT: a sanctions hit, without naming the agents skipped by the early stop", async () => {
  const { RISK } = await findingsFor(seedCase("case-nimbus-traders"));
  const result = await run({ findings: { RISK }, errors: [] });
  expect(result).toMatchObject({ decision: "REJECT", confidence: 0.95, isException: true });
  expect(result.reasons).toContain("Sanctions list match.");
  expect(result.reasons.join()).not.toContain("did not run");
});

test.each([
  [60_000, 0.75],
  [1_000_000, 0.5]
])("APPROVE with MEDIUM failures is an exception (monthly volume %s)", async (volume, confidence) => {
  const c = seedCase(ASHA);
  c.employment.industry = "Casino";
  c.riskIndicators.expectedMonthlyVolume = volume;
  expect(await recommend(c)).toMatchObject({ decision: "APPROVE", confidence, isException: true });
});

test.each([
  [20, "REFER"],
  [19, "APPROVE"]
])("three WARN findings of %s points each give %s", async (score, decision) => {
  const warn = (agent: SpecialistName): AgentFinding => ({ agent, status: "WARN", score, checks: [], summary: "" });
  const findings = { RISK: warn("RISK"), DOCUMENT: warn("DOCUMENT"), IDENTITY: warn("IDENTITY") };
  expect((await run({ findings, errors: [] })).decision).toBe(decision);
});

test("an agent error forces REFER", async () => {
  const { RISK, DOCUMENT } = await findingsFor(seedCase(ASHA));
  const result = await run({ findings: { RISK, DOCUMENT }, errors: [{ agent: "IDENTITY", message: "boom" }] });
  expect(result).toMatchObject({ decision: "REFER", reasons: ["Agent IDENTITY could not complete"] });
});

test("a finding that is simply absent also forces REFER", async () => {
  const { RISK, DOCUMENT } = await findingsFor(seedCase(ASHA));
  const result = await run({ findings: { RISK, DOCUMENT }, errors: [] });
  expect(result).toMatchObject({ decision: "REFER", reasons: ["Agent IDENTITY did not run"] });
});

describe("a broken LLM", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  test.each<[string, LlmClient["explain"]]>([
    ["rejects", () => Promise.reject(new Error("down"))],
    [
      "throws before returning a promise",
      () => {
        throw new Error("down");
      }
    ],
    ["returns no reasons", async () => []],
    ["returns the wrong shape", async () => "oops" as unknown as string[]]
  ])("that %s falls back to the check messages", async (_name, explain) => {
    expect(await recommend(seedCase(KIRAN), { explain })).toEqual(KIRAN_RESULT);
    expect(console.warn).toHaveBeenCalledOnce();
  });

  test("that hangs is dropped after 3 seconds", async () => {
    const findings = await findingsFor(seedCase(KIRAN));
    vi.useFakeTimers();
    let settled = false;
    const pending = recommendationAgent
      .run({ findings, errors: [] }, context({ explain: () => new Promise<string[]>(() => {}) }))
      .finally(() => {
        settled = true;
      });

    expect(LLM_TIMEOUT_MS).toBe(3000);
    await vi.advanceTimersByTimeAsync(LLM_TIMEOUT_MS - 1);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual(KIRAN_RESULT);
  });

  test("is not needed when nothing failed", async () => {
    const explain = vi.fn(() => Promise.reject(new Error("down")));
    expect((await recommend(seedCase(ASHA), { explain })).reasons).toEqual(["All checks passed"]);
    expect(explain).not.toHaveBeenCalled();
  });
});
