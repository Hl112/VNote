import http from 'node:http';
import { WebSocketServer } from 'ws';

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const tc = (text, extra = {}) => ({ text, confidence: 0.98, ...extra });

function bilingualize(analysis) {
  const vl = (text) => (text ? `[VI] ${text}` : '');
  return {
    ...analysis,
    summaryVi: vl(analysis.summary),
    keyPointsVi: analysis.keyPoints.map(vl),
    decisionsVi: analysis.decisions.map(vl),
    actionItemsVi: analysis.actionItems.map((a) => ({
      task: vl(a.task),
      owner: a.owner === 'Bạn' ? 'Bạn' : vl(a.owner),
      deadline: a.deadline === 'Chưa rõ' ? 'Chưa rõ' : vl(a.deadline)
    })),
    openQuestionsVi: analysis.openQuestions.map(vl),
    suggestions: analysis.suggestions.map((s) => ({
      ...s,
      titleVi: vl(s.title),
      detailVi: vl(s.detail),
      sayThisVi: vl(s.sayThis)
    }))
  };
}

function buildMockAnalysis(n, finalMode, label = 'mock Claude') {
  return {
    summary: finalMode
      ? `BẢN TỔNG KẾT CUỐI (${label}): Hai bên đã chốt kế hoạch ra mắt và các mốc bàn giao.`
      : `Phân tích trực tiếp #${n} (${label}): Hai bên đang thống nhất tiến độ ra mắt.`,
    keyPoints: ['Báo cáo kiểm thử bảo mật dự kiến ngày 08/01.', 'Launch review ngày 15/01.'],
    decisions: finalMode ? ['Thí điểm 10% người dùng tại TP.HCM trong hai tuần đầu.'] : [],
    actionItems: [{ task: 'Gửi báo cáo kiểm thử bảo mật', owner: 'Bạn', deadline: '08/01' }],
    openQuestions: ['Hoàn tiền VND có nằm trong giai đoạn hai không?'],
    suggestions: [
      {
        kind: 'answer',
        priority: 'high',
        title: 'Trả lời về hoàn tiền VND',
        detail: 'Đối tác vừa hỏi về hỗ trợ hoàn tiền VND.',
        sayThis: "I'll confirm the VND refund scope with engineering by Friday."
      },
      {
        kind: 'ask',
        priority: 'medium',
        title: 'Chốt tiêu chí lỗi nghiêm trọng',
        detail: 'Cần định nghĩa rõ để kích hoạt kế hoạch dự phòng.',
        sayThis: ''
      }
    ]
  };
}

/** Minimal Anthropic Messages API mock for end-to-end tests (also used as a custom gateway). */
export async function startMockAnthropic() {
  const state = { requests: [], mode: 'ok', counter: 0, rejectStructured: false };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      if (req.method === 'POST' && req.url === '/v1/messages') {
        const body = JSON.parse(raw || '{}');
        state.requests.push({ method: 'POST', url: req.url, headers: req.headers, body });
        state.counter += 1;
        const userText = typeof body.messages?.[0]?.content === 'string' ? body.messages[0].content : '';
        const finalMode = userText.includes('Đây là bản TỔNG KẾT CUỐI CUỘC HỌP');

        // Custom-gateway compatibility mode: reject GA structured output once per request.
        if (state.rejectStructured && body.output_config?.format) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              type: 'error',
              error: { type: 'invalid_request_error', message: 'output_config.format is not supported by this gateway' }
            })
          );
          return;
        }

        if (state.mode === 'refusal') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `msg_refusal_${state.counter}`,
              type: 'message',
              role: 'assistant',
              model: body.model,
              content: [],
              stop_reason: 'refusal',
              stop_sequence: null,
              stop_details: { type: 'refusal', category: 'test', explanation: 'mock refusal' },
              usage: { input_tokens: 100, output_tokens: 0 }
            })
          );
          return;
        }
        if (state.mode === 'schema_once') {
          state.mode = 'ok';
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `msg_schema_${state.counter}`,
              type: 'message',
              role: 'assistant',
              model: body.model,
              content: [],
              stop_reason: 'schema_enforcement_failed',
              stop_sequence: null,
              usage: { input_tokens: 100, output_tokens: 0 }
            })
          );
          return;
        }

        const analysis = buildMockAnalysis(state.counter, finalMode);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `msg_mock_${state.counter}`,
            type: 'message',
            role: 'assistant',
            model: body.model || 'claude-opus-5-6',
            content: [{ type: 'text', text: JSON.stringify(analysis) }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 1234, output_tokens: 321 }
          })
        );
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        state.requests.push({ method: 'GET', url: req.url, headers: req.headers, body: null });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            data: [
              { type: 'model', id: 'claude-opus-5-6', display_name: 'Claude Opus 5.6 (mock)', created_at: '2026-01-01T00:00:00Z' },
              { type: 'model', id: 'gateway-claude', display_name: 'Gateway Claude (mock)', created_at: '2026-01-01T00:00:00Z' }
            ],
            has_more: false,
            first_id: 'claude-opus-5-6',
            last_id: 'gateway-claude'
          })
        );
        return;
      }
      if (req.method === 'GET' && req.url?.startsWith('/v1/models/')) {
        state.requests.push({ method: 'GET', url: req.url, headers: req.headers, body: null });
        const id = decodeURIComponent(req.url.slice('/v1/models/'.length));
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id,
            type: 'model',
            display_name: id === 'claude-opus-5-6' ? 'Claude Opus 5.6 (mock)' : `${id} (mock)`,
            created_at: '2026-01-01T00:00:00Z',
            max_input_tokens: 1000000,
            max_tokens: 128000
          })
        );
        return;
      }
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

