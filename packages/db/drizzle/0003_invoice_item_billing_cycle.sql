ALTER TABLE "invoice_item" ADD COLUMN "billing_cycle" text;--> statement-breakpoint
ALTER TABLE "invoice_item" ADD CONSTRAINT "invoice_item_billing_cycle_check" CHECK ("invoice_item"."billing_cycle" IN ('monthly', 'per_term'));--> statement-breakpoint
-- Items already issued keep the cycle their fee option has now: the best record there is for them.
UPDATE "invoice_item" ii SET "billing_cycle" = fs."frequency" FROM "fee_structure" fs WHERE ii."kind" = 'recurring_fee' AND ii."fee_structure_id" = fs."id" AND fs."frequency" IN ('monthly', 'per_term');
