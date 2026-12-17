import { env } from "../config/env";

const LEVELS = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
} as const;

type LogLevel = keyof typeof LEVELS;

function shouldLog(level: LogLevel): boolean {
  return LEVELS[level] >= LEVELS[env.LOG_LEVEL];
}

function format(level: LogLevel, message: string): string {
  const ts = new Date().toISOString();
  return `[${ts}] [${level.toUpperCase()}] ${message}`;
}

export const logger = {
  debug: (msg: string, meta?: unknown) => {
    if (shouldLog("debug")) console.debug(format("debug", msg), meta ?? "");
  },
  info: (msg: string, meta?: unknown) => {
    if (shouldLog("info")) console.log(format("info", msg), meta ?? "");
  },
  warn: (msg: string, meta?: unknown) => {
    if (shouldLog("warn")) console.warn(format("warn", msg), meta ?? "");
  },
  error: (msg: string, meta?: unknown) => {
    if (shouldLog("error")) console.error(format("error", msg), meta ?? "");
  },
};