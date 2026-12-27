import { createPaymentSettingsService, type Db } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(400);

/** The payment methods and the branches' bank accounts. Who may do what is decided by the service. */
export function addPaymentSettingsRoutes(app: Hono<Env>, { db }: { db: Db }) {
  const settings = createPaymentSettingsService(db);
  const actor = (c: { get: (key: "principal") => { userId: string } }) => c.get("principal").userId;

  app.get("/payment-settings", async (c) => {
    c.header("cache-control", "no-store");
    return c.json(await settings.overview({ actor: actor(c) }));
  });
  app.patch("/payment-methods/:id", async (c) => {
    const b = await jsonBody(c, z.object({ label: text.optional(), isActive: z.boolean().optional() }).strict());
    await settings.updateMethod({ actor: actor(c), methodId: uuid.parse(c.req.param("id")), ...b });
    return c.json({ ok: true });
  });
  app.post("/bank-accounts", async (c) => {
    const b = await jsonBody(c, z.object({ branchId: uuid, bankName: text, bankBranchName: text.nullable().optional(), accountName: text, accountNumber: text }).strict());
    return c.json(await settings.addAccount({ actor: actor(c), ...b }), 201);
  });
  app.patch("/bank-accounts/:id", async (c) => {
    const b = await jsonBody(c, z.object({ bankName: text.optional(), bankBranchName: text.nullable().optional(), accountName: text.optional(), accountNumber: text.optional(), isActive: z.boolean().optional() }).strict());
    await settings.updateAccount({ actor: actor(c), accountId: uuid.parse(c.req.param("id")), ...b });
    return c.json({ ok: true });
  });
  app.get("/bank-accounts/:id/number", async (c) => {
    c.header("cache-control", "no-store");
    return c.json({ accountNumber: await settings.accountNumber({ actor: actor(c), accountId: uuid.parse(c.req.param("id")) }) });
  });
}
