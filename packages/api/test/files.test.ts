/** Uploads against an in-memory stand-in for R2: what is accepted, what is thrown away, and whose upload may be attached. */
import { afterAll, describe, expect, test } from "bun:test";
import { createAccessControlService, ServiceError } from "@workspace/domain";
import { createUploads, looksLike, requireOwnUpload } from "../src/files";
import { createR2Store } from "../src/storage";
import { createScenarioDb } from "./setup";
import { startFakeR2 } from "./support/fake-r2";

const { db, q, id, close } = await createScenarioDb();
const fake = startFakeR2();
afterAll(async () => {
  fake.stop();
  await close();
});

const acl = createAccessControlService(db);
const user = (email: string) => id(`INSERT INTO "user" (email, status) VALUES ($1, 'active')`, [email]);
const root = await user("root@example.com");
await acl.assignRole({ userId: root, roleName: "root_admin", actor: root });
const nobody = await user("nobody@example.com");

const store = createR2Store({ accountId: "acct", bucket: "bucket", accessKeyId: "AKIA", secretAccessKey: "secret", endpoint: fake.url });
let clock = Date.UTC(2027, 0, 1);
const uploads = createUploads({ db, store, key: "secret", now: () => clock });

const bytes = (text: string) => new TextEncoder().encode(text);
const PDF = bytes("%PDF-1.7\nhello");
const put = async (url: string, type: string, body: Uint8Array) => expect((await fetch(url, { method: "PUT", headers: { "content-type": type }, body: body as BodyInit })).status).toBe(200);
const code = async (fn: () => Promise<unknown>) => {
  try {
    await fn();
  } catch (e) {
    return e instanceof ServiceError ? e.code : String(e);
  }
  return "ok";
};
async function upload(body = PDF, over: Partial<Parameters<typeof uploads.start>[0]> = {}) {
  const started = await uploads.start({ user: root, purpose: "content", type: "application/pdf", size: body.length, ...over });
  await put(started.url, started.headers["content-type"], body);
  return started;
}

describe("uploading", () => {
  test("a checked file is kept in its own place and recorded once", async () => {
    const started = await upload();
    expect(started.url).toContain("X-Amz-Signature=");
    expect(started.url).toContain("X-Amz-Expires=600");
    expect(started.url).toContain("content-type");
    const { fileId } = await uploads.finish({ user: root, token: started.token });
    const [row] = await q(`SELECT uploaded_by, storage_key, mime_type, size_bytes FROM file WHERE id = $1`, [fileId]);
    expect(row).toMatchObject({ uploaded_by: root, mime_type: "application/pdf", size_bytes: PDF.length });
    const key = row!.storage_key as string;
    // Named after the ticket, plus the attempt that made it.
    expect(key).toMatch(/^files\/content\/[0-9a-f-]{36}-[0-9a-f-]{36}\.pdf$/);
    expect(key.startsWith(`files/content/${fileId}-`)).toBe(true);
    expect([...fake.objects.keys()]).toEqual([key]);
    // Using the upload link again, then asking again, changes nothing that was checked.
    await put(started.url, "application/pdf", bytes("%PDF- something else"));
    expect((await uploads.finish({ user: root, token: started.token })).fileId).toBe(fileId);
    expect(fake.objects.get(key)!.body).toEqual(PDF);
    expect(await (await fetch(await store.getUrl(key))).text()).toBe("%PDF-1.7\nhello");
    await requireOwnUpload(db, root, fileId, "content");
    expect(await code(() => requireOwnUpload(db, root, fileId, "payout_proof"))).toBe("invalid_input");
    expect(await code(() => requireOwnUpload(db, nobody, fileId, "content"))).toBe("invalid_input");
    expect(await code(() => requireOwnUpload(db, root, crypto.randomUUID(), "content"))).toBe("invalid_input");
  });

  test("a file of another size or another kind is not kept", async () => {
    fake.objects.clear();
    const count = async () => (await q(`SELECT count(*)::int AS n FROM file`))[0]!.n;
    const before = await count();
    for (const [body, size] of [[PDF, PDF.length + 1], [bytes("<html>not a pdf</html>"), 22]] as const) {
      const started = await uploads.start({ user: root, purpose: "content", type: "application/pdf", size });
      await put(started.url, "application/pdf", body);
      expect(await code(() => uploads.finish({ user: root, token: started.token }))).toBe("invalid_input");
      expect(fake.objects.size).toBe(0);
    }
    expect(await count()).toBe(before);
    const never = await uploads.start({ user: root, purpose: "content", type: "application/pdf", size: 5 });
    expect(await code(() => uploads.finish({ user: root, token: never.token }))).toBe("invalid_input");
  });

  test("types, sizes, permission, owner, expiry and a changed ticket are refused", async () => {
    const start = (over: Partial<Parameters<typeof uploads.start>[0]>) => code(() => uploads.start({ user: root, purpose: "payout_proof", type: "application/pdf", size: 10, ...over }));
    expect(await start({})).toBe("ok");
    expect(await start({ user: nobody })).toBe("forbidden");
    expect(await start({ type: "text/html" })).toBe("invalid_input");
    expect(await start({ type: "constructor" })).toBe("invalid_input");
    expect(await start({ purpose: "question_image" })).toBe("invalid_input");
    expect(await start({ size: 0 })).toBe("invalid_input");
    expect(await start({ size: 5 * 1024 * 1024 })).toBe("ok");
    expect(await start({ size: 5 * 1024 * 1024 + 1 })).toBe("invalid_input");
    expect(await start({ purpose: "content", size: 50 * 1024 * 1024 })).toBe("ok");

    const started = await upload();
    const finish = (over: { user?: string; token?: string }) => code(() => uploads.finish({ user: root, token: started.token, ...over }));
    expect(await finish({ user: nobody })).toBe("forbidden");
    const [body, mac] = started.token.split(".") as [string, string];
    const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body, "base64url").toString()), purpose: "payout_proof" })).toString("base64url");
    expect(await finish({ token: `${forged}.${mac}` })).toBe("invalid_input");
    expect(await finish({ token: "nonsense" })).toBe("invalid_input");
    clock += 61 * 60 * 1000;
    expect(await finish({})).toBe("invalid_input");
    clock -= 61 * 60 * 1000;
    expect(await finish({})).toBe("ok");
  });

  test("only the uploader finishes an upload, and only while still allowed", async () => {
    const other = await user("other@example.com");
    await acl.assignRole({ userId: other, roleName: "root_admin", actor: root });
    const mine = await upload();
    // Someone who may upload too is still not the one this upload belongs to.
    expect(await code(() => uploads.finish({ user: other, token: mine.token }))).toBe("forbidden");

    const theirs = await upload(PDF, { user: other });
    await q(`DELETE FROM staff_role_assignment WHERE user_id = $1`, [other]);
    expect(await code(() => uploads.finish({ user: other, token: theirs.token }))).toBe("forbidden");
  });

  test("first bytes tell the kinds apart", () => {
    const none = new Uint8Array();
    const b = (...n: number[]) => new Uint8Array(n);
    expect(looksLike("image/png", b(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), none)).toBe(true);
    expect(looksLike("image/jpeg", b(0xff, 0xd8, 0xff, 0xe0), none)).toBe(true);
    expect(looksLike("image/webp", bytes("RIFF0000WEBPVP8 "), none)).toBe(true);
    expect(looksLike("image/webp", bytes("RIFF0000WAVEfmt "), none)).toBe(false);
    expect(looksLike("image/png", PDF, none)).toBe(false);
    const zip = b(0x50, 0x4b, 0x03, 0x04);
    const docx = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    const pptx = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
    expect([looksLike(docx, zip, bytes("..word/document.xml..")), looksLike(pptx, zip, bytes("..ppt/presentation.xml.."))]).toEqual([true, true]);
    expect([looksLike(docx, zip, bytes("..ppt/x")), looksLike(pptx, zip, bytes("..word/x")), looksLike(docx, PDF, bytes("word/"))]).toEqual([false, false, false]);
  });
});

