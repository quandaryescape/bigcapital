import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { BigcapitalApiError } from './bigcapital-client.js';

/** Wraps a tool body: JSON result as text, errors as tool errors (not crashes). */
export async function toolResult(maxChars: number, run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const value = await run();
    return { content: [{ type: 'text', text: truncate(typeof value === 'string' ? value : JSON.stringify(value), maxChars) }] };
  } catch (error) {
    const message =
      error instanceof BigcapitalApiError || error instanceof Error ? error.message : `Unexpected error: ${String(error)}`;
    return { isError: true, content: [{ type: 'text', text: message }] };
  }
}

export function truncate(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  return (
    text.slice(0, maxChars) +
    `\n...[truncated ${text.length - maxChars} characters. Narrow the request: shorter date range, filters, or a smaller page_size.]`
  );
}

/** Removes null/undefined/empty-string keys, recursively, to keep results compact. */
export function compact<T>(value: T): T {
  if (Array.isArray(value)) return value.map(compact) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (v === null || v === undefined || v === '') continue;
      out[key] = compact(v);
    }
    return out as T;
  }
  return value;
}

/** Picks the given keys from an object (missing keys are skipped). */
export function pick<T extends Record<string, any>>(obj: T, keys: string[]): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const key of keys) if (obj && key in obj) out[key] = obj[key];
  return out as Partial<T>;
}

export const today = () => new Date().toISOString().slice(0, 10);

export function daysAgo(days: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}
