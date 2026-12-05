import express, { type Express } from "express";

export function createApp(): Express {
  const app = express();
  app.use(express.json({ limit: "100kb" }));
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, data: { status: "ok" } });
  });
  return app;
}
