import { createApp } from "./app";
import { openDatabase } from "./db/db";
import { createRepositories } from "./db/repositories";

const HOST = "127.0.0.1";
const port = Number(process.env.PORT ?? 4000);
const repos = createRepositories(openDatabase());

createApp().listen(port, HOST, (error) => {
  if (error) throw error;
  // Only once the port is ours: a second server must not fail the first one's live runs.
  const interrupted = repos.runs.failInterrupted();
  if (interrupted > 0) console.log(`Marked ${interrupted} interrupted run(s) FAILED`);
  console.log(`API listening on http://${HOST}:${port}`);
});
