import { request, type APIRequestContext } from "@playwright/test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hotp, totpStep } from "../../packages/auth/src/totp";
import { ACCOUNTS, PASSWORD } from "./accounts";

export const BASE = process.env.E2E_BASE_URL ?? "http://localhost:3001";
const DIR = join(__dirname, "..", ".auth");
export type Key = keyof typeof ACCOUNTS;

const headers = { origin: BASE, "content-type": "application/json" };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** A code for this authenticator key that has not been used before: the server refuses a step it has already accepted, so wait for the next one. */
async function freshCode(secret: string, key: Key): Promise<string> {
  const f = join(DIR, `${key}.last-step`);
  for (;;) {
    const step = totpStep(new Date());
    const last = existsSync(f) ? Number(readFileSync(f, "utf8")) : -1;
    if (step > last) {
      writeFileSync(f, String(step));
      return hotp(secret, step);
    }
    await sleep(1000);
  }
}

export const secretFile = (key: Key) => join(DIR, `${key}.json`);
export const secretOf = (key: Key): string => JSON.parse(readFileSync(secretFile(key), "utf8")).secret;
export const stateFile = (key: Key) => join(DIR, `${key}.state.json`);

export async function post(ctx: APIRequestContext, path: string, data: unknown) {
  const r = await ctx.post(`${BASE}/api/v1${path}`, { headers, data });
  if (!r.ok()) throw new Error(`${path} -> ${r.status()} ${await r.text()}`);
  return r.json();
}

/** First sign-in of an account: password, then enrol the authenticator and confirm it. Saves the key and the browser session. */
export async function enrol(key: Key): Promise<void> {
  mkdirSync(DIR, { recursive: true });
  const ctx = await request.newContext();
  await post(ctx, "/auth/sign-in", { identifier: ACCOUNTS[key].email, password: PASSWORD });
  const begin = await post(ctx, "/auth/mfa/begin", { password: PASSWORD });
  writeFileSync(join(DIR, `${key}.json`), JSON.stringify({ secret: begin.secret }));
  await post(ctx, "/auth/mfa/confirm", { code: await freshCode(begin.secret, key) });
  await ctx.storageState({ path: stateFile(key) });
  await ctx.dispose();
}

/** A further sign-in of an enrolled account (a second tab, or after a sign-out): password, then the code. Returns the session as a storage state. */
export async function signInOn(ctx: APIRequestContext, key: Key): Promise<void> {
  const r = await post(ctx, "/auth/sign-in", { identifier: ACCOUNTS[key].email, password: PASSWORD });
  if (r.mfaRequired) await post(ctx, "/auth/mfa/verify", { code: await freshCode(secretOf(key), key) });
}

export async function signIn(key: Key, path = stateFile(key)): Promise<string> {
  const ctx = await request.newContext();
  await signInOn(ctx, key);
  await ctx.storageState({ path });
  await ctx.dispose();
  return path;
}
