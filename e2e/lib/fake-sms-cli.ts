// A local stand-in for text.lk in the browser run: it accepts every message and writes it to a file, one JSON object per line, for the tests to read.
import { appendFileSync, writeFileSync } from "node:fs";

const [port, file] = process.argv.slice(2);
if (!port || !file) throw new Error("usage: fake-sms-cli.ts <port> <file>");
writeFileSync(file, "");
Bun.serve({
  hostname: "localhost",
  port: Number(port),
  async fetch(req) {
    if (req.method !== "POST") return new Response("ok");
    appendFileSync(file, `${JSON.stringify(await req.json())}\n`);
    return Response.json({ status: "success" });
  },
});
