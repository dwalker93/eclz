import { createPortalRegisterService, createPortalTeachingService, createTeachingNoticeService, isCalendarDay, isModuleOn, normalizeClockTime, type Db } from "@workspace/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import { jsonBody, LARGE_JSON_BODY_LIMIT } from "./http";
import type { Env } from "./session";

const uuid = z.string().uuid();
const time = z.string().refine((v) => normalizeClockTime(v) !== null, "Use a real time like 09:00.");

/** A teacher's own courses, classes and record. The router has already required a lecturer. */
export function addTeachingRoutes(app: Hono<Env>, { db }: { db: Db }) {
  const teaching = createPortalTeachingService(db);
  const me = (c: Context<Env>) => c.get("principal").identity.lecturerId!;
  const send = (c: Context<Env>, body: object) => {
    c.header("cache-control", "no-store");
    return c.json(body);
  };
  // Which switchable pages this portal has, so its menu can leave the others out. The routes behind them refuse for themselves.
  app.get("/features", async (c) => send(c, { onlineExams: await isModuleOn(db, "online_exams"), commissions: await isModuleOn(db, "commissions") }));
  app.get("/dashboard", async (c) => send(c, await teaching.dashboard(me(c))));
  app.get("/courses", async (c) => send(c, await teaching.courses(me(c))));
  app.get("/courses/:id/students", async (c) =>
    send(c, await teaching.roster({ lecturerId: me(c), userId: c.get("principal").userId, courseId: z.string().uuid().parse(c.req.param("id")) })),
  );
  app.get("/timetable", async (c) => {
    const q = z.object({ day: z.string().max(10).optional() }).parse(c.req.query());
    return send(c, await teaching.timetable(me(c), q));
  });
  app.get("/profile", async (c) => send(c, await teaching.profile(me(c))));

  // Notices: reading, and posting to their own classes.
  const notices = createTeachingNoticeService(db);
  const author = (c: Context<Env>) => ({ lecturerId: me(c), userId: c.get("principal").userId });
  const wording = { title: z.string().trim().min(1).max(200), body: z.string().trim().min(1).max(10000) };
  app.get("/notices", async (c) => send(c, await notices.list(author(c))));
  app.post("/notices", async (c) => {
    const b = await jsonBody(c, z.object({ courseId: uuid, ...wording, expiresAt: z.string().datetime({ offset: true }).optional() }).strict(), LARGE_JSON_BODY_LIMIT);
    return c.json(await notices.post(author(c), { ...b, expiresAt: b.expiresAt ? new Date(b.expiresAt) : null }), 201);
  });
  app.patch("/notices/:id", async (c) => {
    const id = uuid.parse(c.req.param("id"));
    return c.json(await notices.edit(author(c), id, await jsonBody(c, z.object(wording).strict(), LARGE_JSON_BODY_LIMIT)));
  });
  app.delete("/notices/:id", async (c) => {
    await notices.remove(author(c), uuid.parse(c.req.param("id")));
    return c.json({ ok: true });
  });

  // Classes and attendance. The service refuses anything outside the teacher's own courses.
  const register = createPortalRegisterService(db);
  const teacher = (c: Context<Env>) => ({ lecturerId: me(c), userId: c.get("principal").userId });
  const sessionId = (c: Context<Env>) => uuid.parse(c.req.param("id"));
  app.get("/classes", async (c) => {
    const q = z.object({ month: z.string().max(7).optional(), courseId: uuid.optional() }).parse(c.req.query());
    return send(c, await register.classes(teacher(c), q));
  });
  app.post("/classes", async (c) => {
    const b = await jsonBody(
      c,
      z.object({
        courseId: uuid,
        sessionDate: z.string().refine(isCalendarDay, "Use a real calendar date like 2027-03-31."),
        startsAt: time,
        endsAt: time,
        intakeId: uuid.nullish(),
        topic: z.string().max(200).optional(),
        deliveryMode: z.enum(["physical", "online", "hybrid"]).optional(),
        meetingUrl: z.string().max(500).optional(),
      }),
    );
    return c.json(await register.addClass(teacher(c), b), 201);
  });
  app.post("/classes/:id/cancel", async (c) => c.json(await register.cancelClass(teacher(c), sessionId(c))));
  app.get("/classes/:id/register", async (c) => send(c, await register.register(teacher(c), sessionId(c))));
  app.post("/classes/:id/mark", async (c) => {
    const id = sessionId(c);
    const b = await jsonBody(
      c,
      z.object({
        entries: z
          .array(z.object({ studentId: uuid, status: z.enum(["present", "late", "absent", "excused"]), attendedVia: z.enum(["physical", "online"]).optional(), note: z.string().max(300).optional() }))
          .min(1)
          .max(500),
      }),
      LARGE_JSON_BODY_LIMIT,
    );
    return c.json(await register.mark(teacher(c), id, b.entries));
  });
  app.post("/classes/:id/mark-remaining-absent", async (c) => c.json(await register.markRemainingAbsent(teacher(c), sessionId(c))));
}
