import { and, asc, count, eq, ilike, inArray, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { branch, course, enrollment, guardian, lecturer, staffRoleAssignment, student, studentBranch, studentGuardian, studentLevel, user, gradeLevel, STUDENT_STATUSES } from "@workspace/db/schema";
import { writeAudit } from "./audit";
import { canonicalUuid, guardianInScope } from "./authorization";
import { ageOn, isCalendarDay, localDate } from "./dates";
import { loadOrganization, todayFor } from "./lookups";
import { normalizeSriLankaPhone } from "./notifications";
import { ServiceError } from "./errors";
import { type Db, type Tx } from "./types";

export interface GuardianInput {
  fullName: string;
  phone: string;
  address: string;
  relationship?: string;
  isPrimary?: boolean;
  nic?: string;
  email?: string;
}

/**
 * A student row as an API may show it: everything but the QR token. The token is a credential (`markByQr` marks attendance from it), printed on the card
 * and rotated if the card is lost; no screen shows it and no response carries it.
 */
export function publicStudent<T extends { qrToken?: unknown }>(row: T): Omit<T, "qrToken"> {
  const { qrToken: _qrToken, ...rest } = row;
  return rest;
}

const clean = (s: string | undefined | null) => (s ?? "").trim();
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Finds or creates the guardian's lightweight login record: a user with a username `parent-<94XXXXXXXXX>`, the phone number,
 * the email when it is given and free, and no password (they cannot sign in until invited and a password is set).
 * This is what lets notifications reach a parent, because notifications belong to users.
 */
/** A guardian email, trimmed and lowercased; blank means none; anything else must look like an address. One rule for every write path. */
export function normalizeGuardianEmail(raw: string | null | undefined): string | null {
  const email = (raw ?? "").trim().toLowerCase();
  if (!email) return null;
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new ServiceError("invalid_input", "Invalid email address.");
  return email;
}

/** The username prefix reserved for guardian logins: a login created through `register` may not use it. */
export const GUARDIAN_USERNAME_PREFIX = "parent-";

/**
 * The rule for a username given to a student's own login, the same in `register` and `grantLogin`: not the reserved `parent-` prefix, and no `@`, because sign-in
 * reads an identifier with an `@` as an email address, so such a username could never be used to sign in.
 */
export function assertStudentUsername(username: string | null | undefined): void {
  const name = username?.trim();
  if (!name) return;
  if (name.toLowerCase().startsWith(GUARDIAN_USERNAME_PREFIX)) {
    throw new ServiceError("invalid_input", `Usernames starting with "${GUARDIAN_USERNAME_PREFIX}" are reserved for parent logins.`);
  }
  if (name.includes("@")) throw new ServiceError("invalid_input", "A username cannot contain @: that is how an email address is told apart when signing in.");
}

/** True for a unique violation of a user's email or username (the database error may be wrapped as the cause of a query error). */
export function isUserIdentityConflict(err: unknown): boolean {
  const e = err as { code?: string; constraint_name?: string; constraint?: string; message?: string; cause?: unknown };
  const inner = (e?.cause ?? {}) as { code?: string; constraint?: string; constraint_name?: string; message?: string };
  if ((e?.code ?? inner.code) !== "23505") return false;
  const name = e.constraint_name ?? e.constraint ?? inner.constraint_name ?? inner.constraint;
  const text = `${e.message ?? ""} ${inner.message ?? ""}`;
  return ["user_email_unique", "user_username_unique"].some((c) => name === c || text.includes(c));
}

/**
 * The guardian with this phone number, whatever format it was stored in (`0777000111`, `+94 77 700 0111` and `94777000111` are one number).
 * When old data holds several, the one that already has a login wins, then the one stored in the normalized form, then the oldest.
 */
export async function findGuardianByPhone(tx: Tx, phone: string, excludeId?: string) {
  // The lookup holds a transaction lock on the number, so two transactions that check and then claim the same number (register, link, change of phone)
  // run one after the other and the second sees the first's guardian. Always taken before any guardian row lock.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`guardian-phone:${phone}`}, 0))`);
  const national = phone.slice(2);
  const digits = sql`regexp_replace(${guardian.phone}, '[^0-9]', '', 'g')`;
  const [row] = await tx
    .select()
    .from(guardian)
    .where(and(sql`${digits} IN (${phone}, ${`0${national}`}, ${national})`, excludeId ? ne(guardian.id, excludeId) : undefined))
    .orderBy(sql`(${guardian.userId} IS NOT NULL) DESC`, sql`(${guardian.phone} = ${phone}) DESC`, asc(guardian.createdAt), asc(guardian.id))
    .limit(1);
  return row;
}

/**
 * An existing `parent-<phone>` account may be reused only if it is exactly a guardian login for that phone: the matching phone and username,
 * no other guardian, no student, no lecturer and no staff role on it. Anything else (a student whose username was chosen to look like a parent's)
 * is somebody else's account and must never become this guardian's login.
 */
async function isBareGuardianLogin(tx: Tx, u: { id: string; phone: string | null; username: string | null }, phone: string): Promise<boolean> {
  if (u.phone !== phone || u.username !== `${GUARDIAN_USERNAME_PREFIX}${phone}`) return false;
  const used = await Promise.all([
    tx.select({ id: guardian.id }).from(guardian).where(eq(guardian.userId, u.id)).limit(1),
    tx.select({ id: student.id }).from(student).where(eq(student.userId, u.id)).limit(1),
    tx.select({ id: lecturer.id }).from(lecturer).where(eq(lecturer.userId, u.id)).limit(1),
    tx.select({ id: staffRoleAssignment.id }).from(staffRoleAssignment).where(eq(staffRoleAssignment.userId, u.id)).limit(1),
  ]);
  return used.every((r) => r.length === 0);
}

export async function ensureGuardianLogin(tx: Tx, given: { id: string }): Promise<string | null> {
  // Reads the guardian again under its row lock, the same lock a change of phone takes: a login that was bound meanwhile is kept, and the phone used is the current one.
  const [g] = await tx.select().from(guardian).where(eq(guardian.id, given.id)).for("update");
  if (!g) return null;
  if (g.userId) return g.userId;
  const phone = g.phone ? normalizeSriLankaPhone(g.phone) : null;
  if (!phone) return null;
  let email: string | null = g.email ? g.email.trim().toLowerCase() : null;
  if (email) {
    const [taken] = await tx.select({ id: user.id }).from(user).where(eq(user.email, email));
    if (taken) email = null;
  }
  const username = `${GUARDIAN_USERNAME_PREFIX}${phone}`;
  const [existing] = await tx.select({ id: user.id, phone: user.phone, username: user.username }).from(user).where(eq(user.username, username));
  let userId = existing?.id;
  if (existing && !(await isBareGuardianLogin(tx, existing, phone))) {
    throw new ServiceError("phone_taken", `The login name ${username} belongs to another account, so it cannot become this guardian's login.`);
  }
  if (!userId) {
    const [u] = await tx.insert(user).values({ username, email, phone, status: "active" }).returning({ id: user.id });
    userId = u!.id;
  }
  await tx.update(guardian).set({ userId, portalEnabled: true }).where(eq(guardian.id, g.id));
  return userId;
}

/** One row of the student directory (`list`). */
export type DirectoryRow = {
  id: string;
  studentNo: string;
  fullName: string;
  status: string;
  dateOfBirth: string;
  contactPhone: string | null;
  contactEmail: string | null;
  createdAt: Date;
  portalLinked: boolean;
  gradeName: string | null;
  gradeStage: string | null;
  primaryBranch: string | null;
  activeEnrolments: number;
};

export function createStudentService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();

  return {
    /**
     * Registers a student (B1, B2). Name and date of birth are required. A student younger than the organization's
     * `guardian_required_below_age` on the registration day needs at least one guardian with name, phone and address.
     * Each guardian gets a lightweight login record automatically, so parent notifications work from day one. A guardian whose
     * phone number matches an existing guardian is the same person (a sibling's parent) and is linked, not duplicated.
     * The student number is generated (STU-000001, ...) unless one is given. An optional grade starts a `student_level` on the registration day.
     */
    async register(input: {
      /** The user registering the student. A guardian who is already known by phone is reused only if this user may manage that guardian (`guardianInScope`). */
      actor: string;
      fullName: string;
      dateOfBirth: string;
      gradeLevelId?: string;
      studentNo?: string;
      gender?: string;
      schoolName?: string;
      nic?: string;
      contactEmail?: string;
      contactPhone?: string;
      /** Give the student their own login (email or username, no password yet). */
      login?: { email?: string; username?: string };
      guardians?: GuardianInput[];
      registeredOn?: string;
      /** The branch the student joins (primary). Without it the student belongs to no branch until enrolled, so branch staff cannot see them. */
      branchId?: string;
    }) {
      const fullName = clean(input.fullName);
      if (!fullName) throw new ServiceError("invalid_input", "The student's name is required.");
      if (!isCalendarDay(input.dateOfBirth)) throw new ServiceError("invalid_input", "Date of birth must be a real date written YYYY-MM-DD.");
      const guardians = input.guardians ?? [];
      for (const g of guardians) {
        if (!clean(g.fullName)) throw new ServiceError("guardian_required", "Every guardian needs a name.");
        if (!clean(g.phone)) throw new ServiceError("guardian_required", "Every guardian needs a phone number.");
        if (!normalizeSriLankaPhone(g.phone)) throw new ServiceError("invalid_input", `Invalid guardian phone number: ${g.phone}`);
      }
      return db.transaction(async (tx) => {
        const org = await loadOrganization(tx);
        const on = input.registeredOn ?? (await todayFor(tx, now()));
        if (input.dateOfBirth > on) throw new ServiceError("invalid_input", "Date of birth is in the future.");
        if (ageOn(input.dateOfBirth, on) < org.guardianRequiredBelowAge) {
          if (guardians.length === 0) throw new ServiceError("guardian_required", `A student under ${org.guardianRequiredBelowAge} needs a guardian.`);
          if (guardians.some((g) => !clean(g.address))) throw new ServiceError("guardian_required", "A guardian needs an address for a student of this age.");
        }
        if (input.branchId) {
          const [b] = await tx.select({ id: branch.id }).from(branch).where(eq(branch.id, input.branchId));
          if (!b) throw new ServiceError("not_found", "Branch not found.");
        }
        if (input.gradeLevelId) {
          const [gl] = await tx.select({ id: gradeLevel.id }).from(gradeLevel).where(eq(gradeLevel.id, input.gradeLevelId));
          if (!gl) throw new ServiceError("not_found", "Grade not found.");
        }

        let studentNo = clean(input.studentNo);
        if (studentNo) {
          const [dupe] = await tx.select({ id: student.id }).from(student).where(eq(student.studentNo, studentNo));
          if (dupe) throw new ServiceError("invalid_input", `Student number ${studentNo} is already used.`);
        } else {
          await tx.execute(sql`SELECT pg_advisory_xact_lock(7001)`);
          let next = Number((await tx.select({ c: count() }).from(student))[0]!.c) + 1;
          for (;;) {
            studentNo = `STU-${String(next).padStart(6, "0")}`;
            const [dupe] = await tx.select({ id: student.id }).from(student).where(eq(student.studentNo, studentNo));
            if (!dupe) break;
            next++;
          }
        }

        let userId: string | null = null;
        assertStudentUsername(input.login?.username);
        if (input.login && (input.login.email || input.login.username)) {
          try {
            const [u] = await tx
              .insert(user)
              .values({ email: input.login.email?.trim().toLowerCase() ?? null, username: input.login.username?.trim() ?? null, phone: input.contactPhone ?? null })
              .returning({ id: user.id });
            userId = u!.id;
          } catch {
            throw new ServiceError("invalid_input", "That email or username is already used.");
          }
        }

        const [stu] = await tx
          .insert(student)
          .values({
            userId,
            studentNo,
            fullName,
            dateOfBirth: input.dateOfBirth,
            gender: input.gender ?? null,
            schoolName: input.schoolName ?? null,
            nic: input.nic ?? null,
            contactEmail: input.contactEmail ?? null,
            contactPhone: input.contactPhone ?? null,
          })
          .returning();
        if (input.branchId) await tx.insert(studentBranch).values({ studentId: stu!.id, branchId: input.branchId, isPrimary: true, joinedOn: on });
        if (input.gradeLevelId) await tx.insert(studentLevel).values({ studentId: stu!.id, gradeLevelId: input.gradeLevelId, fromDate: on });

        const linked: { guardianId: string; userId: string | null; created: boolean }[] = [];
        // One entry per person (by normalized phone) before anything is chosen; a repeated number carries its primary flag to the kept entry.
        const people: { g: GuardianInput; phone: string; primary: boolean }[] = [];
        for (const g of guardians) {
          const phone = normalizeSriLankaPhone(g.phone)!;
          const kept = people.find((x) => x.phone === phone);
          if (kept) kept.primary ||= g.isPrimary === true;
          else people.push({ g, phone, primary: g.isPrimary === true });
        }
        const wantPrimary = Math.max(0, people.findIndex((x) => x.primary));
        for (const [i, { g, phone }] of people.entries()) {
          let row = await findGuardianByPhone(tx, phone);
          if (row) {
            // The same rule as guardians.link: reusing a known guardian by phone hands this actor that guardian's details through the new link. Allowed when
            // the guardian has no student yet, or the actor manages one of their children; otherwise an all-branches manager has to make the link.
            const [anyLink] = await tx.select({ id: studentGuardian.studentId }).from(studentGuardian).where(eq(studentGuardian.guardianId, row.id)).limit(1);
            if (anyLink && !(await guardianInScope(tx, input.actor, row.id))) {
              throw new ServiceError("forbidden", "This phone number belongs to a guardian of students outside your branches. Ask an all-branches manager to register or link them.");
            }
          }
          const created = !row;
          if (!row) {
            [row] = await tx
              .insert(guardian)
              .values({ fullName: clean(g.fullName), phone, address: clean(g.address) || null, nic: g.nic ?? null, email: normalizeGuardianEmail(g.email) })
              .returning();
          }
          const uid = await ensureGuardianLogin(tx, row!);
          await tx.insert(studentGuardian).values({
            studentId: stu!.id,
            guardianId: row!.id,
            relationship: g.relationship ?? null,
            isPrimary: i === wantPrimary,
          });
          linked.push({ guardianId: row!.id, userId: uid, created });
        }
        return { student: publicStudent(stu!), guardians: linked };
      });
    },

    /**
     * The student directory: the students the caller may see, one page of them and how many match in all. `scope` is `"all"` or the branch ids from
     * `branchScope` (I2): an empty list returns nothing. A student in several branches appears once.
     *
     * Search matches the name, student number, the student's phone and email, and a parent's phone (as typed or as a Sri Lankan number in the stored
     * 94 form). The filters are all optional and combine: `status`; `branchId` (a branch of the student); `gradeLevelId` (the grade on the organization's
     * day, or `"none"` for no grade then); `courseId` (an active enrolment in it). A branch or course outside `scope` matches nothing. Each row carries
     * what the table shows: the current grade and its stage, the primary branch, the active enrolments in the caller's branches, contact, created date and
     * whether the student has a login.
     */
    async list(input: {
      scope: "all" | string[];
      search?: string;
      status?: (typeof STUDENT_STATUSES)[number];
      branchId?: string;
      gradeLevelId?: string;
      courseId?: string;
      limit?: number;
      offset?: number;
    }) {
      const empty = { students: [] as DirectoryRow[], total: 0 };
      if (input.scope !== "all" && input.scope.length === 0) return empty;
      // The same branch can be written several ways (upper case, braces, no dashes), so compare the canonical spelling.
      const scopeIds0 = input.scope === "all" ? null : new Set(input.scope.map(canonicalUuid));
      const inScope = (branchId: string) => scopeIds0 === null || scopeIds0.has(canonicalUuid(branchId));
      if ((input.branchId && !inScope(input.branchId)) || input.courseId === "") return empty;
      const today = await todayFor(db, now());
      const open = (a: string) => sql`${sql.raw(a)}.from_date <= ${today}::date AND (${sql.raw(a)}.to_date IS NULL OR ${sql.raw(a)}.to_date > ${today}::date)`;
      const scopeIds = input.scope === "all" ? null : sql.join(input.scope.map((b) => sql`${b}::uuid`), sql`, `);
      const conds: (SQL | undefined)[] = [];
      if (scopeIds) conds.push(sql`EXISTS (SELECT 1 FROM student_branch sb WHERE sb.student_id = ${student.id} AND sb.branch_id IN (${scopeIds}))`);
      const term = input.search?.trim();
      if (term) {
        const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
        const phone = normalizeSriLankaPhone(term);
        conds.push(
          or(
            ilike(student.fullName, like),
            ilike(student.studentNo, like),
            ilike(student.contactPhone, like),
            ilike(student.contactEmail, like),
            sql`EXISTS (SELECT 1 FROM student_guardian sg JOIN guardian g ON g.id = sg.guardian_id WHERE sg.student_id = ${student.id} AND (g.phone ILIKE ${like}${phone ? sql` OR g.phone = ${phone}` : sql``}))`,
          ),
        );
      }
      if (input.status) conds.push(eq(student.status, input.status));
      if (input.branchId) conds.push(sql`EXISTS (SELECT 1 FROM student_branch sb2 WHERE sb2.student_id = ${student.id} AND sb2.branch_id = ${input.branchId}::uuid)`);
      if (input.gradeLevelId === "none") conds.push(sql`NOT EXISTS (SELECT 1 FROM student_level sl WHERE sl.student_id = ${student.id} AND ${open("sl")})`);
      else if (input.gradeLevelId) conds.push(sql`EXISTS (SELECT 1 FROM student_level sl WHERE sl.student_id = ${student.id} AND sl.grade_level_id = ${input.gradeLevelId}::uuid AND ${open("sl")})`);
      if (input.courseId) conds.push(sql`EXISTS (SELECT 1 FROM enrollment fe JOIN course fc ON fc.id = fe.course_id WHERE fe.student_id = ${student.id} AND fe.course_id = ${input.courseId}::uuid AND fe.status = 'active'${scopeIds ? sql` AND fc.branch_id IN (${scopeIds})` : sql``})`);
      const where = and(...conds);
      // In a select list drizzle prints a column unqualified, which the subqueries below would read as their own; so the outer student is named in full.
      const studentId = sql.raw('"student"."id"');
      const studentUser = sql.raw('"student"."user_id"');
      const students = await db
        .select({
          id: student.id,
          studentNo: student.studentNo,
          fullName: student.fullName,
          status: student.status,
          dateOfBirth: student.dateOfBirth,
          contactPhone: student.contactPhone,
          contactEmail: student.contactEmail,
          createdAt: student.createdAt,
          portalLinked: sql<boolean>`(${studentUser} IS NOT NULL)`,
          gradeName: sql<string | null>`(SELECT gl.name FROM student_level cl JOIN grade_level gl ON gl.id = cl.grade_level_id WHERE cl.student_id = ${studentId} AND ${open("cl")} LIMIT 1)`,
          gradeStage: sql<string | null>`(SELECT gl.stage FROM student_level cl JOIN grade_level gl ON gl.id = cl.grade_level_id WHERE cl.student_id = ${studentId} AND ${open("cl")} LIMIT 1)`,
          primaryBranch: sql<string | null>`(SELECT b.name FROM student_branch pb JOIN branch b ON b.id = pb.branch_id WHERE pb.student_id = ${studentId} AND pb.is_primary ORDER BY b.name LIMIT 1)`,
          activeEnrolments: sql<number>`(SELECT count(*)::int FROM enrollment ae JOIN course ac ON ac.id = ae.course_id WHERE ae.student_id = ${studentId} AND ae.status = 'active'${scopeIds ? sql` AND ac.branch_id IN (${scopeIds})` : sql``})`,
        })
        .from(student)
        .where(where)
        .orderBy(asc(student.fullName), asc(student.id))
        .limit(Math.min(Math.max(input.limit ?? 50, 1), 200))
        .offset(Math.max(input.offset ?? 0, 0));
      const [counted] = await db.select({ n: count() }).from(student).where(where);
      return { students, total: Number(counted!.n) };
    },

    /**
     * Counts for the directory's cards, over every student the caller may see (not narrowed by the directory's filters): all, active, registered this month
     * (the organization's month), below the guardian age on the organization's day, and with a login.
     */
    async summary(input: { scope: "all" | string[] }) {
      const zero = { total: 0, active: 0, newThisMonth: 0, belowGuardianAge: 0, portalLinked: 0, guardianRequiredBelowAge: 0 };
      const org = await loadOrganization(db);
      if (input.scope !== "all" && input.scope.length === 0) return { ...zero, guardianRequiredBelowAge: org.guardianRequiredBelowAge };
      // The day comes from the zone already loaded, the one the counts below use, so the month boundary and the timestamps are read in one zone.
      const today = localDate(now(), org.timezone);
      const monthStart = `${today.slice(0, 8)}01`;
      const limit = org.guardianRequiredBelowAge;
      const scopeIds = input.scope === "all" ? null : sql.join(input.scope.map((b) => sql`${b}::uuid`), sql`, `);
      const [r] = await db
        .select({
          total: sql<number>`count(*)::int`,
          active: sql<number>`(count(*) FILTER (WHERE ${student.status} = 'active'))::int`,
          newThisMonth: sql<number>`(count(*) FILTER (WHERE (${student.createdAt} AT TIME ZONE ${org.timezone})::date >= ${monthStart}::date))::int`,
          belowGuardianAge: sql<number>`(count(*) FILTER (WHERE ${student.dateOfBirth} > (${today}::date - make_interval(years => ${limit}))::date))::int`,
          portalLinked: sql<number>`(count(*) FILTER (WHERE ${student.userId} IS NOT NULL))::int`,
        })
        .from(student)
        .where(scopeIds ? sql`EXISTS (SELECT 1 FROM student_branch sb WHERE sb.student_id = ${student.id} AND sb.branch_id IN (${scopeIds}))` : undefined);
      return { ...r!, guardianRequiredBelowAge: limit };
    },

    /**
     * One student with guardians, branches and enrolments. The caller has already been checked (see `authorizeStudent`). `scope` is the caller's
     * `students.read` scope from `branchScope`: enrolments are shown only for courses of those branches (`"all"` shows every one), because
     * a student enrolled in branches A and B is readable by staff of A only for A's part (I1, I2).
     */
    async get(input: { studentId: string; scope: "all" | string[] }) {
      const [stu] = await db.select().from(student).where(eq(student.id, input.studentId));
      if (!stu) throw new ServiceError("not_found", "Student not found.");
      const guardians = await db
        .select({ id: guardian.id, fullName: guardian.fullName, phone: guardian.phone, address: guardian.address, relationship: studentGuardian.relationship, isPrimary: studentGuardian.isPrimary, portalEnabled: guardian.portalEnabled })
        .from(studentGuardian)
        .innerJoin(guardian, eq(guardian.id, studentGuardian.guardianId))
        .where(eq(studentGuardian.studentId, stu.id))
        .orderBy(asc(guardian.fullName));
      const branches = await db
        .select({ branchId: studentBranch.branchId, name: branch.name, isPrimary: studentBranch.isPrimary, joinedOn: studentBranch.joinedOn })
        .from(studentBranch)
        .innerJoin(branch, eq(branch.id, studentBranch.branchId))
        .where(eq(studentBranch.studentId, stu.id))
        .orderBy(asc(branch.name), asc(branch.id));
      // The grade history, oldest first: the open row (no end date) is the current grade.
      const levels = await db
        .select({ id: studentLevel.id, gradeLevelId: studentLevel.gradeLevelId, gradeName: gradeLevel.name, fromDate: studentLevel.fromDate, toDate: studentLevel.toDate, reason: studentLevel.reason })
        .from(studentLevel)
        .innerJoin(gradeLevel, eq(gradeLevel.id, studentLevel.gradeLevelId))
        .where(eq(studentLevel.studentId, stu.id))
        .orderBy(asc(studentLevel.fromDate), asc(studentLevel.id));
      const enrolments = await db
        .select({ id: enrollment.id, courseId: enrollment.courseId, status: enrollment.status, accessStatus: enrollment.accessStatus, enrolledOn: enrollment.enrolledOn })
        .from(enrollment)
        .innerJoin(course, eq(course.id, enrollment.courseId))
        .where(and(eq(enrollment.studentId, stu.id), input.scope === "all" ? undefined : inArray(course.branchId, input.scope)))
        .orderBy(asc(enrollment.enrolledOn), asc(enrollment.id));
      // How the student signs in (not the password, not the user id's other fields): null when they have no login.
      const [login] = stu.userId ? await db.select({ email: user.email, username: user.username, status: user.status }).from(user).where(eq(user.id, stu.userId)) : [];
      return { student: publicStudent(stu), guardians, branches, levels, enrolments, login: login ?? null };
    },

    /** Edits the basic details. Audited with before and after (J3). Fields left out stay as they are. */
    async update(input: {
      studentId: string;
      actor: string;
      fullName?: string;
      dateOfBirth?: string;
      gender?: string | null;
      schoolName?: string | null;
      nic?: string | null;
      contactEmail?: string | null;
      contactPhone?: string | null;
      status?: (typeof STUDENT_STATUSES)[number];
    }) {
      return db.transaction(async (tx) => {
        const [old] = await tx.select().from(student).where(eq(student.id, input.studentId)).for("update");
        if (!old) throw new ServiceError("not_found", "Student not found.");
        const patch: Partial<typeof student.$inferInsert> = {};
        if (input.fullName !== undefined) {
          if (!clean(input.fullName)) throw new ServiceError("invalid_input", "The student's name is required.");
          patch.fullName = clean(input.fullName);
        }
        if (input.dateOfBirth !== undefined) {
          if (!isCalendarDay(input.dateOfBirth)) throw new ServiceError("invalid_input", "Date of birth must be a real date written YYYY-MM-DD.");
          const today = await todayFor(tx, now());
          if (input.dateOfBirth > today) throw new ServiceError("invalid_input", "Date of birth is in the future.");
          if (input.dateOfBirth !== old.dateOfBirth) {
            // The same rule as unlinking the last guardian: a student under the age limit keeps one. The student row is locked (as in the
            // guardian link changes), so the last guardian cannot be removed between this check and the write.
            const org = await loadOrganization(tx);
            if (ageOn(input.dateOfBirth, today) < org.guardianRequiredBelowAge) {
              const [linked] = await tx.select({ id: studentGuardian.guardianId }).from(studentGuardian).where(eq(studentGuardian.studentId, old.id)).limit(1);
              if (!linked) throw new ServiceError("guardian_required", `A student under ${org.guardianRequiredBelowAge} needs a guardian. Link one first, then correct the date of birth.`);
            }
          }
          patch.dateOfBirth = input.dateOfBirth;
        }
        if (input.status !== undefined) {
          if (!STUDENT_STATUSES.includes(input.status)) throw new ServiceError("invalid_input", "Unknown status.");
          patch.status = input.status;
        }
        for (const k of ["gender", "schoolName", "nic", "contactEmail", "contactPhone"] as const) if (input[k] !== undefined) patch[k] = input[k];
        if (Object.keys(patch).length === 0) return publicStudent(old);
        const [row] = await tx.update(student).set(patch).where(eq(student.id, old.id)).returning();
        const before: Record<string, unknown> = {};
        const after: Record<string, unknown> = {};
        for (const k of Object.keys(patch) as (keyof typeof patch)[]) {
          before[k] = old[k as keyof typeof old];
          after[k] = row![k as keyof typeof row];
        }
        await writeAudit(tx, { actor: input.actor, action: "student.update", entityType: "student", entityId: old.id, before, after });
        return publicStudent(row!);
      });
    },

    /**
     * Puts the student in another grade from today (B3, B4): the current grade ends today and the new one starts today, so a recurring bill and C6 use the
     * new grade from today on. Existing enrolments are left alone (a pinned billing grade still pins). Never backdated. A student with no grade gets
     * their first one (`admission`); otherwise the change is a `correction`, audited as `student.grade_change`. Refused: the grade the student is
     * already in; a student with a grade change scheduled for a later day; and, when the current grade started today, one a promotion made
     * (it must be corrected by undoing the promotion). A grade that started today with no promotion is corrected in place, since a grade cannot start and
     * end on one day. Runs under the student row lock.
     */
    async setGrade(input: { studentId: string; actor: string; gradeLevelId: string }) {
      return db.transaction(async (tx) => {
        const [stu] = await tx.select({ id: student.id }).from(student).where(eq(student.id, input.studentId)).for("update");
        if (!stu) throw new ServiceError("not_found", "Student not found.");
        const [gl] = await tx.select({ id: gradeLevel.id, name: gradeLevel.name }).from(gradeLevel).where(eq(gradeLevel.id, input.gradeLevelId));
        if (!gl) throw new ServiceError("not_found", "Grade not found.");
        const today = await todayFor(tx, now());
        const levels = await tx.select().from(studentLevel).where(eq(studentLevel.studentId, stu.id));
        if (levels.some((l) => l.fromDate > today)) throw new ServiceError("invalid_input", "A grade change is already scheduled for this student.");
        const cur = levels.find((l) => l.toDate === null);
        if (cur && cur.gradeLevelId === gl.id) throw new ServiceError("invalid_input", "The student is already in that grade.");
        if (!cur) {
          await tx.insert(studentLevel).values({ studentId: stu.id, gradeLevelId: gl.id, fromDate: today, reason: "admission" });
        } else if (cur.fromDate === today) {
          if (cur.promotionRunId) throw new ServiceError("invalid_input", "A promotion moved this student into their grade today. Undo the promotion to correct it.");
          await tx.update(studentLevel).set({ gradeLevelId: gl.id }).where(eq(studentLevel.id, cur.id));
        } else {
          await tx.update(studentLevel).set({ toDate: today }).where(eq(studentLevel.id, cur.id));
          await tx.insert(studentLevel).values({ studentId: stu.id, gradeLevelId: gl.id, fromDate: today, reason: "correction" });
        }
        await writeAudit(tx, {
          actor: input.actor,
          action: "student.grade_change",
          entityType: "student",
          entityId: stu.id,
          before: { gradeLevelId: cur?.gradeLevelId ?? null },
          after: { gradeLevelId: gl.id, fromDate: today },
        });
        return { studentId: stu.id, gradeLevelId: gl.id, fromDate: today };
      });
    },

    /**
     * Gives an existing student their own login (an email, a username, or both), for a student registered without one. The login has no password: the
     * person who runs the institute decides how the student gets one. The login carries no phone number (the student's contact phone may be a parent's, and a
     * phone number signs in as the parent). Refused when the student already has a login, when the email or username is taken, or for the reserved
     * `parent-` usernames. Runs under the student row lock, so two admins cannot give one student two logins.
     */
    async grantLogin(input: { studentId: string; actor: string; email?: string; username?: string }) {
      const email = input.email?.trim().toLowerCase() || null;
      const username = input.username?.trim() || null;
      if (!email && !username) throw new ServiceError("invalid_input", "Give an email or a username for the login.");
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ServiceError("invalid_input", "Enter a valid email address.");
      assertStudentUsername(username);
      try {
        return await db.transaction(async (tx) => {
          const [stu] = await tx.select().from(student).where(eq(student.id, input.studentId)).for("update");
          if (!stu) throw new ServiceError("not_found", "Student not found.");
          if (stu.userId) throw new ServiceError("student_has_login", "This student already has a login.");
          const [clash] = await tx
            .select({ id: user.id })
            .from(user)
            .where(or(email ? eq(user.email, email) : undefined, username ? eq(user.username, username) : undefined))
            .limit(1);
          if (clash) throw new ServiceError("invalid_input", "That email or username is already used.");
          const [u] = await tx.insert(user).values({ email, username }).returning({ id: user.id });
          const [row] = await tx.update(student).set({ userId: u!.id }).where(eq(student.id, stu.id)).returning();
          await writeAudit(tx, { actor: input.actor, action: "student.grant_login", entityType: "student", entityId: stu.id, after: { userId: u!.id, email, username } });
          return { student: publicStudent(row!), userId: u!.id };
        });
      } catch (e) {
        // The check above and the insert are not one step: another transaction may take the email or username in between, and the insert then fails on the
        // unique index. That is the same refusal, said the same way, once this transaction has rolled back. Any other database error is not ours to explain.
        if (isUserIdentityConflict(e)) throw new ServiceError("invalid_input", "That email or username is already used.");
        throw e;
      }
    },

    /**
     * Gives a login record to every guardian that has a valid phone number but no user yet (for data that was entered before
     * this rule, or by import). Safe to run again. Returns how many were created or linked and which guardians had no usable phone.
     */
    async provisionGuardianLogins() {
      const rows = await db.select().from(guardian).where(isNull(guardian.userId)).orderBy(asc(guardian.createdAt), asc(guardian.id));
      let provisioned = 0;
      const skipped: string[] = [];
      const conflicts: string[] = [];
      const groups = new Map<string, typeof rows>();
      for (const g of rows) {
        const phone = g.phone ? normalizeSriLankaPhone(g.phone) : null;
        if (!phone) skipped.push(g.id);
        else groups.set(phone, [...(groups.get(phone) ?? []), g]);
      }
      // Guardians that share a number are one person entered twice. They need a human to merge them (their students and notices reference
      // each row), so none of them is provisioned; they are reported and everyone else still is.
      const duplicates = [...groups.values()].filter((g) => g.length > 1).map((g) => g.map((x) => x.id));
      for (const [, group] of groups) {
        if (group.length > 1) continue;
        const g = group[0]!;
        try {
          // Each guardian in its own transaction: one that cannot be provisioned does not undo the rest, and a rerun picks up where this stopped.
          if (await db.transaction((tx) => ensureGuardianLogin(tx, g))) provisioned++;
        } catch (e) {
          if (e instanceof ServiceError && e.code === "phone_taken") conflicts.push(g.id);
          else throw e;
        }
      }
      return { provisioned, skipped, duplicates, conflicts };
    },
  };
}
export type StudentService = ReturnType<typeof createStudentService>;
