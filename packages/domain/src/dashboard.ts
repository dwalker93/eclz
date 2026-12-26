import { branch, classSession, course, courseLecturer, invoice, lecturer, payment, student, studentBranch } from "@workspace/db/schema";
import { and, asc, eq, exists, inArray, lt, or, sql, gt, type SQL } from "drizzle-orm";
import { branchScope, canonicalUuid, resolveIdentity } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization } from "./lookups";
import type { PaymentService } from "./payments";
import type { Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

export const DASHBOARD_PERIODS = ["7d", "30d", "90d", "month"] as const;
export type DashboardPeriod = (typeof DASHBOARD_PERIODS)[number];
export const DASHBOARD_LIMITS = { recent: 6, sessions: 5, months: 5 } as const;

type Scope = "all" | string[];

const none = (scope: Scope) => scope !== "all" && scope.length === 0;
/** A scope cut down to the chosen branch: empty when the person does not have it there. */
const within = (scope: Scope, branchId: string | undefined): Scope => (!branchId ? scope : scope === "all" || scope.includes(canonicalUuid(branchId)) ? [canonicalUuid(branchId)] : []);

const addDays = (day: string, days: number) => {
  const at = new Date(`${day}T00:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
};
/** The first day of the month `back` months before the month of `day`. */
const monthStart = (day: string, back = 0) => {
  const at = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  at.setUTCMonth(at.getUTCMonth() - back);
  return at.toISOString().slice(0, 10);
};
const periodStart = (period: DashboardPeriod, today: string) => (period === "month" ? monthStart(today) : addDays(today, period === "7d" ? -6 : period === "30d" ? -29 : -89));

const money = (value: SQL) => sql<string>`round(coalesce(${value}, 0), 2)::text`;

/**
 * The admin Dashboard. Each panel follows the access rule of its own screen, and is null when the caller does not have it, never zero:
 * students `students.read`, courses and classes the staff branches of the Courses and Timetable screens, payments `payments.verify`, overdue
 * invoices `invoices.read`. "Today" is the organization's day.
 */
export function createDashboardService(db: Db, opts: { payments: PaymentService; now?: () => Date }) {
  const now = () => (opts.now ?? (() => new Date()))();

  /** The Courses and Timetable rule: the branches of the caller's staff assignments, a lecturer role not counting. */
  async function staffScope(actor: string): Promise<Scope> {
    const identity = await resolveIdentity(db, actor);
    if (!identity?.active || !identity.portals.admin) throw new ServiceError("forbidden", "Only staff can see the dashboard.");
    const rows = identity.staffAssignments.filter((a) => a.role !== "lecturer");
    if (rows.some((a) => a.branchId === null)) return "all";
    return [...new Set(rows.flatMap((a) => (a.branchId ? [a.branchId] : [])))];
  }

  const inBranches = (column: typeof payment.branchId | typeof invoice.branchId | typeof course.branchId, scope: Scope) =>
    scope === "all" ? undefined : inArray(column, scope);

  async function scopes(actor: string) {
    const staff = await staffScope(actor);
    const [students, payments, invoices] = await Promise.all([
      branchScope(db, actor, "students.read"),
      branchScope(db, actor, "payments.verify"),
      branchScope(db, actor, "invoices.read"),
    ]);
    return { staff, students, payments, invoices };
  }

  return {
    /** The count beside Payments in the menu; null for someone who cannot verify. */
    async menu(actor: string): Promise<{ pendingPayments: number | null }> {
      const { payments: scope } = await scopes(actor);
      if (none(scope)) return { pendingPayments: null };
      const [row] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(payment)
        .where(and(eq(payment.status, "pending_verification"), inBranches(payment.branchId, scope)));
      return { pendingPayments: row!.n };
    },

    async overview(input: { actor: string; period: DashboardPeriod; branchId?: string }) {
      const mine = await scopes(input.actor);
      const all = Object.values(mine);
      const branches = await db
        .select({ id: branch.id, name: branch.name })
        .from(branch)
        .where(all.includes("all") ? undefined : inArray(branch.id, [...new Set(all.flatMap((s) => s as string[]))]))
        .orderBy(asc(branch.name), asc(branch.id));
      const staff = within(mine.staff, input.branchId);
      const studentScope = within(mine.students, input.branchId);
      const paymentScope = within(mine.payments, input.branchId);
      const invoiceScope = within(mine.invoices, input.branchId);

      const figures = await db.transaction(async (tx) => {
        const { timezone } = await loadOrganization(tx);
        const at = now();
        const today = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at);
        const time = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(at);
        const from = periodStart(input.period, today);

        let students: { active: number; total: number } | null = null;
        if (!none(studentScope)) {
          const [row] = await tx
            .select({ total: sql<number>`count(*)::int`, active: sql<number>`(count(*) filter (where ${student.status} = 'active'))::int` })
            .from(student)
            .where(
              studentScope === "all"
                ? undefined
                : exists(tx.select({ one: sql`1` }).from(studentBranch).where(and(eq(studentBranch.studentId, student.id), inArray(studentBranch.branchId, studentScope)))),
            );
          students = row!;
        }

        let courses: { active: number; classes: number; programs: number } | null = null;
        let sessions: { total: number; rows: { id: string; courseName: string; branchName: string; lecturers: string | null; sessionDate: string; startsAt: string; endsAt: string }[] } | null = null;
        if (!none(staff)) {
          const [row] = await tx
            .select({
              active: sql<number>`count(*)::int`,
              classes: sql<number>`(count(*) filter (where ${course.kind} = 'class'))::int`,
              programs: sql<number>`(count(*) filter (where ${course.kind} = 'program'))::int`,
            })
            .from(course)
            .where(and(eq(course.status, "active"), inBranches(course.branchId, staff)));
          courses = row!;

          // Still to come: a later day, or today and not yet over.
          const ahead = and(
            eq(classSession.status, "scheduled"),
            or(gt(classSession.sessionDate, today), and(eq(classSession.sessionDate, today), gt(classSession.endsAt, time))),
            inBranches(course.branchId, staff),
          );
          const [count] = await tx.select({ n: sql<number>`count(*)::int` }).from(classSession).innerJoin(course, eq(course.id, classSession.courseId)).where(ahead);
          const rows = await tx
            .select({
              id: classSession.id,
              courseName: course.name,
              branchName: branch.name,
              lecturers: sql<string | null>`(select string_agg(${lecturer.fullName}, ', ' order by ${lecturer.fullName}) from ${courseLecturer} join ${lecturer} on ${lecturer.id} = ${courseLecturer.lecturerId} where ${courseLecturer.courseId} = ${classSession.courseId})`,
              sessionDate: classSession.sessionDate,
              startsAt: classSession.startsAt,
              endsAt: classSession.endsAt,
            })
            .from(classSession)
            .innerJoin(course, eq(course.id, classSession.courseId))
            .innerJoin(branch, eq(branch.id, course.branchId))
            .where(ahead)
            .orderBy(asc(classSession.sessionDate), asc(classSession.startsAt), asc(classSession.id))
            .limit(DASHBOARD_LIMITS.sessions);
          sessions = { total: count!.n, rows };
        }

        let pending: { count: number; amount: string } | null = null;
        let collected: string | null = null;
        let trend: { month: string; collected: string }[] | null = null;
        if (!none(paymentScope)) {
          const [row] = await tx
            .select({ count: sql<number>`count(*)::int`, amount: money(sql`sum(${payment.amount})`) })
            .from(payment)
            .where(and(eq(payment.status, "pending_verification"), inBranches(payment.branchId, paymentScope)));
          pending = row!;

          // The day the money was paid; a payment without one is counted on the day it was submitted.
          const paidDay = sql`coalesce(${payment.paidOn}, (${payment.submittedAt} AT TIME ZONE ${timezone})::date)`;
          const verified = and(eq(payment.status, "verified"), inBranches(payment.branchId, paymentScope));
          const [sum] = await tx
            .select({ total: money(sql`sum(${payment.amount})`) })
            .from(payment)
            .where(and(verified, sql`${paidDay} >= ${from}::date`, sql`${paidDay} <= ${today}::date`));
          collected = sum!.total;

          const months = Array.from({ length: DASHBOARD_LIMITS.months }, (_, i) => monthStart(today, DASHBOARD_LIMITS.months - 1 - i).slice(0, 7));
          const monthOf = sql<string>`to_char(${paidDay}, 'YYYY-MM')`;
          const rows = await tx
            .select({ month: monthOf, total: money(sql`sum(${payment.amount})`) })
            .from(payment)
            .where(and(verified, sql`${paidDay} >= ${`${months[0]}-01`}::date`, sql`${paidDay} <= ${today}::date`))
            .groupBy(sql`1`);
          trend = months.map((month) => ({ month, collected: rows.find((r) => r.month === month)?.total ?? "0.00" }));
        }

        let overdue: { count: number; amount: string } | null = null;
        if (!none(invoiceScope)) {
          // As the overdue report counts it: past due and still owing, whatever the stored label says.
          const [row] = await tx
            .select({ count: sql<number>`count(*)::int`, amount: money(sql`sum(${invoice.total} - ${invoice.amountPaid})`) })
            .from(invoice)
            .where(and(inArray(invoice.status, ["pending", "partial", "overdue"]), lt(invoice.dueDate, today), lt(invoice.amountPaid, invoice.total), inBranches(invoice.branchId, invoiceScope)));
          overdue = row!;
        }

        // Read in the same snapshot as the totals above, so the rows and counts cannot disagree with them.
        let recent = null;
        if (!none(paymentScope)) {
          const listed = await opts.payments.list({ scope: paymentScope, from, limit: DASHBOARD_LIMITS.recent }, tx);
          recent = { rows: listed.payments, submitted: listed.total, pending: listed.counts.pending_verification, collected: collected! };
        }

        return { timeZone: timezone, today, from, students, courses, sessions, pending, trend, overdue, recent };
      }, SNAPSHOT);

      return { ...figures, branches };
    },
  };
}

export type DashboardService = ReturnType<typeof createDashboardService>;
