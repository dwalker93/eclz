import type { IntakeService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(300);
const day = z.string().max(10);

/**
 * Intakes of scheduled programs. Any staff member lists those of the branches of their own assignments; adding or changing one needs `courses.manage`
 * in the program's branch. The program of an intake is fixed once it exists.
 */
export function addIntakeRoutes(app: Hono<Env>, { intakes }: { intakes: IntakeService }) {
  app.get("/intakes", async (c) => c.json({ intakes: await intakes.list({ actor: c.get("principal").userId }) }));
  app.post("/intakes", async (c) => {
    const b = await jsonBody(
      c,
      z.object({ courseId: uuid, name: text, startsOn: day, endsOn: day.nullable().optional(), capacity: z.number().int().nullable().optional(), status: z.string().max(30).optional() }).strict(),
    );
    return c.json({ intake: await intakes.create({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.patch("/intakes/:id", async (c) => {
    const b = await jsonBody(
      c,
      z.object({ name: text.optional(), startsOn: day.optional(), endsOn: day.nullable().optional(), capacity: z.number().int().nullable().optional(), status: z.string().max(30).optional() }).strict(),
    );
    return c.json({ intake: await intakes.update({ actor: c.get("principal").userId, intakeId: uuid.parse(c.req.param("id")), ...b }) });
  });
}