/**
 * Mock of the Soniox realtime WebSocket (`stt-rt-v6` with two_way vi<->en translation).
 * Emits a scripted bilingual exchange once audio starts arriving on each channel.
 */
export async function startMockSoniox(expectedKey = 'test-soniox-key') {
  const connections = [];
  const wss = new WebSocketServer({
    port: 0,
    host: '127.0.0.1',
    path: '/transcribe-websocket',
    verifyClient: (info, done) => {
      if (info.req.headers.authorization === `Bearer ${expectedKey}`) done(true);
      else done(false, 401, 'Unauthorized');
    }
  });
  await new Promise((resolve) => wss.on('listening', resolve));
  const { port } = wss.address();

  wss.on('connection', (ws, req) => {
    const index = connections.length;
    const conn = {
      index,
      auth: req.headers.authorization,
      config: null,
      audioChunks: 0,
      audioBytes: 0,
      endSignal: false,
      closed: false,
      scriptStarted: false
    };
    connections.push(conn);

    ws.on('message', (data, isBinary) => {
      if (!isBinary) {
        const text = data.toString();
        if (text === '') {
          conn.endSignal = true;
          try {
            ws.send(JSON.stringify({ tokens: [], final_audio_proc_ms: conn.audioBytes / 32, total_audio_proc_ms: conn.audioBytes / 32, finished: true }));
          } catch {
            /* socket already closing */
          }
          setTimeout(() => {
            try {
              ws.close();
            } catch {
              /* ignore */
            }
          }, 15);
          return;
        }
        if (!conn.config) {
          try {
            conn.config = JSON.parse(text);
          } catch {
            conn.config = { parseError: text };
          }
          return;
        }
        return;
      }
      conn.audioChunks += 1;
      conn.audioBytes += data.byteLength ?? data.length ?? 0;
      if (!conn.scriptStarted && conn.audioChunks >= 6 && conn.config) {
        conn.scriptStarted = true;
        const script = index % 2 === 0 ? micScript : systemScript;
        runScript(ws, conn, script).catch(() => undefined);
      }
    });

    ws.on('close', () => {
      conn.closed = true;
    });
    ws.on('error', () => undefined);
  });

  return {
    url: `ws://127.0.0.1:${port}/transcribe-websocket`,
    connections,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => wss.close(resolve));
    }
  };
}

async function runScript(ws, conn, script) {
  const send = (message) => {
    if (ws.readyState === 1) ws.send(JSON.stringify(message));
  };
  for (const step of script) {
    await delay(step.delay);
    if (ws.readyState !== 1) return;
    send(step.message);
  }
  void conn;
}

