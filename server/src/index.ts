import { createApp } from "./app";

const HOST = "127.0.0.1";
const port = Number(process.env.PORT ?? 4000);

createApp().listen(port, HOST, (error) => {
  if (error) throw error;
  console.log(`API listening on http://${HOST}:${port}`);
});
