import type { AuthService } from "@workspace/auth";
import { ServiceError, type AccessControlService, type LecturerService } from "@workspace/domain";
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
 * `lecturers.manage` as an all-branches role, as do the login, its temporary password and the portal switch. There is no delete.
 */
export function addLecturerRoutes(app: Hono<Env>, { lecturers, auth, acl }: { lecturers: LecturerService; auth: AuthService; acl: AccessControlService }) {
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

  // ---- portal access: a login, its temporary password, then the switch

  app.get("/lecturers/:id/login", async (c) => {
    c.header("cache-control", "no-store");
    return c.json({ login: await lecturers.loginOf({ actor: c.get("principal").userId, lecturerId: uuid.parse(c.req.param("id")) }) });
  });
  app.post("/lecturers/:id/login", async (c) => {
    const b = await jsonBody(c, z.object({ email: z.string().max(320).optional(), username: z.string().max(100).optional() }).strict());
    await lecturers.grantLogin({ actor: c.get("principal").userId, lecturerId: uuid.parse(c.req.param("id")), ...b });
    return c.json({ ok: true }, 201);
  });
  app.post("/lecturers/:id/temporary-password", async (c) => {
    const r = await auth.issueLecturerPassword({ lecturerId: uuid.parse(c.req.param("id")), actor: c.get("principal").userId });
    c.header("cache-control", "no-store");
    return c.json({ password: r.password }, 201);
  });
  app.post("/lecturers/:id/portal", async (c) => {
    const actor = c.get("principal").userId;
    const lecturerId = uuid.parse(c.req.param("id"));
    const { enabled } = await jsonBody(c, z.object({ enabled: z.boolean() }).strict());
    if (!(await lecturers.canManage({ actor }))) throw new ServiceError("forbidden", "You may not do this (lecturers.manage).");
    await acl.setLecturerPortal({ lecturerId, enabled, actor });
    return c.json({ enabled });
  });
}
