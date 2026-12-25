import type { IncomingMessage } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocketServer, type WebSocket } from 'ws';
import type { SttEvent } from '../../shared/types';
import { LocalAsrError, LocalAsrManager, resolveEngineSocketUrl } from '../realtime/localAsrManager';
import {
  OpenAiSttSession,
  buildOpenAiSttUrl,
  delayForEndpointMode
} from '../realtime/openaiSttManager';
import { TranslationPipeline } from '../realtime/translationPipeline';
import type { TranslatorClient } from '../realtime/translatorClient';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 2500): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error('waitFor timed out');
}

function makeTranslator(): TranslatorClient {
  return {
    label: 'Fake',
    translate: async (text, _source, target) => `[${target}] ${text}`,
    test: async () => ({ ok: true, message: 'ok' })
  };
}

function collect() {
  const events: SttEvent[] = [];
  return {
    events,
    emit: (ev: SttEvent) => events.push(ev),
    updates: () => events.filter((e): e is Extract<SttEvent, { type: 'update' }> => e.type === 'update'),
    commits: () => events.filter((e): e is Extract<SttEvent, { type: 'commit' }> => e.type === 'commit'),
    statuses: () => events.filter((e): e is Extract<SttEvent, { type: 'status' }> => e.type === 'status')
  };
}

function pcmTone(samples: number, amplitude: number, rate = 16000, hz = 440): Uint8Array {
  const bytes = new Uint8Array(samples * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples; i++) {
    view.setInt16(i * 2, Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * amplitude), true);
  }
  return bytes;
}

interface TestServer {
  wss: WebSocketServer;
  port: number;
  baseUrl: string;
  close: () => Promise<void>;
}

const servers: TestServer[] = [];

async function startWsServer(onConnection: (ws: WebSocket, req: IncomingMessage) => void): Promise<TestServer> {
  const wss = new WebSocketServer({ host: '127.0.0.1', port: 0 });
  await new Promise<void>((resolve) => wss.once('listening', resolve));
  const address = wss.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  wss.on('connection', onConnection);
  const server: TestServer = {
    wss,
    port,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  };
  servers.push(server);
  return server;
}

afterEach(async () => {
  while (servers.length > 0) {
    const server = servers.pop()!;
    await server.close();
  }
});

describe('OpenAI-compatible STT URL & delay mapping', () => {
  it('builds the OpenAI Realtime transcription URL without putting the model in the query', () => {
    expect(buildOpenAiSttUrl('openai', 'https://api.openai.com/v1', 'gpt-live-transcribe')).toBe(
      'wss://api.openai.com/v1/realtime?intent=transcription'
    );
    expect(buildOpenAiSttUrl('openai', 'https://api.openai.com/v1/', 'gpt-live-transcribe')).toBe(
      'wss://api.openai.com/v1/realtime?intent=transcription'
    );
  });

  it('includes the model in the query for compatible servers and converts http to ws', () => {
    const url = buildOpenAiSttUrl('openai-compatible', 'http://localhost:8000/v1', 'Systran/faster-whisper-large-v3');
    expect(url).toBe('ws://localhost:8000/v1/realtime?intent=transcription&model=Systran%2Ffaster-whisper-large-v3');
  });

  it('maps endpoint modes to OpenAI transcription delay hints', () => {
    expect(delayForEndpointMode('fast')).toBe('minimal');
    expect(delayForEndpointMode('balanced')).toBe('low');
    expect(delayForEndpointMode('accurate')).toBe('medium');
  });
});

