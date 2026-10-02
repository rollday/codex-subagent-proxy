import type { ContentPart, InputItem, RequestBody, RewriteResult, RewriteStats } from './types.ts';

/**
 * True when the raw body text cannot possibly need a rewrite, so the proxy can
 * forward the bytes untouched (no parse, no re-serialize).
 */
export function mayNeedRewrite(rawBody: string): boolean {
  return rawBody.includes('encrypted_content');
}

function rewriteContent(content: unknown): { content: unknown; changed: number } {
  if (!Array.isArray(content)) return { content, changed: 0 };

  let changed = 0;
  const next = content.map((part: unknown) => {
    if (
      part !== null &&
      typeof part === 'object' &&
      (part as ContentPart).type === 'encrypted_content' &&
      typeof (part as ContentPart).encrypted_content === 'string'
    ) {
      changed += 1;
      return { type: 'input_text', text: (part as ContentPart).encrypted_content };
    }
    return part;
  });

  return { content: next, changed };
}

/**
 * Convert every `encrypted_content` part inside `agent_message` items into an
 * `input_text` part, so that providers which drop the encrypted field still
 * deliver the payload.
 *
 * Deliberately narrow:
 *  - only touches items whose `type` is exactly `agent_message`
 *  - only converts parts whose `type` is exactly `encrypted_content`
 *  - leaves every other field, item and ordering untouched
 *  - returns the original object when nothing matched
 */
export function rewriteAgentMessages(body: RequestBody): RewriteResult {
  const stats: RewriteStats = { partsRewritten: 0, itemsTouched: 0 };

  const input = body.input;
  if (!Array.isArray(input)) return { body, stats };

  for (const item of input as InputItem[]) {
    if (item === null || typeof item !== 'object') continue;
    if (item.type !== 'agent_message') continue;

    const { content, changed } = rewriteContent(item.content);
    if (changed > 0) {
      item.content = content;
      stats.partsRewritten += changed;
      stats.itemsTouched += 1;
    }
  }

  return { body, stats };
}
