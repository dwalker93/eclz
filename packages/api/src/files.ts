import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { file, guardian, payment, student } from "@workspace/db/schema";
import { authorize, authorizeAnywhere, requireLecturerPermission, ServiceError, type Db } from "@workspace/domain";
import { and, eq, gt, isNull, like, sql } from "drizzle-orm";
import type { FileStore } from "./storage";

const MB = 1024 * 1024;
const IMAGES = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" } as const;
const OFFICE = {
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
} as const;

/** Slips are sent in by students and parents, through the portals. Every other purpose is staff's, through the admin app. */
async function isStudentOrGuardian(db: Db, user: string): Promise<boolean> {
  const [s] = await db.select({ id: student.id }).from(student).where(eq(student.userId, user)).limit(1);
  if (s) return true;
  const [g] = await db.select({ id: guardian.id }).from(guardian).where(eq(guardian.userId, user)).limit(1);
  return !!g;
}

/** A teacher's role counts only for what is theirs, so it is asked for by name: it is not one of the staff permissions. */
async function teacherMay(db: Db, user: string, code: "content.manage" | "exams.manage"): Promise<boolean> {
  try {
    await requireLecturerPermission(db, user, code);
    return true;
  } catch (e) {
    if (e instanceof ServiceError) return false;
    throw e;
  }
}

/** How many slips one person may upload in a day without sending them with a payment, so uploading cannot be used to fill the bucket. */
export const MAX_UNSENT_SLIPS = 10;

/** What may be uploaded for what, and who may. */
export const PURPOSES = {
  content: { max: 50 * MB, types: { "application/pdf": "pdf", ...IMAGES, ...OFFICE }, allowed: async (db: Db, user: string) => (await authorizeAnywhere(db, user, "content.manage")) || teacherMay(db, user, "content.manage") },
  payout_proof: { max: 5 * MB, types: { "application/pdf": "pdf", ...IMAGES }, allowed: (db: Db, user: string) => authorize(db, user, "payouts.manage") },
  question_image: { max: 5 * MB, types: IMAGES, allowed: async (db: Db, user: string) => (await authorizeAnywhere(db, user, "exams.manage")) || teacherMay(db, user, "exams.manage") },
  payment_slip: { max: 5 * MB, types: { "application/pdf": "pdf", ...IMAGES }, allowed: isStudentOrGuardian },
} satisfies Record<string, { max: number; types: Record<string, string>; allowed: (db: Db, user: string) => Promise<boolean> }>;

export type Purpose = keyof typeof PURPOSES;

const starts = (bytes: Uint8Array, at: number, ...expected: number[]) => expected.every((b, i) => bytes[at + i] === b);
const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));

/** Whether the file is what it was said to be, by its first bytes. Word and PowerPoint files are ZIP files, told apart by the folder named in the ZIP's index at the end. */
export function looksLike(type: string, head: Uint8Array, tail: Uint8Array): boolean {
  if (type === "application/pdf") return starts(head, 0, ...ascii("%PDF-"));
  if (type === "image/png") return starts(head, 0, 0x89, ...ascii("PNG"), 0x0d, 0x0a, 0x1a, 0x0a);
  if (type === "image/jpeg") return starts(head, 0, 0xff, 0xd8, 0xff);
  if (type === "image/webp") return starts(head, 0, ...ascii("RIFF")) && starts(head, 8, ...ascii("WEBP"));
  if (!(type in OFFICE) || !starts(head, 0, 0x50, 0x4b, 0x03, 0x04)) return false;
  return Buffer.from(tail).includes(type.includes("wordprocessingml") ? "word/" : "ppt/");
}

type Ticket = { id: string; purpose: Purpose; user: string; type: string; size: number; expires: number };

const temporary = (t: Ticket) => `tmp/${t.id}`;
/** A key of its own for each completion, so that no completion can ever write over, or remove, what another one recorded. */
const kept = (t: Ticket) => `files/${t.purpose}/${t.id}-${randomUUID()}.${(PURPOSES[t.purpose].types as Record<string, string>)[t.type]}`;

/**
 * Uploading in two steps. `start` hands out a link to PUT the file into a temporary place; `finish` copies it to its own place, checks that
 * copy, and only then records it. Checking the copy means the upload link, still valid for a while, cannot change what was checked. Nothing is
 * stored between the steps: what `start` decided travels in a signed ticket.
 */
