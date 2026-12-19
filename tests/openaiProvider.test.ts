// @vitest-environment node
// Exercise the real SDK against a local fetch stub; no provider credentials required.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenAIProvider } from '@/lib/llm/providers/openaiProvider';
import { DEFAULT_SETTINGS } from '@/lib/config/settings';

const config = {
  ...DEFAULT_SETTINGS.llm,
  provider: 'openai' as const,
  apiKey: 'test-key-for-local-sdk',
  baseUrl: 'https://api.example.com/v1',
  model: 'test-model',
};
const messages = [{ role: 'user' as const, content: 'Hello' }];

afterEach(() => vi.unstubAllGlobals());

describe('OpenAI SDK integration', () => {
  it('sends a non-streaming request and extracts the reply', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: 'Hello back' } }] }), {
      headers: { 'content-type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetcher);
    expect(await new OpenAIProvider().complete(messages, config)).toBe('Hello back');
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(String(url)).toBe('https://api.example.com/v1/chat/completions');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'test-model', messages, max_tokens: config.maxTokens });
  });

  it('yields content from streamed chat-completion events', async () => {
    const events = 'data: {"choices":[{"delta":{"content":"Hello"}}]}\n\ndata: {"choices":[{"delta":{"content":" back"}}]}\n\ndata: [DONE]\n\n';
    const fetcher = vi.fn(async () => new Response(events, { headers: { 'content-type': 'text/event-stream' } }));
    vi.stubGlobal('fetch', fetcher);
    const chunks: string[] = [];
    for await (const chunk of new OpenAIProvider().streamChat(messages, config)) chunks.push(chunk);
    expect(chunks).toEqual(['Hello', ' back']);
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.redirect).toBe('error');
    expect(JSON.parse(init.body as string)).toMatchObject({ model: 'test-model', messages, stream: true });
  });
});
