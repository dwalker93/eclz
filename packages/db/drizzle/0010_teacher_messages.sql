ALTER TABLE "message_thread" DROP CONSTRAINT "message_thread_office_check";--> statement-breakpoint
ALTER TABLE "message_thread" ADD COLUMN "lecturer_id" uuid;--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_lecturer_id_lecturer_id_fk" FOREIGN KEY ("lecturer_id") REFERENCES "public"."lecturer"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "message_thread_lecturer_idx" ON "message_thread" USING btree ("lecturer_id") WHERE "message_thread"."lecturer_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "message_thread_student_idx" ON "message_thread" USING btree ("student_id") WHERE "message_thread"."student_id" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_one_family_side_check" CHECK ("message_thread"."office_branch_id" IS NULL OR "message_thread"."lecturer_id" IS NULL);--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_family_student_check" CHECK (("message_thread"."student_id" IS NULL) = ("message_thread"."office_branch_id" IS NULL AND "message_thread"."lecturer_id" IS NULL));--> statement-breakpoint
ALTER TABLE "message_thread" ADD CONSTRAINT "message_thread_teacher_course_check" CHECK ("message_thread"."lecturer_id" IS NULL OR "message_thread"."course_id" IS NOT NULL);