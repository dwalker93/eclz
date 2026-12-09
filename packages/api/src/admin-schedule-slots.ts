import type { ScheduleSlotService } from "@workspace/domain"
import type { Hono } from "hono"
import { z } from "zod"
import { jsonBody } from "./http"
import type { Env } from "./session"

const uuid = z.string().uuid()
const time = z.string().max(5)
const room = z.string().max(120).nullable()

/**
 * The weekly timetable. Any staff member reads the slots (and the dated sessions, read only) of the branches of their own assignments; changing a
 * slot needs `courses.manage` in the course's branch. Dated sessions are made, cancelled and marked in attendance, not here.
 */
export function addScheduleSlotRoutes(
  app: Hono<Env>,
  { scheduleSlots }: { scheduleSlots: ScheduleSlotService }
) {
  const actor = (c: { get: (k: "principal") => { userId: string } }) =>
    c.get("principal").userId

  app.get("/schedule-slots", async (c) =>
    c.json({ slots: await scheduleSlots.list({ actor: actor(c) }) })
  )
  app.get("/schedule-slots/sessions", async (c) => {
    const scope = z
      .enum(["upcoming", "past"])
      .parse(c.req.query("scope") ?? "upcoming")
    // The page marker is absent only when none of its parts is sent. If any part is present (even an empty one) all three must be, and valid: a half
    // marker is an error, never a silent fall back to the first page.
    const parts = {
      sessionDate: c.req.query("afterDate"),
      startsAt: c.req.query("afterTime"),
      id: c.req.query("afterId"),
      asOf: c.req.query("afterDay"),
    }
    const sent = Object.values(parts).some((v) => v !== undefined)
    const after = sent
      ? z
          .object({
            sessionDate: z.string().min(1),
            startsAt: z.string().min(1),
            id: z.string().min(1),
            asOf: z.string().min(1).optional(),
          })
          .strict()
          .parse(parts)
      : null
    return c.json({
      sessions: await scheduleSlots.sessions({ actor: actor(c), scope, after }),
    })
  })
  app.post("/schedule-slots", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          courseId: uuid,
          intakeId: uuid.nullable().optional(),
          weekday: z.number().int(),
          startsAt: time,
          endsAt: time,
          room: room.optional(),
        })
        .strict()
    )
    return c.json(
      { slot: await scheduleSlots.create({ actor: actor(c), ...b }) },
      201
    )
  })
  app.patch("/schedule-slots/:id", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          intakeId: uuid.nullable().optional(),
          weekday: z.number().int().optional(),
          startsAt: time.optional(),
          endsAt: time.optional(),
          room: room.optional(),
        })
        .strict()
    )
    return c.json({
      slot: await scheduleSlots.update({
        actor: actor(c),
        slotId: uuid.parse(c.req.param("id")),
        ...b,
      }),
    })
  })
  app.delete("/schedule-slots/:id", async (c) =>
    c.json(
      await scheduleSlots.remove({
        actor: actor(c),
        slotId: uuid.parse(c.req.param("id")),
      })
    )
  )
}
