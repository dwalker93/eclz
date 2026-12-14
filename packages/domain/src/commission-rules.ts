import { and, asc, desc, eq, inArray, isNull, gt, lte, ne, notExists, or, sql, type SQL } from "drizzle-orm";
import { COMMISSION_CALC_TYPES, commissionEntry, commissionRule, course, courseLecturer, feeRate, feeStructure, gradeLevel, lecturer, subject } from "@workspace/db/schema";
import { fromCents, toCents } from "@workspace/db/money";
import { writeAudit } from "./audit";
import { isCalendarDay } from "./dates";
import { gateModule, requirePermission } from "./authorization";
import { ServiceError } from "./errors";
import { loadOrganization, todayFor } from "./lookups";
import { type Db, type Tx } from "./types";

/** The largest amount the numeric(12,2) rate column holds, in cents. */
const MAX_RATE_CENTS = 999_999_999_999;
const DATE_MESSAGE = "Dates look like 2027-01-31 and must be real calendar days.";
const MONEY = /^\d+(\.\d{1,2})?$/;

export const COMMISSION_RULE_STATUSES = ["active", "scheduled", "ended"] as const;
export type CommissionRuleStatus = (typeof COMMISSION_RULE_STATUSES)[number];
/** The four scopes a rule can have (H4), most specific first. */
export const COMMISSION_RULE_SCOPES = ["course", "subject_grade", "subject", "default"] as const;
export type CommissionRuleScopeKind = (typeof COMMISSION_RULE_SCOPES)[number];

/**
 * Where a rule stands on a day (the organization's): `scheduled` before it starts, `ended` once its exclusive end day has come, else `active`.
 * The directory's filter and the cards use the same rule in SQL (`statusSql`), so a row, a filter and a card never disagree.
 */
export function commissionRuleStatus(r: { effectiveFrom: string; effectiveTo: string | null }, today: string): CommissionRuleStatus {
  if (r.effectiveFrom > today) return "scheduled";
  if (r.effectiveTo !== null && r.effectiveTo <= today) return "ended";
  return "active";
}

const statusSql = (today: string): SQL<CommissionRuleStatus> =>
  sql<CommissionRuleStatus>`CASE WHEN ${commissionRule.effectiveFrom} > ${today}::date THEN 'scheduled' WHEN ${commissionRule.effectiveTo} IS NOT NULL AND ${commissionRule.effectiveTo} <= ${today}::date THEN 'ended' ELSE 'active' END`;

const likeEscape = (v: string) => v.replace(/[\\%_]/g, (c) => `\\${c}`);

const scopeSql = (kind: CommissionRuleScopeKind): SQL =>
  kind === "course"
    ? sql`${commissionRule.courseId} IS NOT NULL`
    : kind === "subject_grade"
      ? sql`${commissionRule.courseId} IS NULL AND ${commissionRule.subjectId} IS NOT NULL AND ${commissionRule.gradeLevelId} IS NOT NULL`
      : kind === "subject"
        ? sql`${commissionRule.courseId} IS NULL AND ${commissionRule.subjectId} IS NOT NULL AND ${commissionRule.gradeLevelId} IS NULL`
        : sql`${commissionRule.courseId} IS NULL AND ${commissionRule.subjectId} IS NULL`;

export type CommissionRuleScope = { courseId: string } | { subjectId: string; gradeLevelId?: string } | Record<string, never>;

function dbError(err: unknown): { code?: string; constraint?: string } {
  const e = err as { code?: string; constraint?: string; cause?: { code?: string; constraint?: string } };
  return { code: e.code ?? e.cause?.code, constraint: e.constraint ?? e.cause?.constraint };
}

function isExclusionViolation(err: unknown): boolean {
  const e = err as { code?: string; cause?: { code?: string } };
  return (e.code ?? e.cause?.code) === "23P01";
}

