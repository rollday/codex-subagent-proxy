import { appendFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';

let ready: Promise<void> | null = null;

function ensureDir(dir: string): Promise<void> {
  ready ??= mkdir(dir, { recursive: true }).then(() => undefined);
  return ready;
}

export type Logger = {
  info: (msg: string, extra?: Record<string, unknown>) => void;
  warn: (msg: string, extra?: Record<string, unknown>) => void;
  error: (msg: string, extra?: Record<string, unknown>) => void;
};

export function createLogger(dir: string): Logger {
  const file = join(dir, 'proxy.jsonl');

  const write = (level: string, msg: string, extra?: Record<string, unknown>) => {
    const line = JSON.stringify({
      ts: new Date().toISOString(),
      level,
      msg,
      ...(extra ?? {}),
    });
    process.stdout.write(`${line}\n`);
    void ensureDir(dir)
      .then(() => appendFile(file, `${line}\n`, 'utf8'))
      .catch(() => {
        /* logging must never break proxying */
      });
  };

  return {
    info: (msg, extra) => write('info', msg, extra),
    warn: (msg, extra) => write('warn', msg, extra),
    error: (msg, extra) => write('error', msg, extra),
  };
}
