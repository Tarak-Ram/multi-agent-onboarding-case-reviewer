import cors from "cors";
import express, { type Express } from "express";
import helmet from "helmet";
import { NotFoundError } from "./errors";
import { errorHandler } from "./middleware/errorHandler";
import type { Deps } from "./orchestrator/supervisor";
import { agentRoutes } from "./routes/agents";
import { caseRoutes } from "./routes/cases";
import { runRoutes } from "./routes/runs";

export function createApp(deps: Deps, webOrigin = "http://localhost:5173"): Express {
  const app = express();
  app.use(helmet());
  app.use(cors({ origin: webOrigin }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, data: { status: "ok" } });
  });
  app.use("/api/agents", agentRoutes(deps));
  app.use("/api/cases", caseRoutes(deps));
  app.use("/api/runs", runRoutes(deps));

  app.use((req) => {
    throw new NotFoundError("ROUTE_NOT_FOUND", `No route for ${req.method} ${req.path}`);
  });
  app.use(errorHandler);
  return app;
}
