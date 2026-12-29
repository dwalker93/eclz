import { createPortalTeachingService, type Db } from "@workspace/domain";
import type { Context, Hono } from "hono";
import { z } from "zod";
import type { Env } from "./session";

/** A teacher's own courses, classes and record. The router has already required a lecturer. */
export function addTeachingRoutes(app: Hono<Env>, { db }: { db: Db }) {
  const teaching = createPortalTeachingService(db);
  const me = (c: Context<Env>) => c.get("principal").identity.lecturerId!;
  const send = (c: Context<Env>, body: object) => {
    c.header("cache-control", "no-store");
    return c.json(body);
  };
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
}
