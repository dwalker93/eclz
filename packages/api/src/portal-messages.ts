import type { FamilyMessageService, FamilyPortal, TeacherMessageService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();

const opening = { studentId: uuid, subject: z.string().max(1000), body: z.string().max(20000) };
/** To a branch office, or to the teacher of a course: one or the other. */
const newThread = z.union([z.object({ ...opening, branchId: uuid }).strict(), z.object({ ...opening, lecturerId: uuid, courseId: uuid }).strict()]);

/** A family member's conversations with a branch office or a teacher. The service works out whom they may write about from who is signed in. */
export function addFamilyMessageRoutes(router: Hono<Env>, messages: FamilyMessageService, portal: FamilyPortal) {
  const who = (c: { get: (k: "principal") => { userId: string } }) => ({ actor: c.get("principal").userId, portal });
  router.get("/messages", async (c) => c.json(await messages.list(who(c))));
  router.get("/messages/options", async (c) => c.json(await messages.options(who(c))));
  router.get("/messages/unread", async (c) => c.json({ unread: await messages.unreadThreads(who(c)) }));
  router.get("/messages/:id", async (c) => c.json(await messages.thread({ ...who(c), id: uuid.parse(c.req.param("id")) })));
  router.post("/messages", async (c) => {
    const b = await jsonBody(c, newThread);
    return c.json(await messages.create({ ...who(c), ...b }), 201);
  });
  router.post("/messages/:id", async (c) => {
    const b = await jsonBody(c, z.object({ body: z.string().max(20000) }).strict());
    return c.json(await messages.send({ ...who(c), id: uuid.parse(c.req.param("id")), body: b.body }), 201);
  });
  router.post("/messages/:id/read", async (c) => {
    const b = await jsonBody(c, z.object({ upTo: uuid }).strict());
    await messages.markRead({ ...who(c), id: uuid.parse(c.req.param("id")), upTo: b.upTo });
    return c.json({ ok: true });
  });
}

/** A teacher's side: only the conversations families started with them. */
export function addTeacherMessageRoutes(router: Hono<Env>, messages: TeacherMessageService) {
  const actor = (c: { get: (k: "principal") => { userId: string } }) => ({ actor: c.get("principal").userId });
  router.get("/", async (c) => c.json(await messages.list(actor(c))));
  router.get("/unread", async (c) => c.json({ unread: await messages.unreadThreads(actor(c)) }));
  router.get("/:id", async (c) => c.json(await messages.thread({ ...actor(c), id: uuid.parse(c.req.param("id")) })));
  router.post("/:id", async (c) => {
    const b = await jsonBody(c, z.object({ body: z.string().max(20000) }).strict());
    return c.json(await messages.send({ ...actor(c), id: uuid.parse(c.req.param("id")), body: b.body }), 201);
  });
  router.post("/:id/read", async (c) => {
    const b = await jsonBody(c, z.object({ upTo: uuid }).strict());
    await messages.markRead({ ...actor(c), id: uuid.parse(c.req.param("id")), upTo: b.upTo });
    return c.json({ ok: true });
  });
}
