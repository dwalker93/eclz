-- Data only: no column or constraint is created here (0003 did that). 0003 labelled issued recurring items from the period alone and took ANY term with the
-- same dates, including another course's, so some labels are wrong; this migration corrects them. It changes nothing on a database with no invoice items,
-- on one whose items already carry the right cycle, and it can be run again: it only ever clears a label it can show is a leftover of that backfill, and
-- only ever fills a row that is empty.
--
-- 1. Clear the leftovers. An item created before 0003 existed (its journal time, below) cannot have had a cycle recorded when it was issued, so a cycle on it can
--    only have come from the backfill. Of those, 'per_term' on a period that is NOT the term of the item's own course is a mistake (the backfill took another
--    course's term, or the option's frequency on a calendar month). A legitimate per-term line always covers its own course's term, so nothing issued since is
--    touched: a row created after the cutoff with such a label could be either, and is left for the review query at the end. Cancelled items are judged by the
--    same rule: an old cancelled item is a backfill result like any other, and a recent one keeps what it recorded.
-- 2. Fill the empty rows, but only where the period says which cycle it was: a whole calendar month that is not the course's own term is monthly, and exactly the
--    course's own term that is not a calendar month is per-term. A period that is both (a one-month term), or neither, stays empty. No guess is made from the
--    option's frequency, which can have changed since; the term lock reads an empty cycle as the option's frequency.
-- Every existing label that is not cleared by step 1 is kept.
UPDATE "invoice_item" ii SET "billing_cycle" = NULL
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" = 'per_term'
  AND ii."created_at" < '2026-12-09 04:00:43.158+00'
  AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end");--> statement-breakpoint
UPDATE "invoice_item" ii SET "billing_cycle" = CASE
  WHEN (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) THEN 'monthly'
  ELSE 'per_term'
END
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" IS NULL AND (
  (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date)
  <> EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end")
);
-- Review query: the issued recurring items whose cycle is still not settled by their period, to be reconciled by a person. It lists the rows left empty and the
-- ones that fit both shapes (a one-month term, whose label may have been taken from the option's frequency), with the option's frequency today:
-- review-query-begin
-- SELECT ii."id", ii."invoice_id", ii."enrollment_id", ii."period_start", ii."period_end", ii."billing_cycle", fs."frequency" AS "option_frequency_today", ii."cancelled_at" IS NOT NULL AS "cancelled"
-- FROM "invoice_item" ii LEFT JOIN "fee_structure" fs ON fs."id" = ii."fee_structure_id"
-- WHERE ii."kind" = 'recurring_fee' AND (
--   ii."billing_cycle" IS NULL
--   OR ((ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date)
--     AND EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end"))
-- ) ORDER BY ii."period_start", ii."id";
-- review-query-end
