ALTER TABLE "message_thread" ADD COLUMN "office_branch_id" uuid;--> statement-breakpoint
ALTER TABLE "message_thread" ADD COLUMN "student_id" uuid;--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_office_branch_id_branch_id_fk" FOREIGN KEY ("office_branch_id") REFERENCES "public"."branch"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_student_id_student_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."student"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_thread_office_idx" ON "message_thread" USING btree ("office_branch_id") WHERE "message_thread"."office_branch_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "message_thread_creator_idx" ON "message_thread" USING btree ("created_by");--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_office_check" CHECK (("message_thread"."office_branch_id" IS NULL) = ("message_thread"."student_id" IS NULL));
--> statement-breakpoint
-- The permission that decides who reads and answers families' messages, given to the built-in root_admin and student_counselor roles (the seed
-- does the same for a fresh database, where this runs before any role exists). Both statements skip what is already there.
INSERT INTO "permission" ("code") VALUES ('messages.family') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permission" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "role" r, "permission" p
WHERE r."name" IN ('root_admin', 'student_counselor') AND p."code" = 'messages.family'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