/**
 * What the institute keeps from each lecturer (H1, H4). Rules are institute-wide, so every change needs `commissions.manage` as an all-branches
 * role. A rule has one of four scopes (course; subject and grade; subject; the lecturer's default), and rules of the same scope never overlap in
 * dates. A rate is never edited: end the old rule and add a new one, so past earnings keep the rule they were calculated with (H6).
 * Changing rules needs the commissions module to be on (K); reading them does not, so rules that exist stay visible while it is off.
 */
function buildCommissionRuleService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  /** H12: a fixed amount above the lowest current fee of the courses it covers is allowed, with a warning. */
  async function fixedRateWarning(q: Tx | Db, lecturerId: string, scope: { courseId?: string; subjectId?: string; gradeLevelId?: string }, rate: number, today: string) {
    const courseIds = scope.courseId
      ? [scope.courseId]
      : (
          await q
            .select({ id: course.id })
            .from(courseLecturer)
            .innerJoin(course, eq(course.id, courseLecturer.courseId))
            .where(and(eq(courseLecturer.lecturerId, lecturerId), scope.subjectId ? eq(course.subjectId, scope.subjectId) : undefined))
        ).map((c) => c.id);
    if (courseIds.length === 0) return [];
    const [low] = await q
      .select({ amount: sql<string>`min(${feeRate.amount})` })
      .from(feeRate)
      .innerJoin(feeStructure, eq(feeStructure.id, feeRate.feeStructureId))
            .where(
        and(
          inArray(feeStructure.courseId, courseIds),
          eq(feeStructure.isActive, true),
          // A grade rule only meets that grade's rates and the rates that apply to every grade.
          scope.gradeLevelId ? or(eq(feeRate.gradeLevelId, scope.gradeLevelId), isNull(feeRate.gradeLevelId)) : undefined,
          lte(feeRate.effectiveFrom, today), or(isNull(feeRate.effectiveTo), gt(feeRate.effectiveTo, today)),
        ),
      );
    if (low?.amount && rate > toCents(low.amount)) return [`The fixed amount is more than the lowest current fee (${low.amount}) of the course(s) it covers; the commission on each charge is capped at that charge's commission base (the fee itself on the list basis, the amount collected on the paid basis).`];
    return [];
  }

  return {
    async create(input: { actor: string; lecturerId: string; scope?: CommissionRuleScope; calcType: (typeof COMMISSION_CALC_TYPES)[number]; rate: string; effectiveFrom: string; effectiveTo?: string | null }) {
      await requirePermission(db, input.actor, "commissions.manage", { branchId: null });
      if (!(COMMISSION_CALC_TYPES as readonly string[]).includes(input.calcType)) throw new ServiceError("invalid_input", "Unknown calculation type.");
      if (!MONEY.test(input.rate)) throw new ServiceError("invalid_input", "The rate must be a number with at most two decimals.");
      const rateCents = toCents(input.rate);
      if (!Number.isSafeInteger(rateCents) || rateCents > MAX_RATE_CENTS) throw new ServiceError("invalid_input", "That rate is too large to store.");
      if (input.calcType === "percent" && rateCents > 10_000) throw new ServiceError("invalid_input", "A percent rate is between 0 and 100.");
      if (!isCalendarDay(input.effectiveFrom) || (input.effectiveTo != null && !isCalendarDay(input.effectiveTo))) throw new ServiceError("invalid_input", DATE_MESSAGE);
      if (input.effectiveTo != null && input.effectiveTo <= input.effectiveFrom) throw new ServiceError("invalid_input", "The end date must be after the start date (it is the first day the rule no longer applies).");
      const scope = (input.scope ?? {}) as { courseId?: string; subjectId?: string; gradeLevelId?: string };
      if (scope.courseId && (scope.subjectId || scope.gradeLevelId)) throw new ServiceError("invalid_input", "A course rule cannot also name a subject or grade.");
      if (scope.gradeLevelId && !scope.subjectId) throw new ServiceError("invalid_input", "A grade needs a subject.");

      try {
        return await db.transaction(async (tx) => {
          const [l] = await tx.select({ id: lecturer.id }).from(lecturer).where(eq(lecturer.id, input.lecturerId));
          if (!l) throw new ServiceError("invalid_input", "Lecturer not found.");
          if (scope.courseId && !(await tx.select({ id: course.id }).from(course).where(eq(course.id, scope.courseId)))[0]) throw new ServiceError("invalid_input", "Course not found.");
          if (scope.subjectId && !(await tx.select({ id: subject.id }).from(subject).where(eq(subject.id, scope.subjectId)))[0]) throw new ServiceError("invalid_input", "Subject not found.");
          if (scope.gradeLevelId && !(await tx.select({ id: gradeLevel.id }).from(gradeLevel).where(eq(gradeLevel.id, scope.gradeLevelId)))[0]) throw new ServiceError("invalid_input", "Grade not found.");
          const clash = await tx
            .select({ id: commissionRule.id })
            .from(commissionRule)
            .where(
              and(
                eq(commissionRule.lecturerId, input.lecturerId),
                scope.courseId ? eq(commissionRule.courseId, scope.courseId) : isNull(commissionRule.courseId),
                scope.subjectId ? eq(commissionRule.subjectId, scope.subjectId) : isNull(commissionRule.subjectId),
                scope.gradeLevelId ? eq(commissionRule.gradeLevelId, scope.gradeLevelId) : isNull(commissionRule.gradeLevelId),
                input.effectiveTo ? sql`${commissionRule.effectiveFrom} < ${input.effectiveTo}` : undefined,
                or(isNull(commissionRule.effectiveTo), gt(commissionRule.effectiveTo, input.effectiveFrom)),
              ),
            )
            .limit(1);
          if (clash.length) throw new ServiceError("rule_overlap", "A rule with the same scope already covers some of these dates. End it first.");
          const [rule] = await tx
            .insert(commissionRule)
            .values({ lecturerId: input.lecturerId, courseId: scope.courseId ?? null, subjectId: scope.subjectId ?? null, gradeLevelId: scope.gradeLevelId ?? null, calcType: input.calcType, commissionRate: fromCents(rateCents), effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null })
            .returning();
          const warnings = input.calcType === "fixed_per_student_month" ? await fixedRateWarning(tx, input.lecturerId, scope, rateCents, await todayFor(tx, now())) : [];
          await writeAudit(tx, { actor: input.actor, action: "commission_rule.create", entityType: "commission_rule", entityId: rule!.id, after: { lecturerId: input.lecturerId, scope, calcType: input.calcType, rate: rule!.commissionRate, effectiveFrom: input.effectiveFrom, effectiveTo: input.effectiveTo ?? null } });
          return { rule: rule!, warnings };
        });
      } catch (err) {
        if (isExclusionViolation(err)) throw new ServiceError("rule_overlap", "A rule with the same scope already covers some of these dates. End it first.");
        throw err;
      }
    },

    /** Sets the first day a rule no longer applies. It can close an open rule or shorten one, never extend it. */
    async end(input: { ruleId: string; actor: string; effectiveTo: string }) {
      await requirePermission(db, input.actor, "commissions.manage", { branchId: null });
      if (!isCalendarDay(input.effectiveTo)) throw new ServiceError("invalid_input", DATE_MESSAGE);
      return db.transaction(async (tx) => {
        // Locked, so a second request validates against the end date the first one set (never extends a rule the first closed).
        const [cur] = await tx.select().from(commissionRule).where(eq(commissionRule.id, input.ruleId)).for("update");
        if (!cur) throw new ServiceError("not_found", "Commission rule not found.");
        if (input.effectiveTo <= cur.effectiveFrom) throw new ServiceError("invalid_input", "The end date must be after the rule's start date.");
        if (cur.effectiveTo && input.effectiveTo >= cur.effectiveTo) throw new ServiceError("invalid_input", "A rule can only be shortened, not extended.");
        const [row] = await tx.update(commissionRule).set({ effectiveTo: input.effectiveTo }).where(eq(commissionRule.id, cur.id)).returning();
        await writeAudit(tx, { actor: input.actor, action: "commission_rule.end", entityType: "commission_rule", entityId: cur.id, before: { effectiveTo: cur.effectiveTo }, after: { effectiveTo: input.effectiveTo } });
        return row!;
      });
    },

    /** Deletes a rule that no earning has used. A used rule is ended instead, so history keeps its rule. */
    async remove(input: { ruleId: string; actor: string }) {
      await requirePermission(db, input.actor, "commissions.manage", { branchId: null });
      try {
        await db.transaction(async (tx) => {
          const [cur] = await tx.select().from(commissionRule).where(eq(commissionRule.id, input.ruleId)).for("update");
          if (!cur) throw new ServiceError("not_found", "Commission rule not found.");
          const [used] = await tx.select({ id: commissionEntry.id }).from(commissionEntry).where(eq(commissionEntry.ruleId, cur.id)).limit(1);
          if (used) throw new ServiceError("rule_in_use", "Earnings were calculated with this rule. End it instead of deleting it.");
          const gone = await tx.delete(commissionRule).where(eq(commissionRule.id, cur.id)).returning({ id: commissionRule.id });
          if (gone.length === 0) throw new ServiceError("not_found", "Commission rule not found."); // another request deleted it first: no second audit entry
          await writeAudit(tx, { actor: input.actor, action: "commission_rule.remove", entityType: "commission_rule", entityId: cur.id, before: { lecturerId: cur.lecturerId, courseId: cur.courseId, subjectId: cur.subjectId, gradeLevelId: cur.gradeLevelId, calcType: cur.calcType, rate: cur.commissionRate, effectiveFrom: cur.effectiveFrom, effectiveTo: cur.effectiveTo } });
        });
      } catch (err) {
        // An earning committed a reference between the check and the delete; the foreign key kept the rule.
        const e = dbError(err);
        if (e.code === "23503" && e.constraint === "commission_entry_rule_lecturer_fk") throw new ServiceError("rule_in_use", "Earnings were calculated with this rule. End it instead of deleting it.");
        throw err;
      }
    },

    /**
     * Rules, newest start first: one page and how many match in all, each with the names of its lecturer, course, subject and grade and where it stands on the
     * organization's day. Filters: `lecturerId`, `activeOn` (rules that apply on that day), `search` (lecturer name, wildcards taken literally), `scope`,
     * `calcType` and `status`. Reading does not need the module to be on: rules that exist stay visible while it is off (only create, end and remove need it).
     */
    async list(input: {
      actor: string;
      lecturerId?: string;
      activeOn?: string;
      search?: string;
      scope?: CommissionRuleScopeKind;
      calcType?: (typeof COMMISSION_CALC_TYPES)[number];
      status?: CommissionRuleStatus;
      limit?: number;
      offset?: number;
    }) {
      await requirePermission(db, input.actor, "commissions.manage", { branchId: null });
      if (input.activeOn && !isCalendarDay(input.activeOn)) throw new ServiceError("invalid_input", DATE_MESSAGE);
      const today = await todayFor(db, now());
      const status = statusSql(today);
      const term = input.search?.trim();
      const where = and(
        input.lecturerId ? eq(commissionRule.lecturerId, input.lecturerId) : undefined,
        input.activeOn ? and(lte(commissionRule.effectiveFrom, input.activeOn), or(isNull(commissionRule.effectiveTo), gt(commissionRule.effectiveTo, input.activeOn))) : undefined,
        term ? sql`${lecturer.fullName} ILIKE ${`%${likeEscape(term)}%`}` : undefined,
        input.scope ? scopeSql(input.scope) : undefined,
        input.calcType ? eq(commissionRule.calcType, input.calcType) : undefined,
        input.status ? sql`${status} = ${input.status}` : undefined,
      );
      const [counted] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(commissionRule)
        .innerJoin(lecturer, eq(lecturer.id, commissionRule.lecturerId))
        .where(where);
      const rules = await db
        .select({
          id: commissionRule.id,
          lecturerId: commissionRule.lecturerId,
          lecturerName: lecturer.fullName,
          courseId: commissionRule.courseId,
          courseName: course.name,
          subjectId: commissionRule.subjectId,
          subjectName: subject.name,
          gradeLevelId: commissionRule.gradeLevelId,
          gradeLevelName: gradeLevel.name,
          calcType: commissionRule.calcType,
          commissionRate: commissionRule.commissionRate,
          effectiveFrom: commissionRule.effectiveFrom,
          effectiveTo: commissionRule.effectiveTo,
          createdAt: commissionRule.createdAt,
          status,
        })
        .from(commissionRule)
        .innerJoin(lecturer, eq(lecturer.id, commissionRule.lecturerId))
        .leftJoin(course, eq(course.id, commissionRule.courseId))
        .leftJoin(subject, eq(subject.id, commissionRule.subjectId))
        .leftJoin(gradeLevel, eq(gradeLevel.id, commissionRule.gradeLevelId))
        .where(where)
        .orderBy(desc(commissionRule.effectiveFrom), desc(commissionRule.createdAt), asc(commissionRule.id))
        .limit(Math.min(Math.max(input.limit ?? 50, 1), 200))
        .offset(Math.max(input.offset ?? 0, 0));
      return { rules, total: counted!.n };
    },

    /**
     * The directory's cards, not narrowed by any filter: rules in all, by standing on the organization's day, and by calculation type (every standing).
     * `lecturersWithoutRule` counts lecturers on a course that is not archived who have no rule active today, in any scope: they accrue nothing (H4).
     * `enabled` says whether the commissions module is on, so the screen can disable the changes while old rules stay visible.
     */
    async summary(input: { actor: string }) {
      await requirePermission(db, input.actor, "commissions.manage", { branchId: null });
      const org = await loadOrganization(db);
      const enabled = (org.enabledModules as Record<string, boolean> | null)?.commissions === true;
      const today = await todayFor(db, now());
      const status = statusSql(today);
      const [r] = await db
        .select({
          total: sql<number>`count(*)::int`,
          active: sql<number>`(count(*) FILTER (WHERE ${status} = 'active'))::int`,
          scheduled: sql<number>`(count(*) FILTER (WHERE ${status} = 'scheduled'))::int`,
          ended: sql<number>`(count(*) FILTER (WHERE ${status} = 'ended'))::int`,
          percent: sql<number>`(count(*) FILTER (WHERE ${commissionRule.calcType} = 'percent'))::int`,
          fixed: sql<number>`(count(*) FILTER (WHERE ${commissionRule.calcType} = 'fixed_per_student_month'))::int`,
        })
        .from(commissionRule);
      const [uncovered] = await db
        .select({ n: sql<number>`count(DISTINCT ${courseLecturer.lecturerId})::int` })
        .from(courseLecturer)
        .innerJoin(course, eq(course.id, courseLecturer.courseId))
        .where(
          and(
            ne(course.status, "archived"),
            notExists(
              db
                .select({ one: sql`1` })
                .from(commissionRule)
                .where(and(eq(commissionRule.lecturerId, courseLecturer.lecturerId), sql`${status} = 'active'`)),
            ),
          ),
        );
      return { ...r!, lecturersWithoutRule: uncovered!.n, enabled };
    },
  };
}

/**
 * K: writing commission rules needs the commissions module: create, end and remove answer `module_disabled` while it is off. Reading (list and the cards) does
 * not, so rules that exist stay visible with the module off, as fee exceptions do (D22).
 */
export function createCommissionRuleService(db: Db, opts: { now?: () => Date } = {}) {
  const { list, summary, ...writes } = buildCommissionRuleService(db, opts);
  return { ...gateModule(db, "commissions", writes), list, summary };
}
export type CommissionRuleService = ReturnType<typeof buildCommissionRuleService>;
