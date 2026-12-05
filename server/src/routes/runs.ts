// Routes call the supervisor, never an agent, and never change a status themselves.
import { CreateRunRequest, DecisionRequest } from "@onboarding/shared";
import { Router } from "express";
import { parseBody } from "../middleware/validate";
import { decideRun, reviewCase, type Deps } from "../orchestrator/supervisor";

export function runRoutes(deps: Deps): Router {
  const router = Router();
  router.post("/", async (req, res) => {
    const { caseId, mode } = parseBody(CreateRunRequest, req.body);
    res.status(201).json({ ok: true, data: await reviewCase(caseId, mode, deps) });
  });
  router.get("/:id", (req, res) => {
    res.json({ ok: true, data: deps.repos.runs.get(req.params.id) });
  });
  router.post("/:id/decision", (req, res) => {
    const decision = parseBody(DecisionRequest, req.body);
    res.json({ ok: true, data: decideRun(req.params.id, decision, deps) });
  });
  return router;
}