export function createUploads({ db, store, key, now = () => Date.now() }: { db: Db; store: FileStore; key: string; now?: () => number }) {
  const sign = (body: string) => createHmac("sha256", `upload:${key}`).update(body).digest("base64url");

  function open(token: string): Ticket {
    const [body = "", mac = ""] = token.split(".");
    const expected = Buffer.from(sign(body));
    const given = Buffer.from(mac);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new ServiceError("invalid_input", "This upload is not valid. Choose the file again.");
    return JSON.parse(Buffer.from(body, "base64url").toString()) as Ticket;
  }

  async function need(user: string, purpose: Purpose) {
    if (!(await PURPOSES[purpose].allowed(db, user))) throw new ServiceError("forbidden", "You may not upload this file.");
  }

  /** How many slips this person has uploaded in the last day and not sent with a payment. */
  async function unsentSlips(q: Pick<Db, "select">, user: string): Promise<number> {
    const [row] = await q
      .select({ n: sql<number>`count(*)::int` })
      .from(file)
      .leftJoin(payment, eq(payment.slipFileId, file.id))
      .where(and(eq(file.uploadedBy, user), like(file.storageKey, "files/payment\\_slip/%"), isNull(payment.id), gt(file.createdAt, new Date(now() - 24 * 60 * 60 * 1000))));
    return row!.n;
  }
  const tooMany = () => new ServiceError("invalid_input", "Too many slips were uploaded without being sent. Try again tomorrow.");

  return {
    async start(input: { user: string; purpose: Purpose; type: string; size: number }) {
      await need(input.user, input.purpose);
      if (input.purpose === "payment_slip" && (await unsentSlips(db, input.user)) >= MAX_UNSENT_SLIPS) throw tooMany();
      const rule = PURPOSES[input.purpose];
      if (!Object.hasOwn(rule.types, input.type)) throw new ServiceError("invalid_input", "This type of file cannot be uploaded here.");
      if (!Number.isInteger(input.size) || input.size < 1 || input.size > rule.max) throw new ServiceError("invalid_input", `The file must be at most ${rule.max / MB} MB and not empty.`);
      const ticket: Ticket = { id: randomUUID(), purpose: input.purpose, user: input.user, type: input.type, size: input.size, expires: now() + 60 * 60 * 1000 };
      const body = Buffer.from(JSON.stringify(ticket)).toString("base64url");
      return { url: await store.putUrl(temporary(ticket), input.type), headers: { "content-type": input.type }, token: `${body}.${sign(body)}` };
    },

    async finish(input: { user: string; token: string }): Promise<{ fileId: string }> {
      const ticket = open(input.token);
      if (ticket.user !== input.user) throw new ServiceError("forbidden", "This upload belongs to someone else.");
      if (ticket.expires < now()) throw new ServiceError("invalid_input", "This upload has expired. Choose the file again.");
      await need(input.user, ticket.purpose);
      // The file's id is the ticket's, so a ticket gives one file however often, and on however many instances, it is completed.
      const recorded = async (q: Pick<Db, "select">) => (await q.select({ id: file.id }).from(file).where(eq(file.id, ticket.id)))[0];
      // Asked again after it succeeded (a lost answer): the same file, without touching storage.
      if (await recorded(db)) return { fileId: ticket.id };

      // Storage is worked on outside any transaction: a slow storage service must not hold database connections.
      const storageKey = kept(ticket);
      const discard = () => store.remove(storageKey).catch(() => undefined);
      if (!(await store.copy(temporary(ticket), storageKey))) {
        // Another completion of this ticket may have just recorded the file and cleared the temporary copy.
        if (await recorded(db)) return { fileId: ticket.id };
        throw new ServiceError("invalid_input", "The file did not arrive. Upload it again.");
      }
      try {
        const size = await store.size(storageKey);
        const good = size === ticket.size && looksLike(ticket.type, await store.read(storageKey, "bytes=0-15"), ticket.type in OFFICE ? await store.read(storageKey, "bytes=-262144") : new Uint8Array());
        if (!good) {
          await store.remove(temporary(ticket));
          throw new ServiceError("invalid_input", "The file is not what it was said to be, so it was not kept.");
        }
      } catch (e) {
        await discard();
        throw e;
      }

      const row = { id: ticket.id, uploadedBy: input.user, storageKey, mimeType: ticket.type, sizeBytes: ticket.size };
      const add = async (q: Pick<Db, "insert">) => (await q.insert(file).values(row).onConflictDoNothing().returning({ id: file.id })).length > 0;
      let ours: boolean;
      try {
        ours =
          ticket.purpose !== "payment_slip"
            ? await add(db)
            : // Several links can be handed out before any file arrives, so the limit is checked again where the file is recorded.
              await db.transaction(async (tx) => {
                await tx.execute(sql`SELECT pg_advisory_xact_lock(7031, hashtext(${input.user}))`);
                if (await recorded(tx)) return false;
                if ((await unsentSlips(tx, input.user)) >= MAX_UNSENT_SLIPS) throw tooMany();
                return add(tx);
              });
      } catch (e) {
        // Only when it is certain nothing was recorded. After a lost answer from the database the copy may be the recorded one.
        if (e instanceof ServiceError) await discard();
        throw e;
      }
      if (!ours) await discard();
      // A leftover temporary copy is cleared by the bucket's own rule, so failing to remove it does not fail the upload.
      await store.remove(temporary(ticket)).catch(() => undefined);
      return { fileId: ticket.id };
    },
  };
}

/**
 * A request names a file by id, so the id must be one this person uploaded for this purpose. Without this, someone could attach any stored file
 * (another student's payment slip) to a record they can read, and then download it.
 */
export async function requireOwnUpload(db: Db, user: string, fileId: string, purpose: Purpose): Promise<void> {
  const [row] = await db.select({ by: file.uploadedBy, key: file.storageKey }).from(file).where(eq(file.id, fileId));
  if (!row || row.by !== user || !row.key.startsWith(`files/${purpose}/`)) throw new ServiceError("invalid_input", "Upload the file again.");
}
