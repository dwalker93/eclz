import { existsSync } from "node:fs";
import { enrol, secretFile, signIn } from "./lib/auth";
import { ACCOUNTS } from "./lib/accounts";

/** First run on a fresh database: enrol each account's authenticator. Later runs on the same database: just sign in again. */
export default async function globalSetup() {
  for (const key of Object.keys(ACCOUNTS) as (keyof typeof ACCOUNTS)[]) {
    if (existsSync(secretFile(key))) await signIn(key);
    else await enrol(key);
  }
}