describe('OpenAiSttSession (profile: openai)', () => {
  it('sends the nested session.update, appends resampled base64 audio, commits, and translates finals', async () => {
    const requests: IncomingMessage[] = [];
    const messages: Record<string, unknown>[] = [];
    let socket: WebSocket | null = null;
    const server = await startWsServer((ws, req) => {
      socket = ws;
      requests.push(req);
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        messages.push(msg);
        if (msg.type === 'input_audio_buffer.commit') {
          ws.send(
            JSON.stringify({
              type: 'conversation.item.input_audio_transcription.completed',
              item_id: 'item-final',
              transcript: 'Thank you for joining.'
            })
          );
        }
      });
      ws.send(JSON.stringify({ type: 'session.created' }));
    });

    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'openai-stt',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    const session = new OpenAiSttSession({
      channelId: 'system',
      channel: 'system',
      profile: 'openai',
      baseUrl: server.baseUrl,
      apiKey: 'sk-test-key',
      model: 'gpt-live-transcribe',
      endpointMode: 'balanced',
      glossary: ['Northwind', 'checkout'],
      contextText: 'Launch review meeting',
      pipeline,
      emit: c.emit
    });

    await session.connect();
    expect(c.statuses().some((s) => s.status === 'live')).toBe(true);

    await waitFor(() => messages.some((m) => m.type === 'session.update'));
    expect(requests[0].url).toContain('/v1/realtime?intent=transcription');
    expect(requests[0].url).not.toContain('model=');
    expect(requests[0].headers.authorization).toBe('Bearer sk-test-key');

    const update = messages.find((m) => m.type === 'session.update')!;
    expect(update).toMatchObject({
      type: 'session.update',
      session: {
        type: 'transcription',
        audio: {
          input: {
            format: { type: 'audio/pcm', rate: 24000 },
            transcription: {
              model: 'gpt-live-transcribe',
              prompt: 'Launch review meeting',
              keywords: ['Northwind', 'checkout'],
              languages: ['vi', 'en'],
              delay: 'low'
            },
            turn_detection: null
          }
        }
      }
    });

    // Three 50 ms loud frames → 150 ms speech → ~7200 bytes at 24 kHz → one append message.
    session.sendAudio(pcmTone(800, 12000));
    session.sendAudio(pcmTone(800, 12000));
    session.sendAudio(pcmTone(800, 12000));
    await waitFor(() => messages.some((m) => m.type === 'input_audio_buffer.append'));
    const append = messages.find((m) => m.type === 'input_audio_buffer.append')!;
    const appendBytes = Buffer.from(String(append.audio), 'base64').byteLength;
    expect(appendBytes).toBeGreaterThanOrEqual(7100);
    expect(appendBytes).toBeLessThanOrEqual(7200);

    socket!.send(
      JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item-1', delta: 'Thank you' })
    );
    socket!.send(
      JSON.stringify({ type: 'conversation.item.input_audio_transcription.delta', item_id: 'item-1', delta: ' for joining.' })
    );
    await waitFor(() => c.updates().some((u) => u.turn.original === 'Thank you for joining.'));
    expect(c.updates().at(-1)!.turn.translation).toBe('');

    socket!.send(
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.completed',
        item_id: 'item-1',
        transcript: 'Thank you for joining.'
      })
    );
    await waitFor(() => c.commits().length >= 1);
    const turn = c.commits()[0].turn;
    expect(turn.original).toBe('Thank you for joining.');
    expect(turn.translation).toBe('[vi] Thank you for joining.');
    expect(turn.sourceLang).toBe('en');
    expect(turn.targetLang).toBe('vi');

    const finishStart = Date.now();
    await session.finish();
    expect(Date.now() - finishStart).toBeLessThan(1800);
    expect(messages.some((m) => m.type === 'input_audio_buffer.commit')).toBe(true);
  });

  it('does not send an empty commit when no audio was sent', async () => {
    const messages: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as Record<string, unknown>));
    });
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'mic',
      channel: 'mic',
      provider: 'openai-stt',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    const session = new OpenAiSttSession({
      channelId: 'mic',
      channel: 'mic',
      profile: 'openai',
      baseUrl: server.baseUrl,
      apiKey: null,
      model: 'gpt-live-transcribe',
      endpointMode: 'fast',
      glossary: [],
      contextText: '',
      pipeline,
      emit: c.emit
    });
    await session.connect();
    await waitFor(() => messages.some((m) => m.type === 'session.update'));
    await session.finish();
    expect(messages.some((m) => m.type === 'input_audio_buffer.commit')).toBe(false);
  });
});

