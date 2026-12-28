import { createPortalSchoolService, type Db } from "@workspace/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

/**
 * A student's classes, for the student portal and, under `/children/:id`, for the parent portal. `studentOf` decides whose they are and refuses
 * anyone else's. Online class links go out only where `links` is set, which is the student's own portal.
 */
export function addSchoolRoutes(app: Hono<Env>, { db, prefix, studentOf, links }: { db: Db; prefix: string; studentOf: (c: Context<Env>) => Promise<string>; links: boolean }) {
  const school = createPortalSchoolService(db);
  const send = (c: Context<Env>, body: object) => {
    c.header("cache-control", "no-store");
    return c.json(body);
  };
  app.get(`${prefix}/home`, async (c) => send(c, await school.home(await studentOf(c), { links })));
  app.get(`${prefix}/courses`, async (c) => send(c, await school.courses(await studentOf(c))));
  app.get(`${prefix}/timetable`, async (c) => {
    const studentId = await studentOf(c);
    const q = z.object({ day: z.string().max(10).optional() }).parse(c.req.query());
    return send(c, await school.timetable(studentId, { ...q, links }));
  });
  app.get(`${prefix}/attendance/log`, async (c) => {
    const studentId = await studentOf(c);
    const q = z.object({ courseId: z.string().uuid().optional(), month: z.string().max(7).optional() }).parse(c.req.query());
    return send(c, await school.attendanceLog(studentId, q));
  });
}
