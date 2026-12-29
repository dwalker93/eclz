import { createTextLkSms } from "@workspace/domain";
import type { DefaultApiOptions } from "./default";

/** The API token and the codes go to this address, so it must be encrypted unless it never leaves the machine. The value itself is not repeated. */
function requireSafeUrl(value: string): void {
  const url = URL.canParse(value) ? new URL(value) : null;
  if (url?.protocol === "https:" || (url?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))) return;
  throw new Error("TEXT_LK_URL must be an https address, or an http address on localhost.");
}

/**
 * Who sends parents' first sign-in codes, from the environment:
 *   TEXT_LK_API_TOKEN, TEXT_LK_SENDER_ID   send through text.lk
 *   TEXT_LK_URL                            only for testing against a local stand-in; https, or http on this machine only
 * Without the first two nothing is sent and first sign-in is off, except in development (NODE_ENV=development), where the message is printed in the
 * server log so it can be tried.
 */
export function firstCodeSms(env: Record<string, string | undefined>): DefaultApiOptions["sendSms"] {
  if (env.TEXT_LK_API_TOKEN && env.TEXT_LK_SENDER_ID) {
    if (env.TEXT_LK_URL) requireSafeUrl(env.TEXT_LK_URL);
    return createTextLkSms({ apiToken: env.TEXT_LK_API_TOKEN, senderId: env.TEXT_LK_SENDER_ID, ...(env.TEXT_LK_URL ? { url: env.TEXT_LK_URL } : {}) });
  }
  if (env.NODE_ENV !== "development") return undefined;
  return async ({ to, body }) => console.log(`[development, no SMS sent] to ${to}: ${body}`);
}