describe('OpenAiSttSession (profile: openai-compatible)', () => {
  it('puts the model in the URL, sends the flat session.update, and never commits manually', async () => {
    const requests: IncomingMessage[] = [];
    const messages: Record<string, unknown>[] = [];
    let socket: WebSocket | null = null;
    const server = await startWsServer((ws, req) => {
      socket = ws;
      requests.push(req);
      ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as Record<string, unknown>));
    });

    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'openai-stt',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    const session = new OpenAiSttSession({
      channelId: 'system',
      channel: 'system',
      profile: 'openai-compatible',
      baseUrl: server.baseUrl,
      apiKey: null,
      model: 'Systran/faster-whisper-large-v3',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      pipeline,
      emit: c.emit
    });

    await session.connect();
    await waitFor(() => messages.some((m) => m.type === 'session.update'));
    expect(requests[0].url).toContain('intent=transcription');
    expect(requests[0].url).toContain('model=Systran%2Ffaster-whisper-large-v3');
    expect(requests[0].headers.authorization).toBeUndefined();
    expect(messages.find((m) => m.type === 'session.update')).toEqual({
      type: 'session.update',
      session: { input_audio_transcription: { model: 'Systran/faster-whisper-large-v3' } }
    });

    session.sendAudio(pcmTone(1600, 12000));
    session.sendAudio(pcmTone(1600, 12000));
    await waitFor(() => messages.some((m) => m.type === 'input_audio_buffer.append'));
    expect(messages.some((m) => m.type === 'input_audio_buffer.commit')).toBe(false);

    socket!.send(
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.completed',
        transcript: 'Xin chào tất cả mọi người'
      })
    );
    await waitFor(() => c.commits().length === 1);
    const turn = c.commits()[0].turn;
    expect(turn.sourceLang).toBe('vi');
    expect(turn.targetLang).toBe('en');
    expect(turn.translation).toBe('[en] Xin chào tất cả mọi người');

    await session.finish();
    expect(messages.some((m) => m.type === 'input_audio_buffer.commit')).toBe(false);
  });

  it('sends configured language hints (e.g. vi + zh) in the OpenAI transcription session', async () => {
    const messages: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data) => messages.push(JSON.parse(data.toString()) as Record<string, unknown>));
    });
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'openai-stt',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    const session = new OpenAiSttSession({
      channelId: 'system',
      channel: 'system',
      profile: 'openai',
      baseUrl: server.baseUrl,
      apiKey: 'sk-test',
      model: 'gpt-live-transcribe',
      languageHints: ['vi', 'zh'],
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      pipeline,
      emit: c.emit
    });
    await session.connect();
    await waitFor(() => messages.some((m) => m.type === 'session.update'));
    const update = messages.find((m) => m.type === 'session.update') as { session: { audio: { input: { transcription: { languages: string[] } } } } };
    expect(update.session.audio.input.transcription.languages).toEqual(['vi', 'zh']);
    await session.finish();
  });

  it('surfaces transcription failures as non-fatal errors', async () => {
    let socket: WebSocket | null = null;
    const server = await startWsServer((ws) => {
      socket = ws;
    });
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'openai-stt',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    const session = new OpenAiSttSession({
      channelId: 'system',
      channel: 'system',
      profile: 'openai-compatible',
      baseUrl: server.baseUrl,
      apiKey: null,
      model: 'whisper-large-v3',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      pipeline,
      emit: c.emit
    });
    await session.connect();
    await sleep(20);
    socket!.send(
      JSON.stringify({
        type: 'conversation.item.input_audio_transcription.failed',
        item_id: 'x',
        error: { message: 'audio too short' }
      })
    );
    await waitFor(() => c.events.some((e) => e.type === 'error'));
    const err = c.events.find((e) => e.type === 'error') as Extract<SttEvent, { type: 'error' }>;
    expect(err.message).toContain('audio too short');
    await session.finish();
  });
});

