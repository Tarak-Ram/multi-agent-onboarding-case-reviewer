import { Router } from "express";
import type { Deps } from "../orchestrator/supervisor";

export function caseRoutes({ repos }: Deps): Router {
  const router = Router();
  router.get("/", (_req, res) => {
    res.json({ ok: true, data: repos.cases.list() });
  });
  router.get("/:id", (req, res) => {
    res.json({ ok: true, data: repos.cases.get(req.params.id) });
  });
  router.get("/:id/runs", (req, res) => {
    res.json({ ok: true, data: repos.runs.listByCase(req.params.id) });
  });
  return router;
}