// Channel order in SonioxManager.start(): mic connects first, system second.
const micScript = [
  {
    delay: 40,
    message: {
      tokens: [tc('Cảm ơn', { is_final: false, translation_status: 'original', language: 'vi' })],
      final_audio_proc_ms: 0,
      total_audio_proc_ms: 260
    }
  },
  {
    delay: 220,
    message: {
      tokens: [
        tc('Cảm ơn', { is_final: true, translation_status: 'original', language: 'vi' }),
        tc(' Alex', { is_final: true, translation_status: 'original', language: 'vi' }),
        tc(', chúng tôi', { is_final: false, translation_status: 'original', language: 'vi' }),
        tc('Thank', { is_final: false, translation_status: 'translation', language: 'en', source_language: 'vi' })
      ],
      final_audio_proc_ms: 480,
      total_audio_proc_ms: 1040
    }
  },
  {
    delay: 260,
    message: {
      tokens: [
        tc(', chúng tôi', { is_final: true, translation_status: 'original', language: 'vi' }),
        tc(' đã xong', { is_final: false, translation_status: 'original', language: 'vi' }),
        tc('Thank', { is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' }),
        tc(' you', { is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' }),
        tc(' Alex', { is_final: false, translation_status: 'translation', language: 'en', source_language: 'vi' })
      ],
      final_audio_proc_ms: 960,
      total_audio_proc_ms: 1720
    }
  },
  {
    delay: 280,
    message: {
      tokens: [
        tc(' đã xong', { is_final: true, translation_status: 'original', language: 'vi' }),
        tc(' Alex', { is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' }),
        tc('<end>', { is_final: true })
      ],
      final_audio_proc_ms: 1800,
      total_audio_proc_ms: 2120
    }
  },
  {
    delay: 2300,
    message: {
      tokens: [
        tc('Hẹn gặp lại', { is_final: true, translation_status: 'original', language: 'vi' }),
        tc('See you', { is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' }),
        tc(' next time', { is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' }),
        tc('<end>', { is_final: true })
      ],
      final_audio_proc_ms: 3400,
      total_audio_proc_ms: 4100
    }
  }
];

const systemScript = [
  {
    delay: 40,
    message: {
      tokens: [
        tc('When is the launch', { is_final: false, translation_status: 'original', language: 'en' }),
        tc('Khi nào', { is_final: false, translation_status: 'translation', language: 'vi', source_language: 'en' })
      ],
      final_audio_proc_ms: 0,
      total_audio_proc_ms: 300
    }
  },
  {
    delay: 260,
    message: {
      tokens: [
        tc('When', { is_final: true, translation_status: 'original', language: 'en' }),
        tc(' is', { is_final: true, translation_status: 'original', language: 'en' }),
        tc(' the launch', { is_final: false, translation_status: 'original', language: 'en' }),
        tc('Khi nào', { is_final: false, translation_status: 'translation', language: 'vi', source_language: 'en' })
      ],
      final_audio_proc_ms: 380,
      total_audio_proc_ms: 1100
    }
  },
  {
    delay: 300,
    message: {
      tokens: [
        tc(' the launch', { is_final: true, translation_status: 'original', language: 'en' }),
        tc(' review', { is_final: true, translation_status: 'original', language: 'en' }),
        tc('Khi nào', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }),
        tc(' buổi đánh giá', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }),
        tc('<end>', { is_final: true })
      ],
      final_audio_proc_ms: 1200,
      total_audio_proc_ms: 1640
    }
  },
  {
    // Translation tail arrives after the endpoint and must be merged into the committed turn.
    delay: 160,
    message: {
      tokens: [
        tc(' ra mắt', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }),
        tc('?', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' })
      ],
      final_audio_proc_ms: 1300,
      total_audio_proc_ms: 1640
    }
  },
  {
    delay: 2100,
    message: {
      tokens: [
        tc('Our launch review', { is_final: true, translation_status: 'original', language: 'en' }),
        tc(' is on', { is_final: true, translation_status: 'original', language: 'en' }),
        tc(' January 15th.', { is_final: true, translation_status: 'original', language: 'en' }),
        tc('Buổi đánh giá', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }),
        tc(' của chúng tôi', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }),
        tc(' diễn ra ngày 15 tháng 1.', { is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }),
        tc('<end>', { is_final: true })
      ],
      final_audio_proc_ms: 3600,
      total_audio_proc_ms: 4200
    }
  }
];

/**
 * Minimal OpenAI-compatible Chat Completions mock for end-to-end tests.
 * Modes: 'ok' | 'reject_json_schema' (json_schema → 400, json_object returns fenced JSON) |
 *        'reject_all_formats' (any response_format → 400).
 */
export async function startMockOpenAi(expectedKey = 'test-openai-key') {
  const state = { requests: [], mode: 'ok', counter: 0 };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const auth = req.headers.authorization || '';
      state.requests.push({ method: req.method, url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });

      const sendError = (status, message) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message, type: 'invalid_request_error', param: null, code: null } }));
      };

      if (auth !== `Bearer ${expectedKey}`) {
        sendError(401, 'Incorrect API key provided');
        return;
      }

      if (req.method === 'GET' && req.url === '/v1/models') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            object: 'list',
            data: [
              { id: 'mock-gpt', object: 'model', created: 1700000000, owned_by: 'mock' },
              { id: 'mock-gpt-mini', object: 'model', created: 1700000000, owned_by: 'mock' }
            ]
          })
        );
        return;
      }

      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const body = JSON.parse(raw || '{}');
        const format = body.response_format?.type;
        if (state.mode === 'reject_json_schema' && format === 'json_schema') {
          sendError(400, 'response_format type json_schema is not supported by this model');
          return;
        }
        if (state.mode === 'reject_all_formats' && format) {
          sendError(400, 'response_format is not supported by this endpoint');
          return;
        }
        state.counter += 1;
        const messages = Array.isArray(body.messages) ? body.messages : [];
        const lastUser = [...messages].reverse().find((m) => m?.role === 'user');
        const userText = typeof lastUser?.content === 'string' ? lastUser.content : '';
        const systemText = messages.find((m) => m?.role === 'system')?.content;
        const sysText = typeof systemText === 'string' ? systemText : '';

        // Selection assist (translate / ask AI about highlighted notes or suggestions): plain text.
        if (sysText.includes('VNote Selection Translate') || sysText.includes('VNote Selection Ask')) {
          const isTranslate = sysText.includes('VNote Selection Translate');
          const block = /"""\n([\s\S]*?)\n"""/.exec(userText);
          const selected = block ? block[1] : '';
          const content = isTranslate ? `[DỊCH THỬ] ${selected}` : `[HỎI ĐÁP THỬ] ${selected.slice(0, 24)}…`;
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              id: `chatcmpl_selection_${state.counter}`,
              object: 'chat.completion',
              created: Math.floor(Date.now() / 1000),
              model: body.model || 'mock-gpt',
              choices: [{ index: 0, message: { role: 'assistant', content, refusal: null }, finish_reason: 'stop' }],
              usage: { prompt_tokens: 80, completion_tokens: 20, total_tokens: 100 }
            })
          );
          return;
        }

        const finalMode = userText.includes('Đây là bản TỔNG KẾT CUỐI CUỘC HỌP');
        const bilingual = userText.includes('titleVi') || userText.includes('sayThisVi') || userText.includes('summaryVi');
        const baseAnalysis = buildMockAnalysis(state.counter, finalMode, 'mock OpenAI');
        const analysis = bilingual ? bilingualize(baseAnalysis) : baseAnalysis;
        const json = JSON.stringify(analysis);
        const content = state.mode === 'reject_json_schema' ? '```json\n' + json + '\n```' : json;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            id: `chatcmpl_mock_${state.counter}`,
            object: 'chat.completion',
            created: Math.floor(Date.now() / 1000),
            model: body.model || 'mock-gpt',
            choices: [{ index: 0, message: { role: 'assistant', content, refusal: null }, finish_reason: 'stop' }],
            usage: { prompt_tokens: 900, completion_tokens: 250, total_tokens: 1150 }
          })
        );
        return;
      }

      sendError(404, 'Not found');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    state,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

