// The stand-in model as a small server on this computer, for browser tests only.
import { createServer } from "node:http";
import { answer } from "../test/fake-model.mjs";
createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d)).on("end", () => {
    if (req.method !== "POST") return res.end("ok");
    const r = answer(JSON.parse(body));
    res.writeHead(r.status, { "content-type": "application/json" }).end(JSON.stringify(r.body));
  });
}).listen(Number(process.env.E2E_PORT || 8788) + 1, "127.0.0.1");
