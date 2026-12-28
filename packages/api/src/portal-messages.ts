import type { FamilyMessageService, FamilyPortal } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();

/** A family member's own conversations with a branch office. The service works out whom they may write about from who is signed in. */
export function addFamilyMessageRoutes(router: Hono<Env>, messages: FamilyMessageService, portal: FamilyPortal) {
  const who = (c: { get: (k: "principal") => { userId: string } }) => ({ actor: c.get("principal").userId, portal });
  router.get("/messages", async (c) => c.json(await messages.list(who(c))));
  router.get("/messages/options", async (c) => c.json(await messages.options(who(c))));
  router.get("/messages/unread", async (c) => c.json({ unread: await messages.unreadThreads(who(c)) }));
  router.get("/messages/:id", async (c) => c.json(await messages.thread({ ...who(c), id: uuid.parse(c.req.param("id")) })));
  router.post("/messages", async (c) => {
    const b = await jsonBody(c, z.object({ studentId: uuid, branchId: uuid, subject: z.string().max(1000), body: z.string().max(20000) }).strict());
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