// ============================================================================
// Realtime STT / Local engine / Translator mocks (multi-provider E2E phases)
// ============================================================================

const TRANSLATOR_TEXTS = {
  mic: { vi: 'Cảm ơn Alex, chúng tôi đã xong.' },
  system: { en: 'When is the launch review?' },
  localMic: { vi: 'Xin chào, tôi đã xong.' },
  localSystem: { en: 'The launch review is on January 15th.' }
};

function extractTranslatedText(body) {
  const messages = Array.isArray(body.messages) ? body.messages : [];
  const lastUser = [...messages].reverse().find((m) => m?.role === 'user');
  let content = typeof lastUser?.content === 'string' ? lastUser.content : '';
  if (Array.isArray(lastUser?.content)) {
    content = lastUser.content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
  }
  const idx = content.lastIndexOf('\n\n\n');
  return idx >= 0 ? content.slice(idx + 3) : content;
}

/**
 * Mock OpenAI Realtime transcription server (Speaches-compatible & OpenAI-compatible protocols).
 * Emits one partial + one completed transcript per connection once enough audio arrives.
 */
export async function startMockOpenAiStt() {
  const state = { connections: [] };
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', path: '/v1/realtime' });
  await new Promise((resolve) => wss.on('listening', resolve));
  const { port } = wss.address();

  wss.on('connection', (ws, req) => {
    const index = state.connections.length;
    const conn = {
      index,
      url: req.url,
      headers: req.headers,
      messages: [],
      audioBytes: 0,
      completedSent: false,
      closed: false
    };
    state.connections.push(conn);
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      conn.messages.push(msg);
      if (msg.type === 'session.update') {
        try {
          ws.send(JSON.stringify({ type: 'session.updated' }));
        } catch {
          /* ignore */
        }
        return;
      }
      if (msg.type === 'input_audio_buffer.append') {
        conn.audioBytes += Buffer.from(String(msg.audio || ''), 'base64').byteLength;
        if (!conn.completedSent && conn.audioBytes >= 6000) {
          conn.completedSent = true;
          const text = index % 2 === 0 ? TRANSLATOR_TEXTS.mic.vi : TRANSLATOR_TEXTS.system.en;
          setTimeout(() => {
            if (ws.readyState !== 1) return;
            const itemId = `item-${index}`;
            ws.send(
              JSON.stringify({
                type: 'conversation.item.input_audio_transcription.delta',
                item_id: itemId,
                delta: text.slice(0, Math.max(4, Math.floor(text.length / 2)))
              })
            );
            setTimeout(() => {
              if (ws.readyState !== 1) return;
              ws.send(
                JSON.stringify({
                  type: 'conversation.item.input_audio_transcription.completed',
                  item_id: itemId,
                  transcript: text
                })
              );
            }, 60);
          }, 120);
        }
      }
    });
    ws.on('close', () => {
      conn.closed = true;
    });
    ws.on('error', () => undefined);
  });

  return {
    url: `ws://127.0.0.1:${port}/v1`,
    baseUrl: `http://127.0.0.1:${port}/v1`,
    state,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => wss.close(resolve));
    }
  };
}

