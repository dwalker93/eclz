import type { CourseService } from "@workspace/domain";
import type { Hono } from "hono";
import { z } from "zod";
import { jsonBody } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const text = z.string().max(300);

/**
 * Courses: reading and managing existing ones. Any staff member lists the courses of the branches of their own assignments; changing one needs
 * `courses.manage` in its branch. The kind, learning mode, branch and subject are not sent: they are fixed once a course exists. Creating comes with
 * class setup and programs.
 */
export function addCourseRoutes(app: Hono<Env>, { courses }: { courses: CourseService }) {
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
