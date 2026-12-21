/** Used by run.sh. Kept apart from dburl.ts so Playwright, which loads that file as CommonJS, never sees `import.meta`. */
import { e2eDatabase } from "./dburl";

const found = e2eDatabase(process.argv[2] ?? "");
if (!found) {
  console.error("Refusing: DATABASE_URL must name a database whose name ends in _e2e.");
  process.exit(1);
}
console.log(`${found.name} ${found.adminUrl}`);
