import { PrismaPg } from "@prisma/adapter-pg";
import pg from "pg";
import { PrismaClient } from "../generated/prisma/client.ts";

let database: { client: PrismaClient; pool: pg.Pool } | undefined;

export function tradingDatabase() {
  if (!database) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is missing.");
    const pool = new pg.Pool({ connectionString, max: 8, connectionTimeoutMillis: 4_000, statement_timeout: 10_000 });
    const adapter = new PrismaPg(pool, { disposeExternalPool: true });
    database = { pool, client: new PrismaClient({ adapter }) };
  }
  return database;
}

export async function disconnectTradingDatabase() {
  if (!database) return;
  const { client, pool } = database;
  database = undefined;
  await client.$disconnect();
  if (!pool.ending) await pool.end();
}
