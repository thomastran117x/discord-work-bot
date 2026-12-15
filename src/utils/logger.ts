import { AsyncLocalStorage } from "node:async_hooks";

type LogContext = { runId?: string; mode?: string; source?: string; requestCounter?: { count: number } };
const context = new AsyncLocalStorage<LogContext>();

export function withLogContext<T>(fields: LogContext, fn: () => T): T {
  return context.run({ ...context.getStore(), ...fields }, fn);
}

export function nextSourceRequestNumber(): number | undefined {
  const counter = context.getStore()?.requestCounter;
  return counter ? ++counter.count : undefined;
}

export function log(level: "info" | "warn" | "error", event: string, fields: Record<string, unknown> = {}) {
  const { requestCounter: _counter, ...scope } = context.getStore() ?? {};
  const line = JSON.stringify({ ...fields, ...scope, time: new Date().toISOString(), level, event, service: "discord-work-bot", schemaVersion: 1 });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}
