-- Data only: no column or constraint is created. Adds the permission that guards changing the organization's settings and gives it to the built-in
-- root_admin role, which is the only role that gets it by default (the seed does the same for a fresh database, where this runs before any role exists).
-- Both statements skip what is already there, so it can be run again.
INSERT INTO "permission" ("code") VALUES ('organization.update') ON CONFLICT ("code") DO NOTHING;--> statement-breakpoint
INSERT INTO "role_permission" ("role_id", "permission_id")
SELECT r."id", p."id" FROM "role" r, "permission" p
WHERE r."name" = 'root_admin' AND p."code" = 'organization.update'
ON CONFLICT ("role_id", "permission_id") DO NOTHING;
