import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const lib = join(__dirname, "app.sh");
const dir = mkdtempSync(join(tmpdir(), "app-sh-"));
const file = join(dir, "app.pid");
const spawned: { kill: () => void }[] = [];
afterAll(() => {
  for (const p of spawned) p.kill();
  rmSync(dir, { recursive: true, force: true });
});

const sh = (script: string) => Bun.spawn(["bash", "-c", `set -euo pipefail; . "${lib}"; ${script}`], { stdout: "pipe", stderr: "pipe" });
const run = async (script: string) => {
  const p = sh(script);
  return { code: await p.exited, err: await new Response(p.stderr).text() };
};
/** A process whose command line reads like `argv0`. */
const sleeper = async (argv0: string) => {
  const p = Bun.spawn(["bash", "-c", `exec -a "${argv0}" sleep 30`]);
  spawned.push(p);
  await Bun.sleep(100);
  return p;
};
const alive = async (p: { pid: number }) => (await run(`kill -0 ${p.pid}`)).code === 0;
const gone = (p: { exited: Promise<number> }) => Promise.race([p.exited.then(() => true), Bun.sleep(2000).then(() => false)]);

describe("stopping the recorded app", () => {
  test("the process that was recorded is stopped and the file removed", async () => {
    const app = await sleeper("next start");
    await run(`record_app ${app.pid} "${file}"`);
    await run(`stop_recorded_app "${file}"`);
    expect(await gone(app)).toBe(true);
    expect(await Bun.file(file).exists()).toBe(false);
  });

  test("a pid that now belongs to a process started at another time is left alone", async () => {
    const other = await sleeper("next start");
    writeFileSync(file, `${other.pid}\nMon Jan  1 00:00:00 2001\n`);
    await run(`stop_recorded_app "${file}"`);
    expect(await alive(other)).toBe(true);
  });

  test("a process that is not Next, and a file with a bare pid, are left alone", async () => {
    const other = await sleeper("database");
    await run(`record_app ${other.pid} "${file}"`);
    expect(readFileSync(file, "utf8").split("\n")[1]).not.toBe("");
    await run(`stop_recorded_app "${file}"`);
    expect(await alive(other)).toBe(true);
    const bare = await sleeper("next start");
    writeFileSync(file, `${bare.pid}\n`);
    await run(`stop_recorded_app "${file}"`);
    expect(await alive(bare)).toBe(true);
  });
});

describe("waiting for the app", () => {
  const log = join(dir, "app.log");
  writeFileSync(log, "log line\n");

  test("a server that never answers a request cannot hold the wait past the deadline", async () => {
    const stall = Bun.serve({ port: 0, idleTimeout: 0, fetch: () => new Promise<Response>(() => {}) });
    const began = Date.now();
    const r = await run(`wait_until_ready http://localhost:${stall.port}/login $$ 3 "${log}"`);
    stall.stop(true);
    expect(r.code).toBe(1);
    expect(r.err).toContain("did not answer");
    expect(Date.now() - began).toBeLessThan(6000);
  }, 20_000);

  test("an answer ends the wait; an app that has exited ends it at once", async () => {
    const ok = Bun.serve({ port: 0, fetch: () => new Response("ok") });
    expect((await run(`wait_until_ready http://localhost:${ok.port}/login $$ 10 "${log}"`)).code).toBe(0);
    ok.stop(true);
    const dead = await run(`wait_until_ready http://localhost:1/login 999999999 30 "${log}"`);
    expect([dead.code, dead.err.includes("exited")]).toEqual([1, true]);
  });
});
