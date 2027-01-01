import { and, asc, desc, eq, inArray, isNull, or, gt, lte, sql, type SQL } from "drizzle-orm";
import { attendance, branch, classSession, course, enrollment, intake, student } from "@workspace/db/schema";
import { canonicalUuid, requireModule } from "./authorization";
import { isCalendarDay, normalizeClockTime } from "./dates";
import { loadOrganization, todayFor } from "./lookups";
import { queueNotifications, resolveGuardianRecipients, resolveRecipients } from "./notifications";
import { ServiceError } from "./errors";
import { type Db, type Tx } from "./types";

export type AttendanceStatus = "present" | "absent" | "late" | "excused";
type SessionRow = typeof classSession.$inferSelect;
type OrgRow = Awaited<ReturnType<typeof loadOrganization>>;

type Scope = "all" | string[];
export type SessionTab = "today" | "upcoming" | "past" | "cancelled";
const SESSION_TABS: SessionTab[] = ["today", "upcoming", "past", "cancelled"];
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);
/** One read-only snapshot for a response made of several queries, so its counts and rows describe the same moment. */
const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
const hasNoBranch = (scope: Scope) => scope !== "all" && scope.length === 0;
const inScope = (scope: Scope, branchId: string) => scope === "all" || scope.includes(branchId);

/** One row of the sessions list: the session, its course and branch, and how its roster stands. */
export interface SessionListRow {
  id: string;
  courseId: string;
  courseName: string;
  branchId: string;
  branchName: string;
  sessionDate: string;
  startsAt: string;
  endsAt: string;
  topic: string | null;
  deliveryMode: string;
  meetingProvider: string | null;
  status: string;
  attendanceEnabled: boolean;
  /** Students on the roster (the same rule as `getRoster`). */
  expected: number;
  present: number;
  late: number;
  absent: number;
  excused: number;
  /** Roster students with no mark yet. */
  unmarked: number;
  /** Whether the caller holds `attendance.mark` in this session's branch. */
  canMark: boolean;
}

const STATUSES: AttendanceStatus[] = ["present", "absent", "late", "excused"];
const attended = (s: AttendanceStatus) => s === "present" || s === "late";

export interface MarkEntry {
  studentId: string;
  status: AttendanceStatus;
  /** Where the student attended. Needed for present or late in a hybrid session unless the enrolment has a preferred mode. */
  attendedVia?: "physical" | "online";
  note?: string;
}

/** Share of sessions attended: present and late count, excused sessions are left out of both sides. Null when nothing counts yet. */
export function attendanceRate(counts: { present: number; late: number; absent: number; excused: number }): number | null {
  const base = counts.present + counts.late + counts.absent;
  return base === 0 ? null : Math.round(((counts.present + counts.late) / base) * 1000) / 10;
}

