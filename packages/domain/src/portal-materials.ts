import { branch, contentItem, contentPurchase, course, courseContent, courseSection, enrollment, paymentAllocation } from "@workspace/db/schema";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { accessState } from "./access";
import { isModuleOn, requireModule } from "./authorization";
import { createContentService, type ContentKind } from "./content";
import { ServiceError } from "./errors";
import { todayFor } from "./lookups";
import type { Db } from "./types";

/**
 * The student portal's library. The caller has already decided who the student is. What may be opened and what is on sale is decided by the
 * content service (F3); this adds what the page shows about each item. No link or file is in it.
 */
export function createPortalMaterialService(db: Db, opts: { now?: () => Date } = {}) {
  const now = () => (opts.now ?? (() => new Date()))();
  const content = createContentService(db, opts);

  return {
    async list(studentId: string) {
      const library = await content.listForStudent({ studentId });
      const storeOn = await isModuleOn(db, "content_store");
      const ids = [...new Set([...library.available, ...library.store, ...library.purchases].map((x) => x.contentId))];
      const items = new Map(
        (ids.length ? await db.select({ id: contentItem.id, title: contentItem.title, kind: contentItem.kind, description: contentItem.description }).from(contentItem).where(inArray(contentItem.id, ids)) : []).map((i) => [i.id, i]),
      );
      // Only courses the student can study today head a group.
      const today = await todayFor(db, now());
      const studying = (await db.select().from(enrollment).where(eq(enrollment.studentId, studentId))).filter((e) => accessState(e, today).allowed).map((e) => e.courseId);
      const placed = ids.length && studying.length
        ? await db
            .select({ contentId: courseContent.contentId, courseId: course.id, course: course.name, section: courseSection.title, sectionPosition: courseSection.position, position: courseContent.position })
            .from(courseContent)
            .innerJoin(course, eq(course.id, courseContent.courseId))
            .leftJoin(courseSection, eq(courseSection.id, courseContent.sectionId))
            .where(and(inArray(courseContent.contentId, ids), inArray(courseContent.courseId, studying)))
            // Items outside a section come first, as in the course's own order.
            .orderBy(asc(course.name), asc(course.id), asc(sql`coalesce(${courseSection.position}, -1)`), asc(courseContent.position), asc(courseContent.id))
        : [];
      const branchIds = [...new Set(library.store.flatMap((s) => s.branchIds))];
      const branches = new Map((branchIds.length ? await db.select({ id: branch.id, name: branch.name }).from(branch).where(inArray(branch.id, branchIds)) : []).map((b) => [b.id, b.name]));
      const invoiceIds = library.purchases.flatMap((p) => (p.status === "pending" && p.invoiceId ? [p.invoiceId] : []));
      const paidInto = new Set(
        invoiceIds.length
          ? (await db.select({ id: paymentAllocation.invoiceId }).from(paymentAllocation).where(and(inArray(paymentAllocation.invoiceId, invoiceIds), isNull(paymentAllocation.reversedAt)))).map((r) => r.id)
          : [],
      );
      const about = (contentId: string) => items.get(contentId)!;

      return {
        available: library.available.map((a) => ({
          contentId: a.contentId,
          title: a.title,
          kind: a.kind,
          via: a.via,
          description: about(a.contentId).description,
        })),
        courses: [...new Map(placed.map((p) => [p.courseId, p.course]))].map(([id, name]) => ({
          id,
          name,
          items: placed.filter((p) => p.courseId === id && library.available.some((a) => a.contentId === p.contentId)).map((p) => ({ contentId: p.contentId, section: p.section })),
        })).filter((c) => c.items.length > 0),
        store: library.store.map((s) => ({
          contentId: s.contentId,
          title: s.title,
          kind: s.kind,
          price: s.price,
          description: about(s.contentId).description,
          branches: s.branchIds.map((id) => ({ id, name: branches.get(id)! })),
        })),
        // Orders still to pay, and books: a paid recording or file is simply in `available`.
        orders: (library.purchases as (typeof contentPurchase.$inferSelect)[])
          .filter((p) => p.status === "pending" || about(p.contentId).kind === "physical_book")
          .map((p) => ({
            id: p.id,
            contentId: p.contentId,
            title: about(p.contentId).title,
            kind: about(p.contentId).kind as ContentKind,
            price: p.price,
            status: p.status as "pending" | "paid",
            handedOverAt: p.handedOverAt?.toISOString() ?? null,
            cancellable: storeOn && p.status === "pending" && !(p.invoiceId && paidInto.has(p.invoiceId)),
          })),
      };
    },

    /** Buys what the student's own store offers: an item listed in one of their branches, from one of those branches. An order already open is returned as it is. */
    async buy(input: { studentId: string; contentId: string; branchId?: string; actor: string }) {
      await requireModule(db, "content_store");
      const library = await content.listForStudent({ studentId: input.studentId });
      const open = library.purchases.find((p) => p.contentId === input.contentId);
      let branchId = input.branchId;
      if (!open) {
        const offer = library.store.find((s) => s.contentId === input.contentId);
        if (!offer) throw new ServiceError("content_invalid", "This item is not on sale to you.");
        if (branchId && !offer.branchIds.includes(branchId)) throw new ServiceError("content_invalid", "The item is not listed in that branch.");
        // Left to the content service when several of the student's branches list it: it takes the primary one, or asks.
        if (!branchId && offer.branchIds.length === 1) branchId = offer.branchIds[0];
      }
      return content.purchase({ contentId: input.contentId, studentId: input.studentId, actor: input.actor, ...(branchId ? { branchId } : {}) });
    },
  };
}
