DROP TABLE "auth_session" CASCADE;--> statement-breakpoint
DROP TABLE "user_two_factor" CASCADE;--> statement-breakpoint
ALTER TABLE "user" DROP COLUMN "password_hash";