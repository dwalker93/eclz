import type { GradeLevelService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(200);

/**
 * Grade levels. Any staff member lists them (for pick-lists); adding and editing need `courses.manage` as an all-branches role. The ordinal is never sent:
 * a new grade goes last and an existing one keeps its place. There is no delete.
 */
export function addGradeLevelRoutes(app: Hono<Env>, { gradeLevels }: { gradeLevels: GradeLevelService }) {
  app.get("/grade-levels", async (c) => c.json({ gradeLevels: await gradeLevels.list({ actor: c.get("principal").userId }) }));
  app.post("/grade-levels", async (c) => {
    const b = await jsonBody(c, z.object({ name: text, stage: text }).strict());
    return c.json({ gradeLevel: await gradeLevels.create({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.patch("/grade-levels/:id", async (c) => {
    const b = await jsonBody(c, z.object({ name: text.optional(), stage: text.optional() }).strict());
    return c.json({ gradeLevel: await gradeLevels.update({ actor: c.get("principal").userId, gradeLevelId: uuid.parse(c.req.param("id")), ...b }) });
  });
}
