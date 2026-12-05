import request from "supertest";
import { expect, test } from "vitest";
import { createApp } from "../app";
import { testDeps } from "./helpers";

test("GET /api/health returns ok", async () => {
  const res = await request(createApp(testDeps())).get("/api/health");
  expect(res.status).toBe(200);
  expect(res.body).toEqual({ ok: true, data: { status: "ok" } });
});
