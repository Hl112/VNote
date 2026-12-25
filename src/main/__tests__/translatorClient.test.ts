import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

const tempDir = mkdtempSync(join(tmpdir(), 'vnote-translator-test-'));

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => tempDir,
    getAppPath: () => process.cwd()
  },
  safeStorage: {
    isEncryptionAvailable: () => false,
    encryptString: () => Buffer.alloc(0),
    decryptString: () => ''
  }
}));

import type { AppPreferences } from '../../shared/types';
import { DEFAULT_PREFERENCES } from '../settings';
import {
  buildTranslatorConfig,
  createTranslatorClient,
  testTranslator,
  validateTranslatorConfig
} from '../realtime/translatorClient';

interface CapturedRequest {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

interface MockServer {
  port: number;
  baseUrl: string;
  requests: CapturedRequest[];
  setResponder: (fn: (req: CapturedRequest, res: ServerResponse) => void) => void;
  close: () => Promise<void>;
}

const servers: MockServer[] = [];

async function startHttpServer(): Promise<MockServer> {
  let responder: (req: CapturedRequest, res: ServerResponse) => void = (_req, res) => {
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'not mocked' } }));
  };
  const requests: CapturedRequest[] = [];
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}') as Record<string, unknown>;
      } catch {
        body = {};
      }
      const captured: CapturedRequest = {
        method: req.method ?? '',
        url: req.url ?? '',
        headers: req.headers,
        body
      };
      requests.push(captured);
      responder(captured, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const mock: MockServer = {
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    requests,
    setResponder: (fn) => {
      responder = fn;
    },
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  };
  servers.push(mock);
  return mock;
}

afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});

function prefs(overrides: Partial<AppPreferences> = {}): AppPreferences {
  return { ...DEFAULT_PREFERENCES, ...overrides };
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function openAiReply(content: string) {
  return {
    id: 'chatcmpl-1',
    object: 'chat.completion',
    created: 0,
    model: 'mock',
    choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }]
  };
}

function anthropicReply(text: string) {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'mock',
    content: [{ type: 'text', text }],
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 5, output_tokens: 3 }
  };
}

describe('translator config resolution', () => {
  it('resolves local and cloud configs independently and validates them', () => {
    const local = buildTranslatorConfig({ source: 'local', localBaseUrl: 'http://localhost:11434/v1', localModel: 'translategemma:12b' }, prefs());
    expect(local).toMatchObject({
      source: 'local',
      protocol: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      model: 'translategemma:12b',
      apiKey: null,
      local: true,
      official: false
    });
    expect(validateTranslatorConfig(local)).toBeNull();

    const openaiCloud = buildTranslatorConfig(
      {
        source: 'cloud',
        cloudProtocol: 'openai',
        cloudBaseUrl: 'https://api.openai.com/v1',
        cloudModel: 'gpt-4.1-mini'
      },
      prefs()
    );
    expect(openaiCloud.official).toBe(true);
    expect(validateTranslatorConfig(openaiCloud)).toMatch(/OpenAI chính thức cần khóa/);
    expect(validateTranslatorConfig({ ...openaiCloud, apiKey: 'sk-test' })).toBeNull();

    const anthropicCloud = buildTranslatorConfig(
      {
        source: 'cloud',
        cloudProtocol: 'anthropic',
        cloudBaseUrl: 'https://api.anthropic.com',
        cloudModel: 'claude-haiku-4-5',
        cloudApiKey: 'sk-ant-test'
      },
      prefs()
    );
    expect(anthropicCloud).toMatchObject({
      source: 'cloud',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com',
      apiKey: 'sk-ant-test',
      official: true,
      local: false
    });
    const customAnthropic = { ...anthropicCloud, baseUrl: 'https://gateway.example.com', apiKey: null, official: false };
    expect(validateTranslatorConfig(customAnthropic)).toBeNull();

    expect(validateTranslatorConfig({ ...local, baseUrl: 'not-a-url' })).toMatch(/Base URL/);
    expect(validateTranslatorConfig({ ...local, model: '' })).toMatch(/model/);
  });

  it('falls back to stored app prefs when a form field is omitted', () => {
    const cfg = buildTranslatorConfig(
      { source: 'cloud' },
      prefs({
        translatorCloudProtocol: 'anthropic',
        translatorCloudBaseUrl: 'https://api.anthropic.com',
        translatorCloudModel: 'claude-sonnet-5-6',
        translatorPrompt: 'generic'
      })
    );
    expect(cfg).toMatchObject({ source: 'cloud', protocol: 'anthropic', model: 'claude-sonnet-5-6', promptProfile: 'generic' });
  });
});

