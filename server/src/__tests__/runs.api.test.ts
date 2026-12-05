import { AgentList, AgentName, apiSuccess, CaseDetail, CaseList, Run, RunHistory } from "@onboarding/shared";
import type { Express } from "express";
import request from "supertest";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { recommendationAgent } from "../agents/recommendationAgent";
import { createApp } from "../app";
import { defaultAgents, type Deps } from "../orchestrator/supervisor";
import { testDeps } from "./helpers";

const ASHA = "case-asha-verma";
const APPROVAL = "HUMAN_APPROVAL_REQUIRED";
const APPROVE = { action: "APPROVE" };
const OVERRIDE = { action: "OVERRIDE", decision: "REJECT", reason: "Reviewed by hand" };

let deps: Deps;
let app: Express;
beforeEach(() => {
  deps = testDeps();
  app = createApp(deps);
});
afterEach(() => {
  vi.restoreAllMocks();
});

async function startRun(caseId = ASHA, mode = APPROVAL): Promise<Run> {
  const res = await request(app).post("/api/runs").send({ caseId, mode }).expect(201);
  return Run.parse(res.body.data);
}
const decide = (runId: string, body: object) => request(app).post(`/api/runs/${runId}/decision`).send(body);
const caseStatus = () => deps.repos.cases.get(ASHA).status;
const actions = () => deps.repos.actions.listByCase(ASHA);

test("a decided run returns 409, whoever decided it", async () => {
  const bySystem = await startRun("case-ravi-menon", "REVIEW_ON_EXCEPTION");
  expect(bySystem).toMatchObject({ status: "COMPLETED", decidedBy: "SYSTEM" });
  const byHuman = await startRun();
  await decide(byHuman.id, APPROVE).expect(200);

  for (const { id } of [bySystem, byHuman]) {
    for (const body of [APPROVE, OVERRIDE]) {
      const res = await decide(id, body).expect(409);
      expect(res.body).toMatchObject({ ok: false, error: { code: "RUN_NOT_AWAITING_HUMAN" } });
    }
  }
  expect(caseStatus()).toBe("APPROVED");
  expect(actions()).toMatchObject([{ actor: "HUMAN", decision: "APPROVE" }]);
});

test("once a case is decided, its other runs and new runs return 409", async () => {
  const first = await startRun();
  const second = await startRun();
  await decide(first.id, APPROVE).expect(200);

  const late = await decide(second.id, APPROVE).expect(409);
  const again = await request(app).post("/api/runs").send({ caseId: ASHA, mode: APPROVAL }).expect(409);

  expect(late.body.error.code).toBe("CASE_NOT_PENDING_REVIEW");
  expect(again.body.error.code).toBe("CASE_NOT_PENDING_REVIEW");
  expect(actions()).toHaveLength(1);
});

test("a FAILED run accepts only OVERRIDE with a reason, and the executor applies it", async () => {
  const broken = { ...recommendationAgent, run: () => Promise.reject(new Error("boom")) };
  app = createApp({ ...deps, agents: { ...defaultAgents, RECOMMENDATION: broken } });
  const run = await startRun();
  expect(run.status).toBe("FAILED");

  const approve = await decide(run.id, APPROVE).expect(409);
  expect(approve.body.error.code).toBe("RUN_FAILED_NEEDS_OVERRIDE");
  await decide(run.id, { action: "OVERRIDE", decision: "REJECT" }).expect(400);
  expect(caseStatus()).toBe("PENDING_REVIEW");
  expect(actions()).toEqual([]);

  const res = await decide(run.id, OVERRIDE).expect(200);
  expect(Run.parse(res.body.data)).toMatchObject({
    status: "COMPLETED",
    decidedBy: "HUMAN",
    finalDecision: "REJECT",
    overrideReason: OVERRIDE.reason
  });
  expect(caseStatus()).toBe("REJECTED");
  expect(actions()).toMatchObject([{ actor: "HUMAN", decision: "REJECT", reason: OVERRIDE.reason }]);
  await decide(run.id, OVERRIDE).expect(409);
});

