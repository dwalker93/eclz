import { ServiceError } from "@workspace/domain";
import type { OrganizationService } from "@workspace/domain";
import type { Hono } from "hono";
import type { Env } from "./session";

/** The organization's settings: read by any staff member (the screens need its time zone), changed only with `organization.update`. */
export function addOrganizationRoutes(app: Hono<Env>, { organization }: { organization: OrganizationService }) {
  app.get("/organization", async (c) => c.json({ organization: await organization.get({ actor: c.get("principal").userId }) }));
  // `changes` are the new values; `expected` the values the screen loaded for those same fields (a stale save is refused with 409).
  app.patch("/organization", async (c) => {
    const body = await c.req.json().catch(() => null);
    const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
    if (!isObject(body) || !isObject(body.changes) || !isObject(body.expected))
      throw new ServiceError("invalid_input", "Send the changes and the values you loaded for them.");
    return c.json({ organization: await organization.update({ actor: c.get("principal").userId, changes: body.changes, expected: body.expected }) });
  });
}