describe('OpenAI-compatible translator client', () => {
  it('uses the TranslateGemma template (no system message) for local translategemma models', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) => sendJson(res, 200, openAiReply('Xin chào')));

    const cfg = buildTranslatorConfig(
      { source: 'local', localBaseUrl: `${server.baseUrl}/v1`, localModel: 'translategemma:12b', promptProfile: 'auto' },
      prefs()
    );
    const client = createTranslatorClient(cfg);
    const out = await client.translate('Hello', 'en', 'vi');
    expect(out).toBe('Xin chào');

    expect(server.requests).toHaveLength(1);
    const req = server.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/chat/completions');
    expect(req.headers.authorization).toBe('Bearer not-needed');
    expect(req.body.model).toBe('translategemma:12b');
    expect(req.body.temperature).toBe(0);
    const messages = req.body.messages as { role: string; content: string }[];
    expect(messages).toHaveLength(1);
    expect(messages[0].role).toBe('user');
    expect(messages[0].content).toContain('English (en) to Vietnamese (vi) translator');
    expect(messages[0].content.endsWith(':\n\n\nHello')).toBe(true);
    expect(req.body.response_format).toBeUndefined();
  });

  it('uses a system + user prompt for generic models and omits temperature for cloud endpoints', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) => sendJson(res, 200, openAiReply('Xin chào mọi người')));

    const cfg = buildTranslatorConfig(
      {
        source: 'cloud',
        cloudProtocol: 'openai',
        cloudBaseUrl: `${server.baseUrl}/v1`,
        cloudModel: 'gpt-4.1-mini',
        cloudApiKey: 'sk-cloud-test',
        promptProfile: 'auto'
      },
      prefs()
    );
    const client = createTranslatorClient(cfg);
    expect(await client.translate('Hello everyone', 'en', 'vi')).toBe('Xin chào mọi người');

    const req = server.requests[0];
    expect(req.headers.authorization).toBe('Bearer sk-cloud-test');
    expect(req.body.temperature).toBeUndefined();
    const messages = req.body.messages as { role: string; content: string }[];
    expect(messages[0].role).toBe('system');
    expect(messages[0].content).toMatch(/translator/i);
    expect(messages[1]).toEqual({ role: 'user', content: 'Hello everyone' });
  });

  it('test() translates a short greeting and reports failures readably', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) => sendJson(res, 200, openAiReply('Chào bạn')));

    const ok = await testTranslator({
      source: 'local',
      localBaseUrl: `${server.baseUrl}/v1`,
      localModel: 'qwen3:8b'
    });
    expect(ok.ok).toBe(true);
    expect(ok.message).toContain('Chào bạn');
    expect((server.requests[0].body.messages as { content: string }[]).at(-1)!.content).toBe('Hello');

    server.setResponder((_req, res) => sendJson(res, 401, { error: { message: 'bad key', type: 'invalid_request_error' } }));
    const bad = await testTranslator({
      source: 'local',
      localBaseUrl: `${server.baseUrl}/v1`,
      localModel: 'qwen3:8b'
    });
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/401/);
  });

  it('reports 404 model errors clearly without retrying', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) => sendJson(res, 404, { error: { message: 'model not found', type: 'invalid_request_error' } }));
    const cfg = buildTranslatorConfig(
      { source: 'local', localBaseUrl: `${server.baseUrl}/v1`, localModel: 'missing-model' },
      prefs()
    );
    const client = createTranslatorClient(cfg);
    await expect(client.translate('Hello', 'en', 'vi')).rejects.toThrow(/404/);
    expect(server.requests).toHaveLength(1);
  });
});

describe('Anthropic-compatible translator client', () => {
  it('calls /v1/messages with x-api-key, max_tokens, no thinking/temperature, and reads text blocks', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) => sendJson(res, 200, anthropicReply('Xin chào')));

    const cfg = buildTranslatorConfig(
      {
        source: 'cloud',
        cloudProtocol: 'anthropic',
        cloudBaseUrl: server.baseUrl,
        cloudModel: 'claude-haiku-4-5',
        cloudApiKey: 'sk-ant-test',
        promptProfile: 'auto'
      },
      prefs()
    );
    expect(cfg.official).toBe(false);
    const client = createTranslatorClient(cfg);
    expect(await client.translate('Hello', 'en', 'vi')).toBe('Xin chào');

    const req = server.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/messages');
    expect(req.headers['x-api-key']).toBe('sk-ant-test');
    expect(req.body.model).toBe('claude-haiku-4-5');
    expect(req.body.max_tokens).toBe(1024);
    expect(req.body.thinking).toBeUndefined();
    expect(req.body.temperature).toBeUndefined();
    expect(req.body.fallbacks).toBeUndefined();
    const messages = req.body.messages as { role: string; content: string }[];
    expect(messages).toHaveLength(1);
    expect(messages[0]).toEqual({ role: 'user', content: 'Hello' });
    expect(typeof req.body.system).toBe('string');
    expect(String(req.body.system)).toMatch(/Vietnamese/);
    expect(String(req.body.system)).toMatch(/English/);
  });

  it('uses the TranslateGemma prompt as a single user message without a system field', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) => sendJson(res, 200, anthropicReply('Xin chào')));

    const cfg = buildTranslatorConfig(
      {
        source: 'cloud',
        cloudProtocol: 'anthropic',
        cloudBaseUrl: server.baseUrl,
        cloudModel: 'my-translategemma-gateway',
        cloudApiKey: 'sk-ant-test',
        promptProfile: 'translategemma'
      },
      prefs()
    );
    const client = createTranslatorClient(cfg);
    expect(await client.translate('Hello', 'en', 'vi')).toBe('Xin chào');
    const req = server.requests[0];
    expect(req.body.system).toBeUndefined();
    const messages = req.body.messages as { role: string; content: string }[];
    expect(messages[0].content).toContain('English (en) to Vietnamese (vi) translator');
    expect(messages[0].content.endsWith(':\n\n\nHello')).toBe(true);
  });

  it('maps Anthropic 401 errors to a clear Vietnamese message', async () => {
    const server = await startHttpServer();
    server.setResponder((_req, res) =>
      sendJson(res, 401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } })
    );
    const cfg = buildTranslatorConfig(
      {
        source: 'cloud',
        cloudProtocol: 'anthropic',
        cloudBaseUrl: server.baseUrl,
        cloudModel: 'claude-haiku-4-5',
        cloudApiKey: 'sk-ant-wrong'
      },
      prefs()
    );
    const client = createTranslatorClient(cfg);
    await expect(client.translate('Hello', 'en', 'vi')).rejects.toThrow(/401/);
    expect(server.requests).toHaveLength(1);
  });
});
