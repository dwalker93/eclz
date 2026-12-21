import postgres from "postgres";

import { e2eDatabase } from "./dburl";

const url = process.env.DATABASE_URL ?? "postgres://postgres@localhost:5433/eclz_e2e";
if (!e2eDatabase(url)) throw new Error("The browser run only reads a database whose name ends in _e2e.");
export const sql = postgres(url, { max: 2, onnotice: () => undefined });
export const rows = async <T = Record<string, any>>(q: string, args: unknown[] = []): Promise<T[]> => (await sql.unsafe(q, args as never)) as unknown as T[];
export const first = async <T = Record<string, any>>(q: string, args: unknown[] = []): Promise<T | undefined> => (await rows<T>(q, args))[0];
