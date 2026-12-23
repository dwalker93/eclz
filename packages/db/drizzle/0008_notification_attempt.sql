ALTER TABLE "notification" ADD COLUMN "attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "attempted_to" text;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "attempted_subject" text;--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "attempted_body" text;