describe('LocalAsrManager', () => {
  it('resolves external engine URLs safely', () => {
    expect(resolveEngineSocketUrl('windows', 'ignored')).toBe('ws://127.0.0.1:8765/ws/transcribe');
    expect(resolveEngineSocketUrl('wsl', 'ignored')).toBe('ws://127.0.0.1:8765/ws/transcribe');
    expect(resolveEngineSocketUrl('windows', 'ignored', 8790)).toBe('ws://127.0.0.1:8790/ws/transcribe');
    expect(resolveEngineSocketUrl('wsl', 'ignored', 8791)).toBe('ws://127.0.0.1:8791/ws/transcribe');
    expect(resolveEngineSocketUrl('external', 'ws://127.0.0.1:9000/ws/transcribe', 8790)).toBe('ws://127.0.0.1:9000/ws/transcribe');
    expect(resolveEngineSocketUrl('external', 'ws://127.0.0.1:9000')).toBe('ws://127.0.0.1:9000/ws/transcribe');
    expect(resolveEngineSocketUrl('external', 'ws://127.0.0.1:9000/custom')).toBe('ws://127.0.0.1:9000/custom');
    expect(() => resolveEngineSocketUrl('external', 'http://127.0.0.1:9000')).toThrow(LocalAsrError);
    expect(() => resolveEngineSocketUrl('external', '')).toThrow(LocalAsrError);
  });

  it('sends config, streams audio, and turns engine partial/final messages into translated turns', async () => {
    const configs: Record<string, unknown>[] = [];
    const binaryLengths: number[] = [];
    const jsonMessages: Record<string, unknown>[] = [];
    let socket: WebSocket | null = null;
    const server = await startWsServer((ws) => {
      socket = ws;
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          binaryLengths.push(Buffer.isBuffer(data) ? data.byteLength : Buffer.from(data as ArrayBuffer).byteLength);
          ws.send(JSON.stringify({ type: 'partial', text: 'Xin chào các bạn', language: 'vi' }));
          ws.send(JSON.stringify({ type: 'final', text: 'Xin chào các bạn', language: 'vi' }));
          return;
        }
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        jsonMessages.push(msg);
        if (msg.type === 'config') {
          configs.push(msg);
          ws.send(JSON.stringify({ type: 'status', status: 'loading', message: 'Đang tải model…' }));
          ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
        } else if (msg.type === 'stop') {
          ws.close();
        }
      });
    });

    const c = collect();
    const manager = new LocalAsrManager();
    await manager.start({
      channels: [{ channelId: 'mic', channel: 'mic' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      endpointMode: 'balanced',
      glossary: ['Northwind'],
      contextText: 'Launch review',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });

    await waitFor(() => configs.length === 1);
    expect(configs[0]).toEqual({
      type: 'config',
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      endpointMode: 'balanced',
      languageHints: ['vi', 'en'],
      language: 'vi',
      speakerDiarization: true,
      context: { text: 'Launch review', terms: ['Northwind'] }
    });
    await waitFor(() => c.statuses().some((s) => s.status === 'live'));

    manager.sendAudio('mic', new Uint8Array(3200));
    await waitFor(() => c.commits().length === 1);
    expect(binaryLengths).toEqual([3200]);
    const turn = c.commits()[0].turn;
    expect(turn.original).toBe('Xin chào các bạn');
    expect(turn.translation).toBe('[en] Xin chào các bạn');
    expect(turn.speaker).toBe('Bạn');
    expect(turn.sourceLang).toBe('vi');
    expect(turn.targetLang).toBe('en');

    await manager.stop();
    await waitFor(() => jsonMessages.some((m) => m.type === 'stop'));
    expect(socket).not.toBeNull();
  });

  it('locks each channel to its configured language and sends the pair as hints (zh counterpart)', async () => {
    const configs: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type !== 'config') return;
        configs.push(msg);
        ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    await manager.start({
      channels: [
        { channelId: 'mic', channel: 'mic' },
        { channelId: 'system', channel: 'system' }
      ],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      asrLanguageMode: 'fixed',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    await waitFor(() => configs.length === 2);
    const byLang = configs.map((cfg) => ({
      language: cfg.language,
      hints: cfg.languageHints
    }));
    expect(byLang).toEqual([
      { language: 'vi', hints: ['vi', 'zh'] },
      { language: 'zh', hints: ['vi', 'zh'] }
    ]);
    await manager.stop();
  });

  it('does not send a locked language in auto-detect mode', async () => {
    const configs: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type !== 'config') return;
        configs.push(msg);
        ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    await manager.start({
      channels: [{ channelId: 'system', channel: 'system' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      asrLanguageMode: 'auto',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    await waitFor(() => configs.length === 1);
    expect(configs[0].languageHints).toEqual(['vi', 'zh']);
    expect('language' in configs[0]).toBe(false);
    await manager.stop();
  });

  it('translates a Chinese system-channel turn into Vietnamese when the pair is vi/zh', async () => {
    const server = await startWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          ws.send(JSON.stringify({ type: 'final', text: '是的，也弹了。', language: 'zh' }));
        }
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    await manager.start({
      channels: [{ channelId: 'system', channel: 'system' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      asrLanguageMode: 'fixed',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    manager.sendAudio('system', new Uint8Array(3200));
    await waitFor(() => c.commits().length === 1);
    const turn = c.commits()[0].turn;
    expect(turn).toMatchObject({
      original: '是的，也弹了。',
      sourceLang: 'zh',
      targetLang: 'vi',
      translation: '[vi] 是的，也弹了。',
      speaker: 'Đối tác'
    });
    await manager.stop();
  });

  it('forwards the engine speaker id to turns and honours speakerDetection=false', async () => {
    const configs: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) {
          ws.send(JSON.stringify({ type: 'partial', text: 'Hello from partner two', language: 'en', speaker: 2 }));
          ws.send(JSON.stringify({ type: 'final', text: 'Hello from partner two', language: 'en', speaker: 2 }));
          return;
        }
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type === 'config') {
          configs.push(msg);
          ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
        } else if (msg.type === 'stop') {
          ws.close();
        }
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    await manager.start({
      channels: [{ channelId: 'system', channel: 'system' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    await waitFor(() => configs.length === 1);
    expect(configs[0].speakerDiarization).toBe(true);
    manager.sendAudio('system', new Uint8Array(3200));
    await waitFor(() => c.commits().length === 1);
    expect(c.updates().at(-1)!.turn).toMatchObject({ speaker: 'Đối tác 2', speakerId: '2' });
    expect(c.commits()[0].turn).toMatchObject({ speaker: 'Đối tác 2', speakerId: '2', original: 'Hello from partner two' });
    await manager.stop();

    const c2 = collect();
    const manager2 = new LocalAsrManager();
    await manager2.start({
      channels: [{ channelId: 'mic', channel: 'mic' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'faster-whisper',
      model: 'large-v3-turbo',
      device: 'cuda',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      speakerDetection: false,
      emit: c2.emit
    });
    await waitFor(() => configs.length === 2);
    expect(configs[1].speakerDiarization).toBe(false);
    await manager2.stop();
  });

  it('flush() asks the streaming engine to finish the current utterance', async () => {
    const jsonMessages: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        jsonMessages.push(msg);
        if (msg.type === 'config') ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    await manager.start({
      channels: [
        { channelId: 'mic', channel: 'mic' },
        { channelId: 'system', channel: 'system' }
      ],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'qwen3-asr',
      model: 'Qwen/Qwen3-ASR-1.7B',
      device: 'cuda',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    await waitFor(() => c.statuses().filter((s) => s.status === 'live').length === 2);
    manager.flush();
    await waitFor(() => jsonMessages.filter((m) => m.type === 'finalize').length === 2);
    await manager.stop();
  });

  it('reconnects through prepareReconnect and becomes live again after the engine drops the socket', async () => {
    const configs: Record<string, unknown>[] = [];
    let connections = 0;
    const server = await startWsServer((ws) => {
      connections += 1;
      const index = connections;
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type !== 'config') return;
        configs.push(msg);
        ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
        if (index === 1) {
          // Simulate the engine process dying mid-session.
          setTimeout(() => ws.terminate(), 40);
        }
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    let prepared = 0;
    await manager.start({
      channels: [{ channelId: 'mic', channel: 'mic' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'qwen3-asr',
      model: 'Qwen/Qwen3-ASR-1.7B',
      device: 'cuda',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit,
      prepareReconnect: async () => {
        prepared += 1;
        return `ws://127.0.0.1:${server.port}/ws/transcribe`;
      }
    });
    await waitFor(() => c.statuses().filter((s) => s.status === 'live').length === 1);
    await waitFor(() => c.statuses().some((s) => s.status === 'reconnecting'), 2500);
    // The first reconnect attempt calls prepareReconnect, opens a second socket and reports live.
    await waitFor(() => configs.length === 2 && c.statuses().filter((s) => s.status === 'live').length === 2, 5000);
    expect(prepared).toBe(1);
    expect(c.statuses().map((s) => s.status)).toEqual(['connecting', 'live', 'reconnecting', 'live']);
    await manager.stop();
  });

  it('stops after a fatal engine load error instead of retrying in a connecting loop', async () => {
    const configs: Record<string, unknown>[] = [];
    const server = await startWsServer((ws) => {
      ws.on('message', (data, isBinary) => {
        if (isBinary) return;
        const msg = JSON.parse(data.toString()) as Record<string, unknown>;
        if (msg.type !== 'config') return;
        configs.push(msg);
        ws.send(JSON.stringify({ type: 'error', message: 'Thiếu gcc trong WSL', fatal: true }));
        ws.send(JSON.stringify({ type: 'status', status: 'error', message: 'Thiếu gcc trong WSL' }));
        ws.close();
      });
    });
    const c = collect();
    const manager = new LocalAsrManager();
    let prepared = 0;
    await manager.start({
      channels: [{ channelId: 'mic', channel: 'mic' }],
      runtime: 'external',
      externalUrl: `ws://127.0.0.1:${server.port}/ws/transcribe`,
      backend: 'qwen3-asr',
      model: 'Qwen/Qwen3-ASR-1.7B',
      device: 'cuda',
      endpointMode: 'balanced',
      glossary: [],
      contextText: '',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit,
      prepareReconnect: async () => {
        prepared += 1;
      }
    });
    await waitFor(() => c.statuses().some((s) => s.status === 'closed'));
    await sleep(1300);
    const errors = c.events.filter((e): e is Extract<SttEvent, { type: 'error' }> => e.type === 'error');
    expect(errors).toHaveLength(1);
    expect(errors[0].message).toContain('Thiếu gcc');
    expect(configs).toHaveLength(1);
    expect(prepared).toBe(0);
    expect(c.statuses().filter((s) => s.status === 'live')).toHaveLength(0);
    await manager.stop();
  });

  it('reports an HTTP 403 WebSocket rejection clearly (another app owns the port)', async () => {
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port: 0,
      verifyClient: (_info, done) => done(false, 403, 'Forbidden')
    });
    await new Promise<void>((resolve) => wss.once('listening', resolve));
    const address = wss.address();
    const port = typeof address === 'object' && address ? address.port : 0;
    try {
      const c = collect();
      const manager = new LocalAsrManager();
      let caught: unknown = null;
      try {
        await manager.start({
          channels: [{ channelId: 'mic', channel: 'mic' }],
          runtime: 'external',
          externalUrl: `ws://127.0.0.1:${port}/ws/transcribe`,
          backend: 'faster-whisper',
          model: 'large-v3-turbo',
          device: 'cuda',
          endpointMode: 'balanced',
          glossary: [],
          contextText: '',
          translator: makeTranslator(),
          partialTranslation: false,
          emit: c.emit
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(LocalAsrError);
      const err = caught as LocalAsrError;
      expect(err.code).toBe('engine_http_403');
      expect(err.message).toContain('HTTP 403');
      expect(err.message).toMatch(/ứng dụng khác|chiếm cổng/);
      expect(c.statuses().some((s) => s.status === 'closed')).toBe(true);
    } finally {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  });

  it('rejects local engine startup when the engine is not reachable', async () => {
    const c = collect();
    const manager = new LocalAsrManager();
    await expect(
      manager.start({
        channels: [{ channelId: 'mic', channel: 'mic' }],
        runtime: 'external',
        externalUrl: 'ws://127.0.0.1:1/ws/transcribe',
        backend: 'qwen3-asr',
        model: 'Qwen/Qwen3-ASR-1.7B',
        device: 'cuda',
        endpointMode: 'balanced',
        glossary: [],
        contextText: '',
        translator: makeTranslator(),
        partialTranslation: false,
        emit: c.emit
      })
    ).rejects.toBeInstanceOf(LocalAsrError);
    expect(c.statuses().some((s) => s.status === 'closed')).toBe(true);
  });
});
