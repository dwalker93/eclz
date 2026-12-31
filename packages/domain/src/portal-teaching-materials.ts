import { branch, contentBranch, contentItem, course, courseContent, courseLecturer } from "@workspace/db/schema";
import { asc, desc, eq, inArray } from "drizzle-orm";
import { isModuleOn } from "./authorization";
import type { ContentAccessType, ContentKind } from "./content";
import type { Db } from "./types";

const SNAPSHOT = { isolationLevel: "repeatable read", accessMode: "read only" } as const;

/**
 * A teacher's own learning materials: what they made (and what the office listed under their name), and the courses they can give them to.
 * The caller has already decided that the person signed in is this lecturer.
 */
export function createTeachingMaterialsService(db: Db) {
  return {
    async list(lecturerId: string) {
      return db.transaction(async (tx) => {
        const storeOn = await isModuleOn(tx, "content_store");
        const courses = await tx
          .select({ id: course.id, name: course.name, status: course.status, branchId: course.branchId, branchName: branch.name })
          .from(courseLecturer)
          .innerJoin(course, eq(course.id, courseLecturer.courseId))
          .innerJoin(branch, eq(branch.id, course.branchId))
          .where(eq(courseLecturer.lecturerId, lecturerId))
          .orderBy(asc(course.name), asc(course.id));
        const taught = new Set(courses.map((c) => c.id));
        const rows = await tx.select().from(contentItem).where(eq(contentItem.lecturerId, lecturerId)).orderBy(desc(contentItem.createdAt), desc(contentItem.id));
        // With the store switched off, what is sold is not shown anywhere.
        const shown = rows.filter((r) => storeOn || r.accessType !== "paid");
        const ids = shown.map((r) => r.id);
        const links = ids.length
          ? await tx
              .select({ contentId: courseContent.contentId, courseId: course.id, name: course.name })
              .from(courseContent)
              .innerJoin(course, eq(course.id, courseContent.courseId))
              .where(inArray(courseContent.contentId, ids))
              .orderBy(asc(course.name), asc(course.id))
          : [];
        const listed = ids.length
          ? await tx
              .select({ contentId: contentBranch.contentId, id: branch.id, name: branch.name })
              .from(contentBranch)
              .innerJoin(branch, eq(branch.id, contentBranch.branchId))
              .where(inArray(contentBranch.contentId, ids))
              .orderBy(asc(branch.name), asc(branch.id))
          : [];
        return {
          courses,
          items: shown.map((r) => ({
            id: r.id,
            kind: r.kind as ContentKind,
            title: r.title,
            description: r.description,
            accessType: r.accessType as ContentAccessType,
            price: r.price,
            status: r.status,
            externalUrl: r.externalUrl,
            hasFile: r.fileId !== null,
            branches: listed.filter((b) => b.contentId === r.id).map((b) => ({ id: b.id, name: b.name })),
            // A course the office put it in that this teacher does not teach is named, but is not theirs to change.
            courses: links.filter((l) => l.contentId === r.id).map((l) => ({ id: l.courseId, name: l.name, mine: taught.has(l.courseId) })),
          })),
        };
      }, SNAPSHOT);
    },
  };
}
