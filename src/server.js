import http from "node:http";
import { loadDb } from "./db.js";
import { createHandler } from "./app.js";

const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || "127.0.0.1";

loadDb();

const server = http.createServer(createHandler());

server.listen(port, host, () => {
  console.log(`Nexora Authorization Research Environment`);
  console.log(`http://${host}:${port}`);
});
