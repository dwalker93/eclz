/**
 * The disposable database a browser run may touch. The name is read from the URL's path, decoded, never matched against the whole string, so
 * `postgres://h/production?application_name=x_e2e` is not a `_e2e` database and connection options cannot make one look like it.
 */
export type E2eDatabase = { name: string; adminUrl: string };

export function e2eDatabase(raw: string): E2eDatabase | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== "postgres:" && u.protocol !== "postgresql:") return null;
  let name: string;
  try {
    name = decodeURIComponent(u.pathname.replace(/^\//, ""));
  } catch {
    return null;
  }
  // Letters, digits and underscores only, so the name can be quoted as an identifier without any further escaping.
  if (!/^[A-Za-z0-9_]+$/.test(name) || !name.endsWith("_e2e")) return null;
  // The driver passes query options on to the server as connection settings, so `?database=` connects somewhere other than the path says. Refuse any
  // spelling of an option that names a database; harmless ones (application_name, sslmode) stay.
  for (const key of u.searchParams.keys()) if (["database", "db", "dbname"].includes(key.toLowerCase())) return null;
  const admin = new URL(raw);
  admin.pathname = "/postgres";
  return { name, adminUrl: admin.toString() };
}
