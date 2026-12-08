import type { TermService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(300);
const day = z.string().max(10);

/**
 * Academic terms. Any staff member lists them; adding or changing one needs `courses.manage` as an all-branches role. The dates are refused once a
 * per-term fee has been billed in the term (the list says so with `datesLocked`).
 */
export function addTermRoutes(app: Hono<Env>, { terms }: { terms: TermService }) {
  app.get("/terms", async (c) => c.json({ terms: await terms.list({ actor: c.get("principal").userId }) }));
  app.post("/terms", async (c) => {
    const b = await jsonBody(c, z.object({ name: text, startsOn: day, endsOn: day, isCurrent: z.boolean().optional() }).strict());
    return c.json({ term: await terms.create({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.patch("/terms/:id", async (c) => {
    const b = await jsonBody(c, z.object({ name: text.optional(), startsOn: day.optional(), endsOn: day.optional(), isCurrent: z.boolean().optional() }).strict());
    return c.json({ term: await terms.update({ actor: c.get("principal").userId, termId: uuid.parse(c.req.param("id")), ...b }) });
  });
}
