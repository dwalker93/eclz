-- Data only: no column or constraint is created here (0003 did that). A database that recorded 0003 before its backfill was corrected never runs the
-- corrected statement, so this migration applies it. On a database that ran the corrected 0003, or has no invoice items, it changes nothing.
--
-- 1. Clear ONLY the labels that contradict their own period, which is what the earlier backfill got wrong: 'per_term' on a whole calendar month that is not a
--    term of the item's own course, and 'monthly' on exactly a term of the item's own course that is not a whole month. Every cycle that agrees with its
--    period is kept, so cycles recorded when an invoice was issued survive (a per-term line whose fee option has since become monthly, say), and so
--    does a period that fits both shapes (a one-month term): those were labelled from the option's frequency and need a person's reconciliation, not a guess.
-- 2. Fill the rows that are empty (the ones just cleared, and any other issued item without a cycle) the way 0003 does. It only fills empty rows, so
--    running it again overwrites nothing.
UPDATE "invoice_item" ii SET "billing_cycle" = NULL
WHERE ii."kind" = 'recurring_fee' AND ii."billing_cycle" IS NOT NULL AND (
  (ii."billing_cycle" = 'per_term' AND (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end"))
  OR (ii."billing_cycle" = 'monthly' AND EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") AND NOT (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date))
);--> statement-breakpoint
UPDATE "invoice_item" ii SET "billing_cycle" = CASE
  WHEN (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) AND NOT EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") THEN 'monthly'
  WHEN EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") AND NOT (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) THEN 'per_term'
  WHEN (ii."period_start" = date_trunc('month', ii."period_start")::date AND ii."period_end" = (ii."period_start" + interval '1 month')::date) AND EXISTS (SELECT 1 FROM "enrollment" en JOIN "course" co ON co."id" = en."course_id" JOIN "academic_term" trm ON trm."id" = co."term_id" WHERE en."id" = ii."enrollment_id" AND trm."starts_on" = ii."period_start" AND trm."ends_on" + 1 = ii."period_end") AND fs."frequency" IN ('monthly', 'per_term') THEN fs."frequency"
END
FROM "fee_structure" fs
WHERE ii."kind" = 'recurring_fee' AND ii."fee_structure_id" = fs."id" AND ii."billing_cycle" IS NULL;
