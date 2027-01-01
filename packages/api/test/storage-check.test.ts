/** The storage test: what a bucket's answers are turned into. */
import { describe, expect, test } from "bun:test";
import { createR2Store } from "../src/storage";

const store = (endpoint: string) => createR2Store({ accountId: "a", bucket: "b", accessKeyId: "k", secretAccessKey: "s", endpoint });

describe("checking file storage", () => {
  test("lists at most one object and says nothing is wrong when answered", async () => {
    const seen: string[] = [];
    const server = Bun.serve({ port: 0, fetch: (req) => (seen.push(`${req.method} ${new URL(req.url).pathname}${new URL(req.url).search}`), new Response("<ListBucketResult/>")) });
    expect(await store(`http://localhost:${server.port}`).check()).toBeNull();
    expect(seen).toEqual(["GET /b?list-type=2&max-keys=1"]);
    server.stop(true);
  });

  test("names a refused key, a missing bucket and another error, without repeating the answer", async () => {
    for (const [status, said] of [[403, "refused the access key"], [404, "no bucket with that name"], [400, "answered with an error (400)"]] as const) {
      const server = Bun.serve({ port: 0, fetch: () => new Response("<Error>secret detail</Error>", { status }) });
      const got = await store(`http://localhost:${server.port}`).check();
      server.stop(true);
      expect(got).toContain(said);
      expect(got).not.toContain("secret detail");
    }
  });

  test("an address nothing listens on cannot be reached", async () => {
    expect(await store("http://localhost:1").check()).toBe("The storage service could not be reached.");
  });
});
