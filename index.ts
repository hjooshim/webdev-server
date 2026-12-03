import "dotenv/config";
import { createServer } from "node:http";
import { createApp } from "./app";
import { connectDatabase } from "./mongo";

const port = Number(process.env.PORT ?? 4000);
const app = createApp();
await connectDatabase();
const server = createServer(app);
server.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
server.listen(port, () => console.log(`Kambaz API listening on port ${port}`));
