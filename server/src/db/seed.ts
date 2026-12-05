// Deletes and re-creates the database file, so every demo starts from the same state.
import { rmSync } from "node:fs";
import { openDatabase, resolveDbPath } from "./db";
import { createRepositories } from "./repositories";
import { SEED_CASES } from "./seedCases";

const path = resolveDbPath();
rmSync(path, { force: true });

const db = openDatabase(path);
const repos = createRepositories(db);
repos.transaction(() => SEED_CASES.forEach((c) => repos.cases.insert(c)));
db.close();

console.log(`seed: ${SEED_CASES.length} synthetic cases written to ${path}`);