export function createAttendanceService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  async function loadSession(tx: Tx, sessionId: string, lock = false): Promise<SessionRow> {
    const q = tx.select().from(classSession).where(eq(classSession.id, sessionId));
    const [s] = await (lock ? q.for("update") : q);
    if (!s) throw new ServiceError("not_found", "Session not found.");
    return s;
  }

  /** Enrolments that count for a session: active, in their access window on the session date, and in the session's intake when it has one. */
  async function enrolled(tx: Tx, s: SessionRow, studentIds?: string[]) {
    return tx
      .select({ enr: enrollment, name: student.fullName, studentNo: student.studentNo })
      .from(enrollment)
      .innerJoin(student, eq(student.id, enrollment.studentId))
      .where(
        and(
          eq(enrollment.courseId, s.courseId),
          eq(enrollment.status, "active"),
          lte(enrollment.accessStartsOn, s.sessionDate),
          or(isNull(enrollment.accessEndsOn), gt(enrollment.accessEndsOn, s.sessionDate)),
          s.intakeId ? eq(enrollment.intakeId, s.intakeId) : undefined,
          studentIds ? inArray(enrollment.studentId, studentIds) : undefined,
        ),
      )
      .orderBy(asc(student.fullName), asc(student.id), asc(enrollment.id));
  }

  /**
   * The roster as people: one row per student, however many intakes of the course they are enrolled in (a session with no intake takes them
   * all). Their usual way of attending stands only when those enrolments agree, and fee restriction on any of them shows.
   */
  async function roster(tx: Tx, s: SessionRow, studentIds?: string[]) {
    const byStudent = new Map<string, Awaited<ReturnType<typeof enrolled>>>();
    for (const r of await enrolled(tx, s, studentIds)) byStudent.set(r.enr.studentId, [...(byStudent.get(r.enr.studentId) ?? []), r]);
    return [...byStudent.values()].map((rows) => {
      const usual = new Set(rows.map((r) => r.enr.preferredMode).filter((m) => m === "physical" || m === "online"));
      return {
        ...rows[0]!,
        usualMode: (usual.size === 1 ? [...usual][0]! : null) as "physical" | "online" | null,
        restricted: rows.some((r) => r.enr.accessStatus === "restricted"),
      };
    });
  }

  function openForMarking(s: SessionRow, today: string) {
    if (s.status === "cancelled") throw new ServiceError("session_not_open", "The session is cancelled.");
    if (s.sessionDate > today) throw new ServiceError("session_in_future", "Attendance cannot be marked before the session day.");
  }

  function resolveVia(s: SessionRow, e: MarkEntry, preferred: string | null): "physical" | "online" | null {
    if (!attended(e.status)) return null;
    if (e.attendedVia) return e.attendedVia;
    if (s.deliveryMode === "physical" || s.deliveryMode === "online") return s.deliveryMode;
    if (preferred === "physical" || preferred === "online") return preferred;
    throw new ServiceError("invalid_input", "Say whether the student attended physically or online (hybrid session).");
  }

  async function notifyAbsence(tx: Tx, org: OrgRow, s: SessionRow, courseName: string, studentId: string) {
    const { userIds, studentName } = await resolveGuardianRecipients(tx, org, studentId);
    return queueNotifications(tx, org, {
      event: "attendance_marked",
      userIds,
      items: [{ eventKey: `att:${s.id}:${studentId}:absent`, payload: { studentName, courseName, sessionDate: s.sessionDate, sessionId: s.id } }],
      at: now(),
    });
  }

  async function tellCancelled(tx: Tx, s: SessionRow) {
    const org = await loadOrganization(tx);
    const [c] = await tx.select({ name: course.name }).from(course).where(eq(course.id, s.courseId));
    for (const r of await roster(tx, s)) {
      const { userIds, studentName } = await resolveRecipients(tx, org, r.enr.studentId);
      await queueNotifications(tx, org, {
        event: "class_cancelled",
        userIds,
        // One message for each child, so a parent of two in the class is told about both.
        items: [{ eventKey: `cancel:${s.id}:${r.enr.studentId}`, payload: { studentName, courseName: c!.name, sessionDate: s.sessionDate, startsAt: s.startsAt.slice(0, 5), sessionId: s.id } }],
        at: now(),
      });
    }
  }

  async function upsertMark(tx: Tx, org: OrgRow, s: SessionRow, courseName: string, e: MarkEntry, via: "physical" | "online" | null, markedVia: "manual" | "qr", actor: string | null) {
    const [before] = await tx.select().from(attendance).where(and(eq(attendance.sessionId, s.id), eq(attendance.studentId, e.studentId)));
    await tx
      .insert(attendance)
      .values({ sessionId: s.id, studentId: e.studentId, status: e.status, attendedVia: via, markedVia, note: e.note ?? null, markedBy: actor, markedAt: now() })
      .onConflictDoUpdate({
        target: [attendance.sessionId, attendance.studentId],
        set: { status: e.status, attendedVia: via, markedVia, note: e.note ?? null, markedBy: actor, markedAt: now() },
      });
    let notified = 0;
    if (e.status === "absent" && before?.status !== "absent") notified = await notifyAbsence(tx, org, s, courseName, e.studentId);
    return { changed: before?.status !== e.status, notified };
  }

  /**
   * Writes the marks of `entries` in the caller's transaction, which has the session locked and checked open. Every student must be enrolled
   * for the session. Shared by `mark` and `markRemainingAbsent`, so neither depends on `this`.
   */
  async function applyMarks(tx: Tx, s: SessionRow, entries: MarkEntry[], actor: string | null) {
    const ids = entries.map((e) => e.studentId);
    const org = await loadOrganization(tx);
    const [c] = await tx.select().from(course).where(eq(course.id, s.courseId));
    const people = new Map((await roster(tx, s, ids)).map((r) => [r.enr.studentId, r]));
    let changed = 0;
    let notified = 0;
    for (const e of entries) {
      const person = people.get(e.studentId);
      if (!person) throw new ServiceError("student_not_enrolled", "A student is not enrolled for this session.");
      const r = await upsertMark(tx, org, s, c!.name, e, resolveVia(s, e, person.usualMode), "manual", actor);
      if (r.changed) changed++;
      notified += r.notified;
    }
    if (s.status !== "held") await tx.update(classSession).set({ status: "held" }).where(eq(classSession.id, s.id));
    return { marked: entries.length, changed, notifications: notified };
  }

  return {
    /** Creates a session. The course must have attendance on, the intake (if any) must belong to the course, and the end must be after the start. */
    async createSession(input: {
      courseId: string;
      sessionDate: string;
      startsAt: string;
      endsAt: string;
      intakeId?: string | null;
      topic?: string;
      deliveryMode?: "physical" | "online" | "hybrid";
      meeting?: { provider: "zoom" | "teams" | "other"; url?: string; ref?: string };
    }) {
      // Both times in one precision before comparing: 09:00 and 09:00:00 are the same instant, and 09:60 is no time at all.
      const startsAt = normalizeClockTime(input.startsAt);
      const endsAt = normalizeClockTime(input.endsAt);
      if (!startsAt || !endsAt || endsAt <= startsAt) {
        throw new ServiceError("session_invalid", "The session must end after it starts, with real times (HH:MM).");
      }
      input = { ...input, startsAt, endsAt };
      return db.transaction(async (tx) => {
        // Locking the course row serializes concurrent calls for it, so the duplicate check below sees a session the other call just created.
        const [c] = await tx.select().from(course).where(eq(course.id, input.courseId)).for("update");
        if (!c) throw new ServiceError("not_found", "Course not found.");
        if (!c.attendanceEnabled) throw new ServiceError("attendance_disabled", "Attendance is switched off for this course.");
        const mode = input.deliveryMode ?? (c.deliveryMode as "physical" | "online" | "hybrid");
        if (input.meeting && mode === "physical") throw new ServiceError("session_invalid", "A physical session has no meeting link.");
        const [dupe] = await tx
          .select({ id: classSession.id })
          .from(classSession)
          .where(and(eq(classSession.courseId, c.id), eq(classSession.sessionDate, input.sessionDate), eq(classSession.startsAt, input.startsAt), sql`${classSession.status} <> 'cancelled'`));
        if (dupe) throw new ServiceError("session_invalid", "A session already exists for this class at that date and time.");
        try {
          const [row] = await tx
            .insert(classSession)
            .values({
              courseId: c.id,
              intakeId: input.intakeId ?? null,
              sessionDate: input.sessionDate,
              startsAt: input.startsAt,
              endsAt: input.endsAt,
              topic: input.topic ?? null,
              deliveryMode: mode,
              meetingProvider: input.meeting?.provider ?? null,
              meetingUrl: input.meeting?.url ?? null,
              meetingRef: input.meeting?.ref ?? null,
            })
            .returning();
          return row!;
        } catch (err) {
          if (String((err as Error)?.message ?? err).includes("class_session_intake_course_fk") || String(((err as { cause?: Error }).cause)?.message ?? "").includes("class_session_intake_course_fk")) {
            throw new ServiceError("session_invalid", "The intake does not belong to this course.");
          }
          throw err;
        }
      });
    },

    /**
     * Cancels a session. A session that already has attendance marked cannot be cancelled. Cancelling a class of today or later tells the
     * students on its register and their parents (`class_cancelled`); tidying away an old one tells nobody.
     */
    async cancelSession(input: { sessionId: string }) {
      return db.transaction(async (tx) => {
        const s = await loadSession(tx, input.sessionId, true);
        if (s.status === "cancelled") return s;
        const [m] = await tx.select({ id: attendance.id }).from(attendance).where(eq(attendance.sessionId, s.id)).limit(1);
        if (m) throw new ServiceError("session_has_attendance", "Attendance is already marked for this session.");
        const [row] = await tx.update(classSession).set({ status: "cancelled" }).where(eq(classSession.id, s.id)).returning();
        if (s.sessionDate >= (await todayFor(tx, now()))) await tellCancelled(tx, s);
        return row!;
      });
    },

    /** Everyone who should be in the session with their mark, if any. Unmarked students have `status: null`. */
    async getRoster(input: { sessionId: string }) {
      return db.transaction(async (tx) => {
        const s = await loadSession(tx, input.sessionId);
        const list = await roster(tx, s);
        const marks = await tx.select().from(attendance).where(eq(attendance.sessionId, s.id));
        const byStudent = new Map(marks.map((m) => [m.studentId, m]));
        return {
          session: s,
          students: list.map((r) => {
            const m = byStudent.get(r.enr.studentId);
            return {
              studentId: r.enr.studentId,
              studentNo: r.studentNo,
              name: r.name,
              enrollmentId: r.enr.id,
              restricted: r.restricted,
              usualMode: r.usualMode,
              status: (m?.status ?? null) as AttendanceStatus | null,
              attendedVia: m?.attendedVia ?? null,
              note: m?.note ?? null,
            };
          }),
        };
      });
    },

    /**
     * Marks (or corrects) attendance for several students in one transaction. Every student must be enrolled for the session
     * (active, inside the access window on the session day, in the session's intake). The session cannot be cancelled or in the future.
     * A later call overwrites the earlier mark. Marking sets the session to held. A newly absent student's parents get an
     * `attendance_marked` notification (once per session and student, however often the mark is changed).
     */
    async mark(input: { sessionId: string; entries: MarkEntry[]; actor: string | null }) {
      if (input.entries.length === 0) throw new ServiceError("invalid_input", "Nothing to mark.");
      // One spelling per student before the duplicate check and the roster lookup (the database returns ids in lower case).
      input = { ...input, entries: input.entries.map((e) => ({ ...e, studentId: canonicalUuid(e.studentId) })) };
      const ids = input.entries.map((e) => e.studentId);
      if (new Set(ids).size !== ids.length) throw new ServiceError("invalid_input", "A student appears twice.");
      for (const e of input.entries) if (!STATUSES.includes(e.status)) throw new ServiceError("invalid_input", `Unknown status: ${e.status}`);
      return db.transaction(async (tx) => {
        const s = await loadSession(tx, input.sessionId, true);
        openForMarking(s, await todayFor(tx, now()));
        return applyMarks(tx, s, input.entries, input.actor);
      });
    },

    /**
     * Marks the rest of the roster absent after the register was taken: every enrolled student without a mark becomes absent
     * (parents notified). Students already marked are untouched.
     */
    async markRemainingAbsent(input: { sessionId: string; actor: string | null }) {
      // One transaction under the session lock: reading who is unmarked and writing the absences cannot be separated by a QR scan or a manual mark.
      return db.transaction(async (tx) => {
        const s = await loadSession(tx, input.sessionId, true);
        openForMarking(s, await todayFor(tx, now()));
        const list = await roster(tx, s);
        const marked = new Set((await tx.select({ studentId: attendance.studentId }).from(attendance).where(eq(attendance.sessionId, s.id))).map((m) => m.studentId));
        const rest = list.filter((r) => !marked.has(r.enr.studentId)).map((r) => ({ studentId: r.enr.studentId, status: "absent" as const }));
        if (rest.length === 0) return { marked: 0, changed: 0, notifications: 0 };
        return applyMarks(tx, s, rest, input.actor);
      });
    },

    /**
     * QR scan (needs the `qr_attendance` module): marks the card's student present, or late with `late: true`. Scanning twice changes nothing;
     * a student marked absent or excused earlier is corrected to present. Returns the student so the marker sees whose card it was.
     */
    async markByQr(input: { sessionId: string; qrToken: string; late?: boolean; actor: string | null }) {
      return db.transaction(async (tx) => {
        const org = await loadOrganization(tx);
        if (((org.enabledModules ?? {}) as Record<string, boolean | undefined>).qr_attendance !== true) {
          throw new ServiceError("module_disabled", "QR attendance is not enabled.");
        }
        const s = await loadSession(tx, input.sessionId, true);
        openForMarking(s, await todayFor(tx, now()));
        const [stu] = await tx.select().from(student).where(eq(student.qrToken, input.qrToken));
        if (!stu || stu.status !== "active") throw new ServiceError("qr_unknown", "This card is not recognised.");
        const [enr] = (await enrolled(tx, s, [stu.id])).map((r) => r.enr);
        if (!enr) throw new ServiceError("student_not_enrolled", `${stu.fullName} is not enrolled for this session.`);
        const [existing] = await tx.select().from(attendance).where(and(eq(attendance.sessionId, s.id), eq(attendance.studentId, stu.id)));
        const status: AttendanceStatus = input.late ? "late" : "present";
        let already = false;
        if (existing && attended(existing.status as AttendanceStatus)) {
          already = true;
        } else {
          const [c] = await tx.select().from(course).where(eq(course.id, s.courseId));
          const via = s.deliveryMode === "online" ? "online" : "physical";
          await upsertMark(tx, org, s, c!.name, { studentId: stu.id, status }, via, "qr", input.actor);
          if (s.status !== "held") await tx.update(classSession).set({ status: "held" }).where(eq(classSession.id, s.id));
        }
        return { studentId: stu.id, studentNo: stu.studentNo, name: stu.fullName, status: already ? (existing!.status as AttendanceStatus) : status, alreadyMarked: already };
      });
    },

    /** Issues a new QR token for a student, for example after a lost card. The old card stops working at once. */
    async rotateQrToken(input: { studentId: string }) {
      // K: issuing a token needs the module as well as scanning one; with it off the current card stays valid.
      await requireModule(db, "qr_attendance");
      const [row] = await db
        .update(student)
        .set({ qrToken: sql`replace(gen_random_uuid()::text, '-', '')` })
        .where(eq(student.id, input.studentId))
        .returning({ qrToken: student.qrToken });
      if (!row) throw new ServiceError("not_found", "Student not found.");
      return row.qrToken;
    },

    /** One student's counts and attendance rate, optionally for one course and a date range (from inclusive, to exclusive). Cancelled sessions are ignored. */
    /**
     * The sessions list of the admin screen: filtered, paged, with the tab counts (which ignore the tab) and how each session's roster stands.
     * `scope` is the caller's `attendance.read` branches and `markScope` their `attendance.mark` branches (I2); `canMark` is worked out from the second.
     * Today, upcoming and past leave cancelled sessions out (they have their own tab). Today and upcoming run soonest first, past and cancelled latest first.
     */
    async listSessions(input: { scope: Scope; markScope: Scope; tab: SessionTab; search?: string; branchId?: string; courseId?: string; from?: string; to?: string; limit?: number; offset?: number }) {
      if (!SESSION_TABS.includes(input.tab)) throw new ServiceError("invalid_input", "Choose today, upcoming, past or cancelled.");
      for (const d of [input.from, input.to]) if (d !== undefined && !(DAY.test(d) && isCalendarDay(d))) throw new ServiceError("invalid_input", "Dates are written YYYY-MM-DD.");
      const zero = { today: 0, upcoming: 0, past: 0, cancelled: 0 };
      if (hasNoBranch(input.scope)) return { sessions: [] as SessionListRow[], total: 0, counts: zero };
      return db.transaction(async (tx) => {
        const today = await todayFor(tx, now());
        const base: SQL[] = [];
        if (input.scope !== "all") base.push(inArray(course.branchId, input.scope));
        if (input.branchId) base.push(eq(course.branchId, input.branchId));
        if (input.courseId) base.push(eq(classSession.courseId, input.courseId));
        const term = (input.search ?? "").trim().slice(0, 100);
        if (term) {
          const like = `%${likeEscape(term)}%`;
          base.push(sql`(${course.name} ILIKE ${like} OR ${classSession.topic} ILIKE ${like})`);
        }
        if (input.from) base.push(sql`${classSession.sessionDate} >= ${input.from}::date`);
        if (input.to) base.push(sql`${classSession.sessionDate} <= ${input.to}::date`);

        const live = sql`${classSession.status} <> 'cancelled'`;
        const tabWhere: Record<SessionTab, SQL> = {
          today: sql`${live} AND ${classSession.sessionDate} = ${today}::date`,
          upcoming: sql`${live} AND ${classSession.sessionDate} > ${today}::date`,
          past: sql`${live} AND ${classSession.sessionDate} < ${today}::date`,
          cancelled: sql`${classSession.status} = 'cancelled'`,
        };
        const [c] = await tx
          .select({
            today: sql<number>`count(*) FILTER (WHERE ${tabWhere.today})::int`,
            upcoming: sql<number>`count(*) FILTER (WHERE ${tabWhere.upcoming})::int`,
            past: sql<number>`count(*) FILTER (WHERE ${tabWhere.past})::int`,
            cancelled: sql<number>`count(*) FILTER (WHERE ${tabWhere.cancelled})::int`,
          })
          .from(classSession)
          .innerJoin(course, eq(course.id, classSession.courseId))
          .where(and(...base));
        const counts = c ?? zero;
        const limit = Math.min(Math.max(input.limit ?? 20, 1), 100);
        const offset = Math.max(input.offset ?? 0, 0);
        const order = input.tab === "today" || input.tab === "upcoming" ? [asc(classSession.sessionDate), asc(classSession.startsAt), asc(classSession.id)] : [desc(classSession.sessionDate), desc(classSession.startsAt), desc(classSession.id)];
        const rows = await tx
          .select({
            id: classSession.id,
            courseId: course.id,
            courseName: course.name,
            branchId: branch.id,
            branchName: branch.name,
            sessionDate: classSession.sessionDate,
            startsAt: classSession.startsAt,
            endsAt: classSession.endsAt,
            topic: classSession.topic,
            deliveryMode: classSession.deliveryMode,
            meetingProvider: classSession.meetingProvider,
            status: classSession.status,
            attendanceEnabled: course.attendanceEnabled,
          })
          .from(classSession)
          .innerJoin(course, eq(course.id, classSession.courseId))
          .innerJoin(branch, eq(branch.id, course.branchId))
          .where(and(...base, tabWhere[input.tab]))
          .orderBy(...order)
          .limit(limit)
          .offset(offset);

        // How each roster stands: the roster rule of `enrolled`, applied to the whole page at once.
        const ids = rows.map((r) => r.id);
        const onRoster = (studentCol: typeof attendance.studentId | null) =>
          and(
            eq(enrollment.courseId, classSession.courseId),
            eq(enrollment.status, "active"),
            lte(enrollment.accessStartsOn, classSession.sessionDate),
            or(isNull(enrollment.accessEndsOn), gt(enrollment.accessEndsOn, classSession.sessionDate)),
            or(isNull(classSession.intakeId), eq(enrollment.intakeId, classSession.intakeId)),
            studentCol ? eq(enrollment.studentId, studentCol) : undefined,
          );
        const expectedRows = ids.length === 0 ? [] : await tx.select({ sessionId: classSession.id, n: sql<number>`count(DISTINCT ${enrollment.studentId})::int` }).from(classSession).innerJoin(enrollment, onRoster(null)).where(inArray(classSession.id, ids)).groupBy(classSession.id);
        const markRows =
          ids.length === 0
            ? []
            : await tx
                .select({ sessionId: attendance.sessionId, status: attendance.status, n: sql<number>`count(DISTINCT ${attendance.studentId})::int` })
                .from(attendance)
                .innerJoin(classSession, eq(classSession.id, attendance.sessionId))
                .innerJoin(enrollment, onRoster(attendance.studentId))
                .where(inArray(attendance.sessionId, ids))
                .groupBy(attendance.sessionId, attendance.status);
        const expected = new Map(expectedRows.map((r) => [r.sessionId, r.n]));
        const sessions: SessionListRow[] = rows.map((r) => {
          const n = { present: 0, late: 0, absent: 0, excused: 0 };
          for (const m of markRows) if (m.sessionId === r.id && m.status in n) n[m.status as keyof typeof n] = m.n;
          const exp = expected.get(r.id) ?? 0;
          // Marks are counted for roster students only, so `exp` is never below the marked total.
          return { ...r, expected: exp, ...n, unmarked: exp - (n.present + n.late + n.absent + n.excused), canMark: inScope(input.markScope, r.branchId) };
        });
        return { sessions, total: counts[input.tab], counts };
      }, SNAPSHOT);
    },

    /**
     * What the screen's pickers offer. Branches and courses are the caller's `attendance.read` ones (a course appears if attendance is on for it or it has sessions,
     * so history of a course switched off since stays reachable). `creatable` says whether a session can be made now: the caller marks in the branch, attendance is on,
     * and the course is a draft or active one (the server stays the authority). Intakes are listed for the create dialog.
     */
    async sessionOptions(input: { scope: Scope; markScope: Scope }) {
      if (hasNoBranch(input.scope)) return { branches: [], courses: [], canCreate: false };
      const inBranch = input.scope === "all" ? undefined : inArray(course.branchId, input.scope);
      const branches = await db.select({ id: branch.id, name: branch.name }).from(branch).where(inBranch ? inArray(branch.id, input.scope as string[]) : undefined).orderBy(asc(branch.name), asc(branch.id));
      const courseRows = await db
        .select({
          id: course.id,
          name: course.name,
          branchId: course.branchId,
          branchName: branch.name,
          kind: course.kind,
          status: course.status,
          deliveryMode: course.deliveryMode,
          attendanceEnabled: course.attendanceEnabled,
          hasSessions: sql<boolean>`EXISTS (SELECT 1 FROM class_session cs WHERE cs.course_id = ${course.id})`,
        })
        .from(course)
        .innerJoin(branch, eq(branch.id, course.branchId))
        .where(and(inBranch, or(eq(course.attendanceEnabled, true), sql`EXISTS (SELECT 1 FROM class_session cs WHERE cs.course_id = ${course.id})`)))
        .orderBy(asc(course.name), asc(course.id));
      const ids = courseRows.map((c) => c.id);
      const intakes = ids.length === 0 ? [] : await db.select({ id: intake.id, courseId: intake.courseId, name: intake.name, status: intake.status }).from(intake).where(inArray(intake.courseId, ids)).orderBy(asc(intake.startsOn), asc(intake.id));
      const courses = courseRows.map((c) => ({
        id: c.id,
        name: c.name,
        branchId: c.branchId,
        branchName: c.branchName,
        kind: c.kind,
        status: c.status,
        deliveryMode: c.deliveryMode,
        attendanceEnabled: c.attendanceEnabled,
        creatable: inScope(input.markScope, c.branchId) && c.attendanceEnabled && (c.status === "draft" || c.status === "active"),
        intakes: intakes.filter((i) => i.courseId === c.id).map((i) => ({ id: i.id, name: i.name, status: i.status })),
      }));
      return { branches, courses, canCreate: courses.some((c) => c.creatable) };
    },

    async studentSummary(input: { studentId: string; courseId?: string; from?: string; to?: string; scope?: "all" | string[] }) {
      for (const d of [input.from, input.to]) if (d !== undefined && !isCalendarDay(d)) throw new ServiceError("invalid_input", "Dates must be real calendar days like 2027-03-31.");
      // Staff pass their attendance.read scope: only sessions of courses in those branches count, and a course outside them is refused.
      // The student and parent portals pass none (the person sees their own whole record).
      const scope = input.scope;
      if (scope !== undefined && scope !== "all") {
        if (input.courseId) {
          const [c] = await db.select({ branchId: course.branchId }).from(course).where(eq(course.id, input.courseId));
          if (!c) throw new ServiceError("not_found", "Course not found.");
          if (!scope.includes(c.branchId)) throw new ServiceError("forbidden", "You do not have the attendance.read permission in that course's branch.");
        }
      }
      const rows = await db
        .select({ status: attendance.status })
        .from(attendance)
        .innerJoin(classSession, eq(classSession.id, attendance.sessionId))
        .innerJoin(course, eq(course.id, classSession.courseId))
        .where(
          and(
            eq(attendance.studentId, input.studentId),
            scope !== undefined && scope !== "all" ? (scope.length ? inArray(course.branchId, scope) : sql`false`) : undefined,
            sql`${classSession.status} <> 'cancelled'`,
            input.courseId ? eq(classSession.courseId, input.courseId) : undefined,
            input.from ? sql`${classSession.sessionDate} >= ${input.from}` : undefined,
            input.to ? sql`${classSession.sessionDate} < ${input.to}` : undefined,
          ),
        );
      const counts = { present: 0, late: 0, absent: 0, excused: 0 };
      for (const r of rows) counts[r.status as AttendanceStatus]++;
      return { ...counts, sessions: rows.length, rate: attendanceRate(counts) };
    },
  };
}
export type AttendanceService = ReturnType<typeof createAttendanceService>;
