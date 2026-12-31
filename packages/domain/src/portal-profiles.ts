import { branch, gradeLevel, guardian, student, studentBranch, studentGuardian, studentLevel } from "@workspace/db/schema";
import { asc, desc, eq } from "drizzle-orm";
import { ServiceError } from "./errors";
import type { Db } from "./types";

/**
 * The record a student or a guardian holds about themselves, to read only: the office makes every change. The caller has already decided that the
 * person signed in is this one. No QR token, and nothing about another guardian beyond the name, relationship and phone a child already knows.
 */
export function createPortalProfileService(db: Db) {
  const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;
  return {
    async student(studentId: string) {
      return db.transaction(async (tx) => {
        const [who] = await tx
          .select({
            studentNo: student.studentNo,
            fullName: student.fullName,
            status: student.status,
            dateOfBirth: student.dateOfBirth,
            gender: student.gender,
            schoolName: student.schoolName,
            nic: student.nic,
            email: student.contactEmail,
            phone: student.contactPhone,
          })
          .from(student)
          .where(eq(student.id, studentId));
        if (!who) throw new ServiceError("not_found", "Student not found.");
        const branches = await tx
          .select({ name: branch.name, isPrimary: studentBranch.isPrimary })
          .from(studentBranch)
          .innerJoin(branch, eq(branch.id, studentBranch.branchId))
          .where(eq(studentBranch.studentId, studentId))
          .orderBy(desc(studentBranch.isPrimary), asc(branch.name));
        const grades = await tx
          .select({ grade: gradeLevel.name, from: studentLevel.fromDate, to: studentLevel.toDate })
          .from(studentLevel)
          .innerJoin(gradeLevel, eq(gradeLevel.id, studentLevel.gradeLevelId))
          .where(eq(studentLevel.studentId, studentId))
          .orderBy(desc(studentLevel.fromDate));
        const guardians = await tx
          .select({ fullName: guardian.fullName, relationship: studentGuardian.relationship, phone: guardian.phone, isPrimary: studentGuardian.isPrimary })
          .from(studentGuardian)
          .innerJoin(guardian, eq(guardian.id, studentGuardian.guardianId))
          .where(eq(studentGuardian.studentId, studentId))
          .orderBy(desc(studentGuardian.isPrimary), asc(guardian.fullName));
        return { ...who, branches, grades, guardians };
      }, SNAPSHOT);
    },

    async guardian(guardianId: string) {
      return db.transaction(async (tx) => {
        const [who] = await tx
          .select({ fullName: guardian.fullName, nic: guardian.nic, phone: guardian.phone, email: guardian.email, address: guardian.address })
          .from(guardian)
          .where(eq(guardian.id, guardianId));
        if (!who) throw new ServiceError("not_found", "Guardian not found.");
        const children = await tx
          .select({ studentNo: student.studentNo, fullName: student.fullName, relationship: studentGuardian.relationship })
          .from(studentGuardian)
          .innerJoin(student, eq(student.id, studentGuardian.studentId))
          .where(eq(studentGuardian.guardianId, guardianId))
          .orderBy(asc(student.fullName), asc(student.id));
        return { ...who, children };
      }, SNAPSHOT);
    },
  };
}
