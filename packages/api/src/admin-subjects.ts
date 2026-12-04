import type { SubjectService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(200);

/** Subjects. Any staff member lists them (for pick-lists); adding and editing need `courses.manage` as an all-branches role. There is no delete. */
export function addSubjectRoutes(app: Hono<Env>, { subjects }: { subjects: SubjectService }) {
  app.get("/subjects", async (c) => c.json({ subjects: await subjects.list({ actor: c.get("principal").userId }) }));
  app.post("/subjects", async (c) => {
    const b = await jsonBody(c, z.object({ name: text, code: text.nullable().optional() }).strict());
    return c.json({ subject: await subjects.create({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.patch("/subjects/:id", async (c) => {
    const b = await jsonBody(c, z.object({ name: text.optional(), code: text.nullable().optional() }).strict());
    return c.json({ subject: await subjects.update({ actor: c.get("principal").userId, subjectId: uuid.parse(c.req.param("id")), ...b }) });
  });
}