/**
 * Mock translator HTTP server speaking either OpenAI-compatible Chat Completions or
 * Anthropic-compatible Messages. Returns a deterministic prefixed translation.
 */
export async function startMockTranslator({ protocol = 'openai', expectedKey = null, modelCount = 3, prefix = 'BẢN DỊCH', label = 'openai' } = {}) {
  const state = { requests: [], models: [] };
  for (let i = 0; i < modelCount; i++) state.models.push(`model-${String(i + 1).padStart(3, '0')}`);

  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      state.requests.push({ method: req.method, url: req.url, headers: req.headers, body });

      const sendJson = (status, payload) => {
        res.writeHead(status, { 'content-type': 'application/json' });
        res.end(JSON.stringify(payload));
      };

      if (protocol === 'anthropic') {
        const key = req.headers['x-api-key'];
        if (expectedKey && key !== expectedKey) {
          sendJson(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
          return;
        }
        if (req.method === 'POST' && req.url === '/v1/messages') {
          const text = extractTranslatedText(body || {});
          const out = `${prefix} » ${text}`;
          sendJson(200, {
            id: `msg_${label}_${state.requests.length}`,
            type: 'message',
            role: 'assistant',
            model: body?.model || 'mock-claude',
            content: [{ type: 'text', text: out }],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: { input_tokens: 20, output_tokens: 8 }
          });
          return;
        }
        if (req.method === 'GET' && req.url === '/v1/models') {
          sendJson(200, {
            data: state.models.map((id) => ({ type: 'model', id, display_name: id, created_at: '2026-01-01T00:00:00Z' })),
            has_more: false,
            first_id: state.models[0] || null,
            last_id: state.models[state.models.length - 1] || null
          });
          return;
        }
        sendJson(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
        return;
      }

      const auth = req.headers.authorization || '';
      if (expectedKey && auth !== `Bearer ${expectedKey}`) {
        sendJson(401, { error: { message: 'Incorrect API key provided', type: 'invalid_request_error', param: null, code: null } });
        return;
      }
      if (req.method === 'GET' && req.url === '/v1/models') {
        sendJson(200, {
          object: 'list',
          data: state.models.map((id) => ({ id, object: 'model', created: 1700000000, owned_by: 'mock' }))
        });
        return;
      }
      if (req.method === 'POST' && req.url === '/v1/chat/completions') {
        const text = extractTranslatedText(body || {});
        const out = `${prefix} » ${text}`;
        sendJson(200, {
          id: `chatcmpl_${label}_${state.requests.length}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body?.model || 'mock-translator',
          choices: [{ index: 0, message: { role: 'assistant', content: out, refusal: null }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 30, completion_tokens: 12, total_tokens: 42 }
        });
        return;
      }
      sendJson(404, { error: { message: 'Not found', type: 'invalid_request_error' } });
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return {
    url: `http://127.0.0.1:${port}`,
    baseUrl: protocol === 'anthropic' ? `http://127.0.0.1:${port}` : `http://127.0.0.1:${port}/v1`,
    state,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

/**
 * Mock VNote local ASR engine sidecar (`/ws/transcribe`): records config, consumes binary PCM16,
 * emits partial/final transcript events and handles the `{type:'stop'}` message.
 */
export async function startMockLocalEngine(options = {}) {
  const normalizeScripts = (value, fallback) => {
    const raw = value || fallback;
    return Array.isArray(raw) ? raw : [raw];
  };
  const scripts = {
    mic: normalizeScripts(options.mic, { text: TRANSLATOR_TEXTS.localMic.vi, language: 'vi' }),
    system: normalizeScripts(options.system, { text: TRANSLATOR_TEXTS.localSystem.en, language: 'en' })
  };
  const state = { connections: [] };
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1', path: '/ws/transcribe' });
  await new Promise((resolve) => wss.on('listening', resolve));
  const { port } = wss.address();

  wss.on('connection', (ws) => {
    const index = state.connections.length;
    const conn = { index, config: null, json: [], audioBytes: 0, audioChunks: 0, scriptStarted: false, scriptIndex: 0, stopped: false, closed: false };
    state.connections.push(conn);
    ws.on('message', (data, isBinary) => {
      if (isBinary) {
        conn.audioChunks += 1;
        conn.audioBytes += data.length ?? data.byteLength ?? 0;
        const isMic = index % 2 === 0;
        const list = isMic ? scripts.mic : scripts.system;
        if (conn.scriptIndex < list.length && conn.audioBytes >= 6000 * (conn.scriptIndex + 1)) {
          const script = list[conn.scriptIndex];
          conn.scriptIndex += 1;
          conn.scriptStarted = true;
          const text = script.text;
          const language = script.language;
          const extra = script.speaker !== undefined ? { speaker: script.speaker } : {};
          setTimeout(() => {
            if (ws.readyState !== 1) return;
            ws.send(
              JSON.stringify({
                type: 'partial',
                text: text.slice(0, Math.max(5, Math.floor(text.length / 2))),
                language,
                ...extra
              })
            );
            setTimeout(() => {
              if (ws.readyState !== 1) return;
              ws.send(JSON.stringify({ type: 'final', text, language, ...extra }));
            }, 80);
          }, 140);
        }
        return;
      }
      let msg;
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      conn.json.push(msg);
      if (msg.type === 'config') {
        conn.config = msg;
        ws.send(JSON.stringify({ type: 'status', status: 'loading', message: 'Đang tải model (mock)…' }));
        setTimeout(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: 'status', status: 'ready' }));
        }, 40);
      } else if (msg.type === 'stop') {
        conn.stopped = true;
        ws.close();
      }
    });
    ws.on('close', () => {
      conn.closed = true;
    });
    ws.on('error', () => undefined);
  });

  return {
    url: `ws://127.0.0.1:${port}/ws/transcribe`,
    httpUrl: `http://127.0.0.1:${port}`,
    state,
    close: async () => {
      for (const client of wss.clients) client.terminate();
      await new Promise((resolve) => wss.close(resolve));
    }
  };
}
