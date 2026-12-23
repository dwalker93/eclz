import type { MessageService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const search = z.string().max(100).optional();
const size = (fallback: number) => z.coerce.number().int().min(1).max(5000).default(fallback);

/** Staff conversations. Any signed-in staff member; each route only ever touches threads the caller is in. */
export function addMessageRoutes(app: Hono<Env>, { messages }: { messages: MessageService }) {
  app.get("/message-people", async (c) => {
    const q = z.object({ search }).strict().parse(c.req.query());
    c.header("Cache-Control", "no-store");
    return c.json({ people: await messages.people({ actor: c.get("principal").userId, ...q }) });
  });

  app.get("/message-threads", async (c) => {
    const q = z.object({ search, unread: z.enum(["true", "false"]).optional(), limit: size(30) }).strict().parse(c.req.query());
    c.header("Cache-Control", "no-store");
    return c.json(await messages.list({ actor: c.get("principal").userId, search: q.search, unreadOnly: q.unread === "true", limit: q.limit }));
  });

  app.get("/message-threads/:id", async (c) => {
    const q = z.object({ limit: size(50) }).strict().parse(c.req.query());
    c.header("Cache-Control", "no-store");
    return c.json(await messages.thread({ actor: c.get("principal").userId, id: uuid.parse(c.req.param("id")), limit: q.limit }));
  });

  app.post("/message-threads", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({ subject: z.string().max(1000), participantIds: z.array(uuid).max(200), courseId: uuid.nullable().optional(), body: z.string().max(20000).optional() })
        .strict(),
    );
    return c.json(await messages.create({ actor: c.get("principal").userId, ...b }), 201);
  });

  app.post("/message-threads/:id/messages", async (c) => {
    const b = await jsonBody(c, z.object({ body: z.string().max(20000) }).strict());
    return c.json(await messages.send({ actor: c.get("principal").userId, id: uuid.parse(c.req.param("id")), body: b.body }), 201);
  });

  app.post("/message-threads/:id/read", async (c) => {
    const b = await jsonBody(c, z.object({ upTo: uuid }).strict());
    await messages.markRead({ actor: c.get("principal").userId, id: uuid.parse(c.req.param("id")), upTo: b.upTo });
    return c.json({ ok: true });
  });

  app.post("/message-threads/:id/unread", async (c) => {
    await messages.markUnread({ actor: c.get("principal").userId, id: uuid.parse(c.req.param("id")) });
    return c.json({ ok: true });
  });
}
