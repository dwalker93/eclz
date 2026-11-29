/**
 * Creates the first administrator of a new deployment. Run once, after the migrations and the seed:
 *
 *   DATABASE_URL=... ADMIN_EMAIL=owner@example.com ADMIN_PASSWORD='a long password' bun run create-admin
 *
 * Refuses when an administrator already exists. Staff accounts set up their authenticator app at the first sign-in.
 */
import { createDb } from "@workspace/db/client";
import { ServiceError, type Db } from "@workspace/domain";
import { createFirstAdmin } from "../src/bootstrap";

const url = process.env.DATABASE_URL;
const email = process.env.ADMIN_EMAIL;
const password = process.env.ADMIN_PASSWORD;
if (!url || !email || !password) {
  console.error("Set DATABASE_URL, ADMIN_EMAIL and ADMIN_PASSWORD.");
  process.exit(1);
}

const { db, client } = createDb(url);
try {
  const r = await createFirstAdmin(db as unknown as Db, { email, password });
  console.log(`Created the administrator ${r.email}. Sign in, then set up your authenticator app.`);
} catch (err) {
  if (err instanceof ServiceError) {
    console.error(err.message);
    process.exitCode = 1;
  } else {
    throw err;
  }
} finally {
  await client.end();
}
