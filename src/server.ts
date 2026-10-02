import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { request as httpRequest } from 'node:http';
import { writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { loadConfig } from './config.ts';
import { createLogger } from './log.ts';
import { mayNeedRewrite, rewriteAgentMessages } from './rewrite.ts';
import type { RequestBody } from './types.ts';

const config = loadConfig();
const log = createLogger(config.logDir);

/** Headers that must not be forwarded verbatim. */
const HOP_BY_HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
  'content-length',
]);

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > config.maxBodyBytes) {
        reject(new Error(`request body exceeds ${config.maxBodyBytes} bytes`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function upstreamTarget(path: string): { url: URL; transport: typeof httpsRequest } {
  const base = new URL(config.upstreamBase);
  const url = new URL(path, base);
  const transport = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return { url, transport };
}

async function dumpBody(dir: string, name: string, data: string): Promise<void> {
  if (!config.dumpRewritten) return;
  try {
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, `${name}.json`), data, 'utf8');
  } catch (err) {
    log.warn('dump failed', { err: String(err) });
  }
}

function forward(
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  body: Buffer,
): void {
  const { url, transport } = upstreamTarget(path);
  const headers: Record<string, string | string[]> = {};

  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (HOP_BY_HOP.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  headers['content-length'] = String(body.length);

  const upstream = transport(
    {
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (url.protocol === 'https:' ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: req.method,
      headers,
    },
    (upRes) => {
      res.writeHead(upRes.statusCode ?? 502, upRes.headers);
      upRes.pipe(res);
    },
  );

  upstream.on('error', (err) => {
    log.error('upstream error', { err: String(err), path });
    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: `proxy upstream error: ${String(err)}` } }));
    } else {
      res.end();
    }
  });

  // If the client goes away, stop talking to upstream.
  res.on('close', () => {
    if (!res.writableEnded) upstream.destroy();
  });

  upstream.end(body);
}

const server = createServer(async (req, res) => {
  const id = randomUUID().slice(0, 8);
  const started = Date.now();
  const path = req.url ?? '/';

  try {
    if (req.method === 'GET' && path === '/__health') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, upstream: config.upstreamBase, pid: process.pid }));
      return;
    }

    const raw = await readBody(req);
    const text = raw.toString('utf8');

    let outbound = raw;
    let rewritten = 0;

    if (path.endsWith(config.pathSuffix) && mayNeedRewrite(text)) {
      try {
        const parsed = JSON.parse(text) as RequestBody;
        const result = rewriteAgentMessages(parsed);
        if (result.stats.partsRewritten > 0) {
          outbound = Buffer.from(JSON.stringify(parsed), 'utf8');
          rewritten = result.stats.partsRewritten;
          await dumpBody(config.dumpDir, `${id}-rewritten`, outbound.toString('utf8'));
        }
      } catch (err) {
        // Fail open: forward the original bytes untouched.
        log.warn('rewrite skipped, forwarding original', { id, err: String(err), path });
      }
    }

    log.info('proxied', {
      id,
      method: req.method,
      path,
      inBytes: raw.length,
      outBytes: outbound.length,
      rewritten,
      ms: Date.now() - started,
    });

    forward(req, res, path, outbound);
  } catch (err) {
    log.error('request failed', { id, err: String(err), path });
    if (!res.headersSent) {
      res.writeHead(400, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(err) } }));
    } else {
      res.end();
    }
  }
});

server.listen(config.port, config.host, () => {
  log.info('listening', {
    host: config.host,
    port: config.port,
    upstream: config.upstreamBase,
    pathSuffix: config.pathSuffix,
  });
});

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    log.info('shutting down', { signal });
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
