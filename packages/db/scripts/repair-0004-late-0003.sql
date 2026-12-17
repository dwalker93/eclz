-- ONE-OFF. Run it by hand, only on a database where migration 0003 was applied LATE: some days after 2026-12-09 04:00:43 UTC, the journal time that migration
-- 0004 uses as its cutoff. On such a database, a recurring invoice item issued after that time but before 0003 ran (and before the app that records the cycle
-- at issue was deployed) carries a label from 0003's backfill, and 0004 left it alone because it could not tell it from a label recorded at issue. This script
-- can, because YOU tell it when the new app went live on this database. If 0003 was applied on or soon after 2026-12-09, you do not need it.
--
-- It does what 0004 does, for the window between the two times, and nothing else:
--   * Clear: an item created from 2026-12-09 04:00:43 UTC until your cutoff, labelled per_term, whose period is NOT exactly the term of its own course, is a
--     backfill mistake (another course's term, or a calendar month). Cancelled items follow the same rule. Items created at or after the cutoff are never touched,
--     and neither is a per_term line that covers its own course's term, nor any monthly label.
--   * Fill: an empty cycle on an item created before the cutoff is filled only when the period says which cycle it was (a whole calendar month that is not the
--     course's own term is monthly; exactly the course's own term that is not a calendar month is per_term). Nothing is guessed from the option's frequency.
-- It can be run again: it only clears a label it can show is a leftover and only fills an empty row.
--
-- How to run (psql 13 or newer; look at the listing first, it ends in ROLLBACK so nothing changes until you edit the last line):
--   psql "$DATABASE_URL" -v cutoff="'2026-12-12 09:30:00+05:30'" -f packages/db/scripts/repair-0004-late-0003.sql
-- Pick the cutoff as the time the app version with the cycle recording went live on this database (the deploy that came with migration 0003), not the time you
-- run this. When the listing is what you expect, change the final ROLLBACK to COMMIT and run it again.
\set ON_ERROR_STOP on
\if :{?cutoff}
\else
  \echo 'Set the cutoff first: -v cutoff="'"'"'2026-12-12 09:30:00+05:30'"'"'"'
  \quit
\endif
BEGIN;

\echo 'Items this run will clear (created in the window, labelled per_term, not the term of their own course):'
SELECT ii."id", ii."invoice_id", ii."enrollment_id", ii."period_start", ii."period_end", ii."created_at", ii."cancelled_at" IS NOT NULL AS "cancelled"
FROM "invoice_item" ii
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" = 'per_term'
  AND ii."created_at" >= '2026-12-09 04:00:43.158+00' AND ii."created_at" < :cutoff::timestamptz
  AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end")
ORDER BY ii."period_start", ii."id";

UPDATE "invoice_item" ii SET "billing_cycle" = NULL
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" = 'per_term'
  AND ii."created_at" >= '2026-12-09 04:00:43.158+00' AND ii."created_at" < :cutoff::timestamptz
  AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end");

UPDATE "invoice_item" ii SET "billing_cycle" = CASE
  WHEN (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) THEN 'monthly'
  ELSE 'per_term'
END
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" IS NULL
  AND ii."created_at" >= '2026-12-09 04:00:43.158+00' AND ii."created_at" < :cutoff::timestamptz AND (
  (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date)
  <> EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end")
);

\echo 'Items before the cutoff whose cycle is still not settled by their period (to reconcile by a person):'
SELECT ii."id", ii."invoice_id", ii."enrollment_id", ii."period_start", ii."period_end", ii."billing_cycle", fs."frequency" AS "option_frequency_today", ii."cancelled_at" IS NOT NULL AS "cancelled"
FROM "invoice_item" ii LEFT JOIN "fee_structure" fs ON fs."id" = ii."fee_structure_id"
WHERE ii."kind" = 'recurring_fee' AND ii."created_at" < :cutoff::timestamptz AND (
  ii."billing_cycle" IS NULL
  OR ((ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date)
    AND EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end"))
) ORDER BY ii."period_start", ii."id";

-- Nothing is kept until this line says COMMIT.
ROLLBACK;