test.each([
  ["an override without a reason", { action: "OVERRIDE", decision: "REJECT" }, "reason"],
  ["an override with a blank reason", { action: "OVERRIDE", decision: "REJECT", reason: "   " }, "reason"],
  ["an override without a decision", { action: "OVERRIDE", reason: "x" }, "decision"],
  ["an unknown action", { action: "FORCE" }, "action"],
  ["an approve that also names a decision", { action: "APPROVE", decision: "REJECT" }, ""]
])("%s is 400 and changes nothing", async (_name, body, path) => {
  const run = await startRun();

  const res = await decide(run.id, body).expect(400);

  expect(res.body.error).toMatchObject({ code: "VALIDATION_ERROR", details: [{ path }] });
  expect(deps.repos.runs.get(run.id).status).toBe("AWAITING_HUMAN");
  expect(caseStatus()).toBe("PENDING_REVIEW");
  expect(actions()).toEqual([]);
});

test.each([
  [{}, ["caseId", "mode"]],
  [{ caseId: ASHA, mode: "AUTO" }, ["mode"]],
  [{ caseId: "", mode: APPROVAL }, ["caseId"]],
  [{ caseId: 42, mode: APPROVAL }, ["caseId"]]
])("POST /api/runs %j is 400 and names the bad fields", async (body, paths) => {
  const res = await request(app).post("/api/runs").send(body).expect(400);
  expect(res.body.error.code).toBe("VALIDATION_ERROR");
  expect(res.body.error.details.map((d: { path: string }) => d.path)).toEqual(paths);
  expect(deps.repos.runs.listByCase(ASHA)).toEqual([]);
});

test.each([
  ["broken JSON", () => request(app).post("/api/runs").type("json").send("{"), 400, "INVALID_JSON"],
  ["a body that is not JSON", () => request(app).post("/api/runs").type("text").send("hi"), 400, "VALIDATION_ERROR"],
  ["a body over 100 KB", () => request(app).post("/api/runs").send({ caseId: "x".repeat(110_000) }), 413, "PAYLOAD_TOO_LARGE"],
  ["an unknown case", () => request(app).post("/api/runs").send({ caseId: "no", mode: APPROVAL }), 404, "CASE_NOT_FOUND"],
  ["a decision on an unknown run", () => decide("no", APPROVE), 404, "RUN_NOT_FOUND"],
  ["an unknown run", () => request(app).get("/api/runs/no"), 404, "RUN_NOT_FOUND"],
  ["history of an unknown case", () => request(app).get("/api/cases/no/runs"), 404, "CASE_NOT_FOUND"],
  ["an unknown route", () => request(app).get("/api/nope"), 404, "ROUTE_NOT_FOUND"]
])("%s gets the error envelope", async (_name, send, status, code) => {
  const res = await send().expect(status);
  expect(res.body).toMatchObject({ ok: false, error: { code } });
});

test("the read routes answer with the shared contracts", async () => {
  const run = await startRun();
  const get = async (path: string): Promise<unknown> => (await request(app).get(path).expect(200)).body;

  const agents = apiSuccess(AgentList).parse(await get("/api/agents")).data;
  expect(agents.map((a) => a.name)).toEqual(AgentName.options);
  expect(apiSuccess(CaseList).parse(await get("/api/cases")).data).toHaveLength(4);
  expect(apiSuccess(CaseDetail).parse(await get(`/api/cases/${ASHA}`)).data.status).toBe("PENDING_REVIEW");
  expect(apiSuccess(Run).parse(await get(`/api/runs/${run.id}`)).data).toEqual(run);
  const history = apiSuccess(RunHistory).parse(await get(`/api/cases/${ASHA}/runs`)).data;
  expect(history.map((r) => r.id)).toEqual([run.id]);
});

test("an unexpected error is a 500 that leaks nothing", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(deps.repos.cases, "list").mockImplementation(() => {
    throw new Error("secret detail");
  });

  const res = await request(app).get("/api/cases").expect(500);

  expect(res.body).toEqual({ ok: false, error: { code: "INTERNAL_ERROR", message: "Something went wrong" } });
  expect(log).toHaveBeenCalledOnce();
});

test("security headers are set and CORS names only the web origin", async () => {
  const res = await request(app).get("/api/health").set("Origin", "https://other.example");
  expect(res.headers["access-control-allow-origin"]).toBe("http://localhost:5173");
  expect(res.headers["x-content-type-options"]).toBe("nosniff");
  expect(res.headers["x-powered-by"]).toBeUndefined();
});
