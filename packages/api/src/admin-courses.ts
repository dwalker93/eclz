import type { CourseService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(300);

/**
 * Courses: reading, managing existing ones, and creating programs. Any staff member lists the courses of the branches of their own assignments; changing
 * one needs `courses.manage` in its branch. The kind, learning mode, branch and subject are not sent when editing: they are fixed once a course exists.
 * `POST /courses/programs` makes a program with its intake, default fee and optional teacher in one transaction and needs `courses.manage` and
 * `fees.manage` in the chosen branch. `POST /courses/classes` is class setup: one group and one class per selected grade, each with its own price and
 * weekly slot, in one transaction, with the same two permissions.
 */
export function addCourseRoutes(app: Hono<Env>, { courses }: { courses: CourseService }) {
  app.post("/courses/programs", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          name: text,
          branchId: uuid,
          subjectId: uuid,
          learningMode: z.string().max(30),
          deliveryMode: z.string().max(30),
          capacity: z.number().int().nullable().optional(),
          status: z.string().max(30).optional(),
          intake: z.object({ name: text, startsOn: z.string().max(10), endsOn: z.string().max(10).nullable().optional(), capacity: z.number().int().nullable().optional() }).strict().nullable().optional(),
          fee: z.object({ name: text.nullable().optional(), amount: z.string().max(30), accessDurationMonths: z.number().int().nullable().optional() }).strict(),
          lecturerId: uuid.nullable().optional(),
        })
        .strict(),
    );
    return c.json({ program: await courses.createProgram({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.post("/courses/classes", async (c) => {
    const b = await jsonBody(
      c,
      z
        .object({
          branchId: uuid,
          subjectId: uuid,
          termId: uuid,
          groupName: text.nullable().optional(),
          batchLabel: text.nullable().optional(),
          deliveryMode: z.string().max(30),
          status: z.string().max(30).optional(),
          frequency: z.string().max(30),
          feeName: text.nullable().optional(),
          grades: z
            .array(
              z
                .object({
                  gradeLevelId: uuid,
                  amount: z.string().max(30),
                  capacity: z.number().int().nullable().optional(),
                  slot: z.object({ weekday: z.number().int(), startsAt: z.string().max(5), endsAt: z.string().max(5), room: text.nullable().optional() }).strict(),
                })
                .strict(),
            )
            .max(50),
          lecturerId: uuid.nullable().optional(),
        })
        .strict(),
    );
    return c.json({ setup: await courses.createClasses({ actor: c.get("principal").userId, ...b }) }, 201);
  });
  app.get("/courses", async (c) => c.json({ courses: await courses.list({ actor: c.get("principal").userId }) }));
  app.get("/courses/:id", async (c) => c.json({ course: await courses.get({ actor: c.get("principal").userId, courseId: uuid.parse(c.req.param("id")) }) }));
  app.patch("/courses/:id", async (c) => {
    const b = await jsonBody(
      c,
      z.object({ name: text.optional(), capacity: z.number().int().nullable().optional(), deliveryMode: z.string().max(30).optional(), batchLabel: text.nullable().optional(), status: z.string().max(30).optional() }).strict(),
    );
    return c.json({ course: await courses.update({ actor: c.get("principal").userId, courseId: uuid.parse(c.req.param("id")), ...b }) });
  });
}
