import type { Recommendation } from "@onboarding/shared";
import { beforeEach, expect, test } from "vitest";
import { openDatabase } from "../db/db";
import { createRepositories, type Repositories } from "../db/repositories";
import { SEED_CASES } from "../db/seedCases";

const CASE_ID = "case-asha-verma";
const recommendation: Recommendation = { decision: "APPROVE", confidence: 0.9, reasons: ["ok"], isException: false };

let repos: Repositories;
beforeEach(() => {
  repos = createRepositories(openDatabase(":memory:"));
  SEED_CASES.forEach((c) => repos.cases.insert(c));
});

const code = (value: string) => expect.objectContaining({ code: value });

test("seeds four pending cases", () => {
  expect(repos.cases.list().map((c) => [c.displayName, c.status])).toEqual([
    ["Asha Verma", "PENDING_REVIEW"],
    ["Kiran Rao", "PENDING_REVIEW"],
    ["Nimbus Traders Pvt Ltd", "PENDING_REVIEW"],
    ["Ravi Menon", "PENDING_REVIEW"]
  ]);
  expect(repos.cases.get("case-ravi-menon").simulateFailure).toBe("IDENTITY");
});

test("a run waits for a human and is decided only once", () => {
  const { id } = repos.runs.create(CASE_ID, "HUMAN_APPROVAL_REQUIRED");
  expect(() => repos.runs.decide(id, { finalDecision: "APPROVE" })).toThrow(code("RUN_NOT_AWAITING_HUMAN"));

  const waiting = repos.runs.finish(id, { status: "AWAITING_HUMAN", recommendation });
  expect(waiting.finishedAt).toBeUndefined();
  expect(() => repos.runs.finish(id, { status: "FAILED" })).toThrow(code("RUN_NOT_RUNNING"));

  const done = repos.runs.decide(id, { finalDecision: "REJECT", overrideReason: "No reply" });
  expect(done).toMatchObject({ status: "COMPLETED", decidedBy: "HUMAN", finalDecision: "REJECT", recommendation });
  expect(done.finishedAt).toBeDefined();
  expect(() => repos.runs.decide(id, { finalDecision: "APPROVE" })).toThrow(code("RUN_NOT_AWAITING_HUMAN"));
});

test("steps keep their order, close once and stop when the run ends", () => {
  const { id } = repos.runs.create(CASE_ID, "REVIEW_ON_EXCEPTION");
  const first = repos.steps.start(id, "RISK", 1, { a: 1 });
  repos.steps.fail(first, "boom", 3);
  expect(() => repos.steps.succeed(first, {}, 3)).toThrow(code("STEP_NOT_STARTED"));
  repos.steps.succeed(repos.steps.start(id, "RISK", 2, { a: 1 }), { b: 2 }, 4);
  repos.steps.skip(id, "DOCUMENT");

  expect(repos.runs.get(id).steps.map((s) => [s.seq, s.agent, s.attempt, s.status])).toEqual([
    [1, "RISK", 1, "FAILED"],
    [2, "RISK", 2, "SUCCEEDED"],
    [3, "DOCUMENT", 0, "SKIPPED"]
  ]);

  repos.runs.finish(id, { status: "FAILED" });
  expect(() => repos.steps.skip(id, "IDENTITY")).toThrow(code("RUN_NOT_RUNNING"));
});

test("a case leaves PENDING_REVIEW once, and a failed transaction writes nothing", () => {
  const { id: runId } = repos.runs.create(CASE_ID, "REVIEW_ON_EXCEPTION");
  const apply = () =>
    repos.transaction(() => {
      repos.actions.insert({ caseId: CASE_ID, runId, decision: "APPROVE", actor: "SYSTEM", policyLevel: 1 });
      repos.cases.setStatus(CASE_ID, "APPROVED");
    });

  apply();
  expect(apply).toThrow(code("CASE_NOT_PENDING_REVIEW"));
  expect(repos.cases.get(CASE_ID).status).toBe("APPROVED");
  expect(repos.actions.listByCase(CASE_ID)).toHaveLength(1);
});

test("startup marks interrupted runs and their open step FAILED, and nothing else", () => {
  const stuck = repos.runs.create(CASE_ID, "REVIEW_ON_EXCEPTION").id;
  repos.steps.start(stuck, "RISK", 1, {});
  const waiting = repos.runs.create(CASE_ID, "HUMAN_APPROVAL_REQUIRED").id;
  repos.runs.finish(waiting, { status: "AWAITING_HUMAN", recommendation });

  expect(repos.runs.failInterrupted()).toBe(1);

  expect(repos.runs.get(stuck)).toMatchObject({
    status: "FAILED",
    steps: [{ status: "FAILED", error: "Interrupted by a server restart" }]
  });
  expect(repos.runs.get(waiting).status).toBe("AWAITING_HUMAN");
  expect(repos.runs.failInterrupted()).toBe(0);
});

test("run history is newest first and unknown ids are not found", () => {
  const older = repos.runs.create(CASE_ID, "REVIEW_ON_EXCEPTION").id;
  const newer = repos.runs.create(CASE_ID, "REVIEW_ON_EXCEPTION").id;
  expect(repos.runs.listByCase(CASE_ID).map((r) => r.id)).toEqual([newer, older]);

  expect(() => repos.runs.create("nope", "REVIEW_ON_EXCEPTION")).toThrow(code("CASE_NOT_FOUND"));
  expect(() => repos.runs.get("nope")).toThrow(code("RUN_NOT_FOUND"));
  expect(() => repos.runs.decide("nope", { finalDecision: "APPROVE" })).toThrow(code("RUN_NOT_FOUND"));
});
