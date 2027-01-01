import type { IntegrationService } from "@workspace/domain";
import type { Hono } from "hono";
import type { Storage } from "./admin-files";
import type { Env } from "./session";

/** The Integrations screen: what is set up, and a harmless test of file storage. No setting's value is ever sent. */
export function addIntegrationRoutes(app: Hono<Env>, { integrations, storage }: { integrations: IntegrationService; storage?: Storage }) {
  app.get("/integrations", async (c) => {
    const status = await integrations.status({ actor: c.get("principal").userId });
    return c.json({ ...status, storage: { configured: !!storage } });
  });
  app.post("/integrations/storage/test", async (c) => {
    await integrations.allow({ actor: c.get("principal").userId });
    const problem = storage ? await storage.store.check() : "File storage is not set up.";
    return c.json({ ok: problem === null, problem });
  });
}
