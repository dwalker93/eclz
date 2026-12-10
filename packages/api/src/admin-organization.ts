import type { OrganizationService } from "@workspace/domain";
import type { Hono } from "hono";
import type { Env } from "./session";

/** The organization's settings, read only, for any staff member (the screens need its time zone). There is no write route yet. */
export function addOrganizationRoutes(app: Hono<Env>, { organization }: { organization: OrganizationService }) {
  app.get("/organization", async (c) => c.json({ organization: await organization.get({ actor: c.get("principal").userId }) }));
}
