import Database from "better-sqlite3";
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const SCHEMA = new URL("./schema.sql", import.meta.url);

/** A relative DB_PATH is resolved from the repo root, whatever the working directory is. */
export function resolveDbPath(value = process.env.DB_PATH || "./data/app.db"): string {
  return value === ":memory:" ? value : resolve(REPO_ROOT, value);
}

export function openDatabase(value?: string): Database.Database {
  const path = resolveDbPath(value);
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  db.pragma("foreign_keys = ON");
  db.exec(readFileSync(SCHEMA, "utf8"));
  return db;
}
