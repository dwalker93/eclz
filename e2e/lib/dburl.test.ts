import { describe, expect, test } from "bun:test";
import { e2eDatabase } from "./dburl";

describe("the disposable database guard", () => {
  test("a name ending in _e2e is accepted whatever the connection options say", () => {
    expect(e2eDatabase("postgres://postgres@localhost:5433/eclz_e2e")?.name).toBe("eclz_e2e");
    expect(e2eDatabase("postgresql://u:p%40ss@db.example:5432/shop_e2e?sslmode=require&application_name=run")?.name).toBe("shop_e2e");
    // The name is decoded before it is judged: an encoded underscore is still the underscore.
    expect(e2eDatabase("postgres://h/eclz%5Fe2e")?.name).toBe("eclz_e2e");
  });

  test("the administrative URL keeps the host, credentials and options and only swaps the database", () => {
    expect(e2eDatabase("postgres://u:p@h:5433/eclz_e2e?sslmode=require")?.adminUrl).toBe("postgres://u:p@h:5433/postgres?sslmode=require");
  });

  test("options ending in _e2e cannot make another database pass", () => {
    expect(e2eDatabase("postgres://h/production?application_name=x_e2e")).toBeNull();
    expect(e2eDatabase("postgres://h/production?options=-c%20search_path=a_e2e")).toBeNull();
    expect(e2eDatabase("postgres://h/production#frag_e2e")).toBeNull();
  });

  test("an option that names a database is refused, since the driver would connect there instead", () => {
    for (const bad of ["database=production", "db=production", "dbname=production", "DataBase=production", "data%62ase=production", "application_name=run&database=eclz_e2e"])
      expect(e2eDatabase(`postgres://h/eclz_e2e?${bad}`)).toBeNull();
    expect(e2eDatabase("postgres://h/eclz_e2e?application_name=database")?.name).toBe("eclz_e2e");
  });

  test("other names, odd characters and non-postgres URLs are refused", () => {
    for (const bad of ["", "not a url", "postgres://h/", "postgres://h", "postgres://h/eclz_e2e_old", "postgres://h/e2e", "postgres://h/a-b_e2e", 'postgres://h/a%22b_e2e', "postgres://h/a%2Fb_e2e", "mysql://h/eclz_e2e", "http://h/eclz_e2e"])
      expect(e2eDatabase(bad)).toBeNull();
  });
});
