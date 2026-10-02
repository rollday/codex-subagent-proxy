export type ProxyConfig = {
  port: number;
  host: string;
  upstreamBase: string;
  /** Optional: only rewrite when the request path ends with this suffix. */
  pathSuffix: string;
  maxBodyBytes: number;
  logDir: string;
  dumpDir: string;
  /** When true, bodies containing a rewrite hit are written to disk for audit. */
  dumpRewritten: boolean;
};

function envInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is required, for example UPSTREAM_BASE=https://api.example.com. ` +
        'This proxy intentionally ships without a built-in upstream default.',
    );
  }
  return value;
}

export function loadConfig(): ProxyConfig {
  const upstream = requireEnv('UPSTREAM_BASE');
  return {
    port: envInt('PROXY_PORT', 8787),
    host: process.env.PROXY_HOST ?? '127.0.0.1',
    upstreamBase: upstream.replace(/\/+$/, ''),
    pathSuffix: process.env.PROXY_PATH_SUFFIX ?? '/v1/responses',
    maxBodyBytes: envInt('PROXY_MAX_BODY_BYTES', 64 * 1024 * 1024),
    logDir: process.env.PROXY_LOG_DIR ?? 'logs',
    dumpDir: process.env.PROXY_DUMP_DIR ?? 'dumps',
    dumpRewritten: process.env.PROXY_DUMP_REWRITTEN === '1',
  };
}
