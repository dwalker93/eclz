import { USER_KINDS } from "@workspace/domain";
import { requirePermission, type AccessAdminService, type Db } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();

/**
 * The admin Users & Roles screen's reads and the writes of custom roles. Everything is organization-wide, so each route needs `roles.manage` as an
 * all-branches assignment, like assigning a role does. Reads are `no-store`. A built-in role cannot be changed or deleted, and a role that is still
 * assigned cannot be deleted.
 */
export function addAccessAdminRoutes(app: Hono<Env>, { db, accessAdmin }: { db: Db; accessAdmin: AccessAdminService }) {
  const gate = async (c: { header: (n: string, v: string) => void; get: (k: "principal") => { userId: string } }) => {
    await requirePermission(db, c.get("principal").userId, "roles.manage");
    c.header("cache-control", "no-store");
  };

  app.get("/users", async (c) => {
    await gate(c);
    const q = z
      .object({
        q: z.string().max(100).optional(),
        status: z.enum(["active", "disabled"]).optional(),
        kind: z.enum(USER_KINDS).optional(),
        limit: z.coerce.number().int().min(1).max(100).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    const { q: search, ...rest } = q;
    return c.json(await accessAdmin.users({ search, ...rest }));
  });

  app.get("/users/:id", async (c) => {
    await gate(c);
    return c.json(await accessAdmin.user({ id: uuid.parse(c.req.param("id")) }));
  });

  app.get("/roles", async (c) => {
    await gate(c);
    return c.json(await accessAdmin.roles());
  });

  app.get("/permissions", async (c) => {
    await gate(c);
    return c.json(await accessAdmin.permissions());
  });

  const roleBody = z.object({ description: z.string().max(300).nullish(), permissionCodes: z.array(z.string().min(1).max(100)).min(1).max(200) });

  app.post("/roles", async (c) => {
    const actor = c.get("principal").userId;
    await requirePermission(db, actor, "roles.manage");
    const b = await jsonBody(c, roleBody.extend({ name: z.string().min(1).max(100) }).strict());
    return c.json(await accessAdmin.createRole({ ...b, actor }), 201);
  });

  app.put("/roles/:id", async (c) => {
    const actor = c.get("principal").userId;
    await requirePermission(db, actor, "roles.manage");
    const b = await jsonBody(c, roleBody.extend({ basePermissionCodes: z.array(z.string().min(1).max(100)).max(200).optional() }).strict());
    return c.json(await accessAdmin.updateRole({ roleId: uuid.parse(c.req.param("id")), ...b, actor }));
  });

  app.delete("/roles/:id", async (c) => {
    const actor = c.get("principal").userId;
    await requirePermission(db, actor, "roles.manage");
    return c.json(await accessAdmin.deleteRole({ roleId: uuid.parse(c.req.param("id")), actor }));
  });
}
