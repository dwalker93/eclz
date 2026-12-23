import { EXTERNAL_CHANNELS, SENT_EVENT_NAMES, type ExternalChannel, type NotificationAdminService, type SentEvent } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const channel = z.enum(EXTERNAL_CHANNELS as [ExternalChannel, ...ExternalChannel[]]);
const event = z.enum(SENT_EVENT_NAMES as [SentEvent, ...SentEvent[]]);

/** The admin Notifications screen: the delivery log with its two repairs, the channel switches and the templates. All need `notifications.manage`. */
export function addNotificationRoutes(app: Hono<Env>, { notificationAdmin }: { notificationAdmin: NotificationAdminService }) {
  app.get("/notifications", async (c) => {
    const q = z
      .object({
        search: z.string().max(200).optional(),
        channel: z.enum(["in_app", "email", "sms", "push"]).optional(),
        status: z.enum(["queued", "sending", "sent", "failed", "unconfirmed"]).optional(),
        event: z.string().max(50).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    c.header("Cache-Control", "no-store");
    return c.json(await notificationAdmin.list({ actor: c.get("principal").userId, ...q }));
  });
  app.post("/notifications/:id/retry", async (c) => {
    await notificationAdmin.retry({ actor: c.get("principal").userId, id: uuid.parse(c.req.param("id")) });
    return c.json({ ok: true });
  });
  app.post("/notifications/:id/resolve", async (c) => {
    const b = await jsonBody(c, z.object({ outcome: z.enum(["sent", "not_delivered"]), attempt: z.number().int().min(0) }).strict());
    await notificationAdmin.resolve({ actor: c.get("principal").userId, id: uuid.parse(c.req.param("id")), ...b });
    return c.json({ ok: true });
  });
  app.get("/notification-channels", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ channels: await notificationAdmin.channels({ actor: c.get("principal").userId }) });
  });
  app.put("/notification-channels/:channel", async (c) => {
    const b = await jsonBody(c, z.object({ enabled: z.boolean() }).strict());
    await notificationAdmin.setChannel({ actor: c.get("principal").userId, channel: channel.parse(c.req.param("channel")), ...b });
    return c.json({ ok: true });
  });
  app.get("/notification-templates", async (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({ templates: await notificationAdmin.templates({ actor: c.get("principal").userId }) });
  });
  app.put("/notification-templates/:event/:channel", async (c) => {
    const b = await jsonBody(c, z.object({ subject: z.string().nullable().optional(), body: z.string() }).strict());
    await notificationAdmin.saveTemplate({ actor: c.get("principal").userId, event: event.parse(c.req.param("event")), channel: channel.parse(c.req.param("channel")), ...b });
    return c.json({ ok: true });
  });
}
