ALTER TABLE "invoice_item" ADD COLUMN "billing_cycle" text;--> statement-breakpoint
ALTER TABLE "invoice_item" ADD CONSTRAINT "invoice_item_billing_cycle_check" CHECK ("invoice_item"."billing_cycle" IN ('monthly', 'per_term'));--> statement-breakpoint
-- Items already issued: the period they were issued for says which cycle they were, because the fee option's frequency can have changed after its
-- enrolments ended. A whole calendar month is monthly; exactly the first day to the day after the last of the term OF THE ITEM'S OWN COURSE is per-term
-- (another course's term with the same dates does not count). A period that fits both (a one-month term) falls back to the option's frequency, and one that
-- fits neither stays empty, which the term lock reads as the option's frequency. Only empty rows are filled, so running this statement again never
-- overwrites a cycle that was already recorded (see packages/db/scripts/repair-0003-billing-cycle.sql).
UPDATE "invoice_item" ii SET "billing_cycle" = CASE
  WHEN (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") THEN 'monthly'
  WHEN EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") AND NOT (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) THEN 'per_term'
  WHEN (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) AND EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") AND fs."frequency" IN ('monthly', 'per_term') THEN fs."frequency"
END
FROM "fee_structure" fs
WHERE ii."kind" = 'recurring_fee' AND ii."fee_structure_id" = fs."id" AND ii."billing_cycle" IS NULL;
