import { COMMISSION_CALC_TYPES } from "@workspace/db/schema";
import { COMMISSION_RULE_SCOPES, COMMISSION_RULE_STATUSES, type CommissionRuleService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/**
 * What the institute keeps from each lecturer. Institute-wide, so every route needs `commissions.manage` as an all-branches role. A rate is
 * never edited: end the old rule and add a new one.
 */
export function addCommissionRuleRoutes(app: Hono<Env>, { commissionRules }: { commissionRules: CommissionRuleService }) {
  // Registered before anything with a path parameter, so "summary" is never read as an id. Reading works with the commissions module off.
  app.get("/commission-rules/summary", async (c) => c.json(await commissionRules.summary({ actor: c.get("principal").userId })));
  app.get("/commission-rules", async (c) => {
    const { q: search, ...filters } = z
      .object({
        lecturerId: uuid.optional(),
        activeOn: day.optional(),
        q: z.string().max(100).optional(),
        scope: z.enum(COMMISSION_RULE_SCOPES).optional(),
        calcType: z.enum(COMMISSION_CALC_TYPES).optional(),
        status: z.enum(COMMISSION_RULE_STATUSES).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).optional(),
      })
      .strict()
      .parse(c.req.query());
    return c.json(await commissionRules.list({ actor: c.get("principal").userId, search, ...filters }));
  });
  app.post("/commission-rules", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          lecturerId: uuid,
          scope: z.union([z.object({ courseId: uuid }).strict(), z.object({ subjectId: uuid, gradeLevelId: uuid.optional() }).strict(), z.object({}).strict()]).optional(),
          calcType: z.enum(COMMISSION_CALC_TYPES),
          rate: z.string(),
          effectiveFrom: day,
          effectiveTo: day.nullable().optional(),
        })
        .strict(),
    );
    return c.json(await commissionRules.create({ actor: c.get("principal").userId, ...b }), 201);
  });
  app.post("/commission-rules/:id/end", async (c) => {
    const b = await jsonBody(c, z.object({ effectiveTo: day }).strict());
    return c.json({ rule: await commissionRules.end({ ruleId: uuid.parse(c.req.param("id")), actor: c.get("principal").userId, effectiveTo: b.effectiveTo }) });
  });
  app.delete("/commission-rules/:id", async (c) => {
    await commissionRules.remove({ ruleId: uuid.parse(c.req.param("id")), actor: c.get("principal").userId });
    return c.json({ ok: true });
  });
}
