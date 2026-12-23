import { describe, expect, test } from "bun:test";
import { enrolAndSave } from "./enrol";

function fake(confirm: () => Promise<unknown>) {
  const log: string[] = [];
  const io = {
    password: "pw",
    post: async (path: string) => {
      log.push(path);
      return path === "/auth/mfa/begin" ? { secret: "KEY" } : confirm();
    },
    save: (secret: string) => void log.push(`save ${secret}`),
    code: async (secret: string) => `code-for-${secret}`,
  };
  return { io, log };
}

describe("enrolAndSave", () => {
  test("the key is saved before the server is asked to accept it, and the session is returned", async () => {
    const f = fake(async () => ({ restriction: null }));
    expect(await enrolAndSave<{ restriction: null }>(f.io)).toEqual({ restriction: null });
    expect(f.log).toEqual(["/auth/mfa/begin", "save KEY", "/auth/mfa/confirm"]);
  });

  test("a confirm whose answer is lost leaves the key saved", async () => {
    const f = fake(async () => Promise.reject(new Error("socket hang up")));
    await expect(enrolAndSave(f.io)).rejects.toThrow("socket hang up");
    expect(f.log).toContain("save KEY");
  });
});
