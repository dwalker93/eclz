import type { FeeStructureService } from "@workspace/domain"
import type { Hono } from "hono"
import { z } from "zod"
import { jsonBody } from "./http"
import type { Env } from "./session"

const uuid = z.string().uuid()
const text = z.string().max(300)
const day = z.string().max(10)
const money = z.string().max(20)
const percent = z.string().max(7)
const plan = z
  .object({
    name: text,
    installmentCount: z.number().int(),
    downPaymentPercent: percent.optional(),
    intervalDays: z.number().int(),
    surchargePercent: percent.optional(),
  })
  .strict()

/**
 * Course fee structures, their dated rates and installment plans. Any staff member lists those of the branches of their own assignments; every change
 * needs `fees.manage` in the course's branch. Amounts and percents travel as decimal text.
 */
export function addFeeStructureRoutes(
  app: Hono<Env>,
  { feeStructures }: { feeStructures: FeeStructureService }
) {
  const actor = (c: { get: (k: "principal") => { userId: string } }) =>
    c.get("principal").userId

  app.get("/fee-structures", async (c) =>
    c.json({ feeStructures: await feeStructures.list({ actor: actor(c) }) })
  )
  app.post("/fee-structures", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          courseId: uuid,
          intakeId: uuid.nullable().optional(),
          name: text,
          billingType: z.string().max(30),
          frequency: z.string().max(30).nullable().optional(),
          accessDurationMonths: z.number().int().nullable().optional(),
          isDefault: z.boolean().optional(),
          overdueGraceDays: z.number().int().nullable().optional(),
          overdueAction: z.string().max(30).nullable().optional(),
          rate: z
            .object({
              amount: money,
              gradeLevelId: uuid.nullable().optional(),
              effectiveFrom: day.nullable().optional(),
            })
            .strict(),
          installmentOptions: z.array(plan).max(20).optional(),
        })
        .strict()
    )
    return c.json(
      { feeStructure: await feeStructures.create({ actor: actor(c), ...b }) },
      201
    )
  })
  app.patch("/fee-structures/:id", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          name: text.optional(),
          billingType: z.string().max(30).optional(),
          frequency: z.string().max(30).nullable().optional(),
          accessDurationMonths: z.number().int().nullable().optional(),
          overdueGraceDays: z.number().int().nullable().optional(),
          overdueAction: z.string().max(30).nullable().optional(),
          isDefault: z.boolean().optional(),
          isActive: z.boolean().optional(),
        })
        .strict()
    )
    return c.json({
      feeStructure: await feeStructures.update({
        actor: actor(c),
        feeStructureId: uuid.parse(c.req.param("id")),
        ...b,
      }),
    })
  })
  app.post("/fee-structures/:id/rates", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          gradeLevelId: uuid.nullable().optional(),
          amount: money,
          effectiveFrom: day,
        })
        .strict()
    )
    return c.json(
      {
        feeStructure: await feeStructures.addRate({
          actor: actor(c),
          feeStructureId: uuid.parse(c.req.param("id")),
          ...b,
        }),
      },
      201
    )
  })
  app.patch("/fee-rates/:id", async (c) => {
    const b = await jsonBody(
      c,
      z.object({ effectiveTo: day.min(1).nullable().optional() }).strict()
    )
    return c.json({
      feeStructure: await feeStructures.endRate({
        actor: actor(c),
        rateId: uuid.parse(c.req.param("id")),
        ...b,
      }),
    })
  })
  app.post("/fee-structures/:id/installment-options", async (c) => {
    const b = await jsonBody(c, plan)
    return c.json(
      {
        feeStructure: await feeStructures.addInstallmentOption({
          actor: actor(c),
          feeStructureId: uuid.parse(c.req.param("id")),
          ...b,
        }),
      },
      201
    )
  })
  app.patch("/installment-options/:id", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          name: text.optional(),
          installmentCount: z.number().int().optional(),
          downPaymentPercent: percent.optional(),
          intervalDays: z.number().int().optional(),
          surchargePercent: percent.optional(),
          isActive: z.boolean().optional(),
        })
        .strict()
    )
    return c.json({
      feeStructure: await feeStructures.updateInstallmentOption({
        actor: actor(c),
        optionId: uuid.parse(c.req.param("id")),
        ...b,
      }),
    })
  })
}
