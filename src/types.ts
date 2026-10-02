/**
 * Minimal structural types for the subset of the Responses API request body
 * that this proxy inspects. Everything is optional on purpose: the proxy must
 * tolerate bodies it does not understand and forward them untouched.
 */

export type ContentPart = {
  type?: string;
  text?: string;
  encrypted_content?: string;
  [key: string]: unknown;
};

export type InputItem = {
  type?: string;
  content?: unknown;
  [key: string]: unknown;
};

export type RequestBody = {
  input?: unknown;
  [key: string]: unknown;
};

export type RewriteStats = {
  /** Number of `encrypted_content` parts converted to `input_text`. */
  partsRewritten: number;
  /** Number of `agent_message` items touched. */
  itemsTouched: number;
};

export type RewriteResult = {
  body: RequestBody;
  stats: RewriteStats;
};
