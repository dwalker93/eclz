-- Repair for a database where migration 0003 was applied with an earlier backfill (one that labelled items from the fee option's frequency, or matched any
-- term with the same dates). Run it once with psql, then run the UPDATE statement that ends 0003_invoice_item_billing_cycle.sql (it fills only empty rows).
--
-- It clears ONLY rows whose recorded cycle contradicts the shape of their own period, which is what that backfill got wrong:
--   * labelled per_term, but the period is a whole calendar month and is not a term of the item's own course; or
--   * labelled monthly, but the period is exactly a term of the item's own course and is not a whole calendar month.
-- It leaves alone every cycle that agrees with its period, so cycles written when an invoice was issued survive, including a per_term line whose fee option
-- has since changed to monthly, and a period that fits both shapes (a one-month term).
UPDATE "invoice_item" ii SET "billing_cycle" = NULL
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" IS NOT NULL AND (
  (ii."billing_cycle" = 'per_term' AND (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end"))
  OR (ii."billing_cycle" = 'monthly' AND EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") AND NOT (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date))
);