describe("completions that overlap", () => {
  /** The fake storage, keeping note of which finished objects exist. Each call also asks the database something, as other requests would. */
  function watched(change: Partial<typeof store> = {}) {
    const kept = new Set<string>()
    const counted = createUploads({
      db,
      store: {
        ...store,
        // This would never answer if a transaction were open around the storage work: PGlite has one connection.
        copy: async (from, to) => {
          await q(`SELECT 1`)
          const done = await store.copy(from, to)
          if (done) kept.add(to)
          return done
        },
        remove: async (key) => {
          kept.delete(key)
          await store.remove(key)
        },
        ...change,
      },
      key: "secret",
      now: () => clock,
    })
    return { kept, uploads: counted }
  }
  const keyOf = async (fileId: string) => (await q(`SELECT storage_key FROM file WHERE id = $1`, [fileId]))[0]!.storage_key as string

  test("one ticket gives one file however often it is completed at once, and only that file's object is kept", async () => {
    const { kept, uploads: counted } = watched()
    const started = await upload()
    const done = await Promise.all([1, 2, 3].map(() => counted.finish({ user: root, token: started.token })))
    expect(new Set(done.map((d) => d.fileId)).size).toBe(1)
    expect([...kept]).toEqual([await keyOf(done[0]!.fileId)])
  })

  test("a completion that finds the upload already cleared by another one gets that one's file", async () => {
    const started = await upload()
    let first = ""
    const { uploads: late } = watched({
      copy: async (from, to) => {
        first = (await uploads.finish({ user: root, token: started.token })).fileId
        return store.copy(from, to)
      },
    })
    const second = await late.finish({ user: root, token: started.token })
    expect(second.fileId).toBe(first)
  })

  test("a copy that could not be checked is not left behind", async () => {
    const { kept, uploads: counted } = watched({
      read: async () => {
        throw new Error("storage is down")
      },
    })
    const started = await upload()
    await expect(counted.finish({ user: root, token: started.token })).rejects.toThrow("storage is down")
    expect(kept.size).toBe(0)
  })

  test("slip links handed out early cannot take a person past the limit, and a finished one can still be asked for again", async () => {
    const pupilUser = await user("slips@example.com")
    await id(`INSERT INTO student (student_no, full_name, date_of_birth, user_id) VALUES ('SL-1','Slip Pupil','2010-01-01',$1)`, [pupilUser])
    clock = Date.now()
    const tickets: Awaited<ReturnType<typeof upload>>[] = []
    for (let i = 0; i < 11; i++) tickets.push(await upload(PDF, { user: pupilUser, purpose: "payment_slip" }))
    const ids = []
    for (const t of tickets.slice(0, 10)) ids.push((await uploads.finish({ user: pupilUser, token: t.token })).fileId)
    const slips = () => [...fake.objects.keys()].filter((k) => k.startsWith("files/payment_slip/")).length
    const before = slips()
    expect(await code(() => uploads.finish({ user: pupilUser, token: tickets[10]!.token }))).toBe("invalid_input")
    // The refused copy is not left in storage.
    expect(slips()).toBe(before)
    expect((await uploads.finish({ user: pupilUser, token: tickets[0]!.token })).fileId).toBe(ids[0]!)
    expect((await q(`SELECT count(*)::int AS n FROM file WHERE uploaded_by = $1`, [pupilUser]))[0]!.n).toBe(10)
  })
})
