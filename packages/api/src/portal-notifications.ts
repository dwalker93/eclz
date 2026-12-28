import type { NotificationService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

/** The signed-in person's own alerts. Every read and write is keyed on their user id, never on anything the request names. */
export function addNotificationRoutes(router: Hono<Env>, notifications: NotificationService) {
  const me = (c: { get: (k: "principal") => { userId: string } }) => c.get("principal").userId;
  router.get("/notifications", async (c) => c.json(await notifications.inbox({ userId: me(c) })));
  router.get("/notifications/unread", async (c) => c.json({ unread: await notifications.unreadCount(me(c)) }));
  router.post("/notifications/read", async (c) => {
    const b = await jsonBody(c, z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }));
    return c.json({ read: await notifications.markRead({ userId: me(c), ids: b.ids }) });
  });
  router.post("/notifications/read-all", async (c) => {
    const b = await jsonBody(c, z.object({ upTo: z.string().uuid() }));
    return c.json({ read: await notifications.markReadUpTo({ userId: me(c), upTo: b.upTo }) });
  });
}
