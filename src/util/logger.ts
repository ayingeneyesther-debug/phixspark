export type LogLevel = "debug" | "info" | "warn" | "error";
export type LogSink = (level: LogLevel, line: string) => void;
export type LogMeta = Record<string, unknown>;

export interface Logger {
  debug(message: string, meta?: LogMeta): void;
  info(message: string, meta?: LogMeta): void;
  warn(message: string, meta?: LogMeta): void;
  error(message: string, meta?: LogMeta): void;
  /** Returns a logger that adds `context` (for example a jobId) to every line. */
  child(context: LogMeta): Logger;
}

const LEVEL_ORDER: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };
const SECRET_KEY_PATTERN = /key|secret|token|password|authorization/i;

const consoleSink: LogSink = (level, line) => {
  if (level === "warn" || level === "error") console.error(line);
  else console.log(line);
};

/** Masks values whose key name looks like a credential. */
export function redactMeta(meta: LogMeta): LogMeta {
  const out: LogMeta = {};
  for (const [key, value] of Object.entries(meta)) {
    out[key] = SECRET_KEY_PATTERN.test(key) ? "[redacted]" : value;
  }
  return out;
}

export function createLogger(
  minLevel: LogLevel,
  sink: LogSink = consoleSink,
  context: LogMeta = {},
): Logger {
  const write = (level: LogLevel, message: string, meta?: LogMeta): void => {
    if (LEVEL_ORDER[level] < LEVEL_ORDER[minLevel]) return;
    const merged = redactMeta({ ...context, ...meta });
    let suffix = "";
    if (Object.keys(merged).length > 0) {
      try {
        suffix = ` ${JSON.stringify(merged)}`;
      } catch {
        suffix = " [unserializable meta]";
      }
    }
    sink(level, `${new Date().toISOString()} ${level.toUpperCase().padEnd(5)} ${message}${suffix}`);
  };

  return {
    debug: (message, meta) => write("debug", message, meta),
    info: (message, meta) => write("info", message, meta),
    warn: (message, meta) => write("warn", message, meta),
    error: (message, meta) => write("error", message, meta),
    child: (extra) => createLogger(minLevel, sink, { ...context, ...extra }),
  };
}
