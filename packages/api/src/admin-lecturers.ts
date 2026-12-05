import type { LecturerService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const name = z.string().max(300);
const long = z.string().max(3000);
const branchIds = z.array(uuid).min(1).max(100);

/**
 * Lecturers. Any staff member lists the lecturers who teach at a branch of their own assignments (for pick-lists); adding and editing need
 * `lecturers.manage` as an all-branches role. The portal flag and the login are not set here. There is no delete.
 */
export function addLecturerRoutes(app: Hono<Env>, { lecturers }: { lecturers: LecturerService }) {
  app.get("/lecturers", async (c) => {
    const actor = c.get("principal").userId;
    // `canManage` is what the server would decide for a write, so the screen shows Add and Edit only to someone who can use them; the write still checks.
    const [list, canManage] = await Promise.all([lecturers.list({ actor }), lecturers.canManage({ actor })]);
    return c.json({ lecturers: list, canManage });
  });
  app.post("/lecturers", async (c) => {
    const b = await jsonBody(c, z.object({ fullName: name, qualification: long.nullable().optional(), bio: long.nullable().optional(), branchIds }).strict());
    return c.json({ lecturer: await lecturers.create({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.patch("/lecturers/:id", async (c) => {
    const b = await jsonBody(c, z.object({ fullName: name.optional(), qualification: long.nullable().optional(), bio: long.nullable().optional(), branchIds: branchIds.optional() }).strict());
    return c.json({ lecturer: await lecturers.update({ actor: c.get("principal").userId, lecturerId: uuid.parse(c.req.param("id")), ...b }) });
  });
}
