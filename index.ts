import { createServer } from "node:http";
import { createApp } from "./app";

const port = Number(process.env.PORT ?? 4000);
const server = createServer(createApp());
server.on("error", (error) => {
  console.error(error);
  process.exitCode = 1;
});
server.listen(port, () => console.log(`Kambaz API listening on port ${port}`));
