import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayNeedRewrite, rewriteAgentMessages } from '../src/rewrite.ts';
import type { RequestBody } from '../src/types.ts';

const MARK = 'PROBE-MARK-9K3M7QZ2';

/** Mirrors the exact shape captured from the wire (see docs, section 2.1). */
function capturedBody(): RequestBody {
  return {
    model: 'deepseek-flash',
    input: [
      { type: 'message', role: 'developer', content: [{ type: 'input_text', text: 'sys' }] },
      {
        type: 'agent_message',
        id: 'amsg_01a0fb99-2e9a-74e3-855a-1a1d82b0ccd4',
        author: '/root',
        recipient: '/root/probe_run',
        content: [
          {
            type: 'input_text',
            text: 'Message Type: NEW_TASK\nTask name: /root/probe_run\nSender: /root\nPayload:\n',
          },
          { type: 'encrypted_content', encrypted_content: MARK },
        ],
      },
    ],
  };
}

test('mayNeedRewrite is a cheap gate', () => {
  assert.equal(mayNeedRewrite(JSON.stringify(capturedBody())), true);
  assert.equal(mayNeedRewrite('{"input":[]}'), false);
});

test('converts encrypted_content into input_text inside agent_message', () => {
  const body = capturedBody();
  const { stats } = rewriteAgentMessages(body);

  assert.equal(stats.partsRewritten, 1);
  assert.equal(stats.itemsTouched, 1);

  const item = (body.input as any[])[1];
  assert.deepEqual(item.content[1], { type: 'input_text', text: MARK });
  // envelope text is untouched
  assert.equal(item.content[0].type, 'input_text');
  assert.ok(String(item.content[0].text).startsWith('Message Type: NEW_TASK'));
  // identity fields preserved
  assert.equal(item.id, 'amsg_01a0fb99-2e9a-74e3-855a-1a1d82b0ccd4');
  assert.equal(item.recipient, '/root/probe_run');
});

test('payload survives serialization', () => {
  const body = capturedBody();
  rewriteAgentMessages(body);
  const round = JSON.parse(JSON.stringify(body));
  assert.ok(JSON.stringify(round).includes(MARK));
  assert.equal(JSON.stringify(round).includes('encrypted_content'), false);
});

test('leaves unrelated items alone', () => {
  const body = capturedBody();
  rewriteAgentMessages(body);
  const first = (body.input as any[])[0];
  assert.equal(first.type, 'message');
  assert.deepEqual(first.content, [{ type: 'input_text', text: 'sys' }]);
});

test('does not touch encrypted_content outside agent_message', () => {
  const body: RequestBody = {
    input: [
      { type: 'message', role: 'user', content: [{ type: 'encrypted_content', encrypted_content: 'x' }] },
      { type: 'reasoning', content: [{ type: 'encrypted_content', encrypted_content: 'y' }] },
    ],
  };
  const { stats } = rewriteAgentMessages(body);
  assert.equal(stats.partsRewritten, 0);
  assert.equal((body.input as any[])[0].content[0].type, 'encrypted_content');
  assert.equal((body.input as any[])[1].content[0].type, 'encrypted_content');
});

test('is idempotent', () => {
  const body = capturedBody();
  rewriteAgentMessages(body);
  const second = rewriteAgentMessages(body);
  assert.equal(second.stats.partsRewritten, 0);
});

test('tolerates malformed input', () => {
  assert.equal(rewriteAgentMessages({}).stats.partsRewritten, 0);
  assert.equal(rewriteAgentMessages({ input: 'nope' } as RequestBody).stats.partsRewritten, 0);
  assert.equal(
    rewriteAgentMessages({ input: [null, 42, 'x', { type: 'agent_message' }] } as RequestBody).stats.partsRewritten,
    0,
  );
});

test('handles multiple agent messages and parts', () => {
  const body: RequestBody = {
    input: [
      { type: 'agent_message', content: [{ type: 'encrypted_content', encrypted_content: 'a' }] },
      { type: 'agent_message', content: [{ type: 'encrypted_content', encrypted_content: 'b' }, { type: 'encrypted_content', encrypted_content: 'c' }] },
    ],
  };
  const { stats } = rewriteAgentMessages(body);
  assert.equal(stats.partsRewritten, 3);
  assert.equal(stats.itemsTouched, 2);
});
