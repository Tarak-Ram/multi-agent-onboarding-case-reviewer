import { AgentName } from "@onboarding/shared";
import { Router } from "express";
import type { Deps } from "../orchestrator/supervisor";

export function agentRoutes({ agents }: Deps): Router {
  const router = Router();
  router.get("/", (_req, res) => {
    res.json({ ok: true, data: AgentName.options.map((name) => agents[name].manifest) });
  });
  return router;
}
