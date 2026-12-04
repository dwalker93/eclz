import type { BranchService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(400);

/**
 * Branches. Any staff member lists the branches of their own assignments (for pick-lists); creating, editing and choosing the default need
 * `branches.manage` as an all-branches role. There is no delete or deactivate.
 */
export function addBranchRoutes(app: Hono<Env>, { branches }: { branches: BranchService }) {
  app.get("/branches", async (c) => c.json({ branches: await branches.list({ actor: c.get("principal").userId }) }));
  app.post("/branches", async (c) => {
    const b = await jsonBody(c, z.object({ name: text, address: text.nullable().optional(), phone: text.nullable().optional(), isDefault: z.boolean().optional() }).strict());
    return c.json({ branch: await branches.create({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.patch("/branches/:id", async (c) => {
    const b = await jsonBody(c, z.object({ name: text.optional(), address: text.nullable().optional(), phone: text.nullable().optional() }).strict());
    return c.json({ branch: await branches.update({ actor: c.get("principal").userId, branchId: uuid.parse(c.req.param("id")), ...b }) });
  });
  app.post("/branches/:id/default", async (c) => c.json({ branch: await branches.setDefault({ actor: c.get("principal").userId, branchId: uuid.parse(c.req.param("id")) }) }));
}
