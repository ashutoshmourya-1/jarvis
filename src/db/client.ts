import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { env } from "../config/env";

let dbInstance: Database.Database | null = null;

export function getDB(): Database.Database {
  if (dbInstance) return dbInstance;

  if (env.DB_PATH !== ":memory:") {
    const dir = path.dirname(env.DB_PATH);
    fs.mkdirSync(dir, { recursive: true });
  }

  dbInstance = new Database(env.DB_PATH);
  dbInstance.pragma("journal_mode = WAL");
  return dbInstance;
}

export function closeDB(): void {
  if (dbInstance) {
    dbInstance.close();
    dbInstance = null;
  }
}