import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  analyzeWithAnthropic,
  askWithAnthropic,
  listAnthropicModels,
  testAnthropicCompatible,
  type AnthropicRuntimeConfig
} from '../ai/anthropic';
import {
  analyzeWithOpenAiCompatible,
  askWithOpenAiCompatible,
  listOpenAiCompatibleModels,
  testOpenAiCompatible,
  type OpenAiRuntimeConfig
} from '../ai/openaiCompatible';
import {
  OUTPUT_FORMAT_INSTRUCTION,
  OUTPUT_FORMAT_INSTRUCTION_BILINGUAL,
  buildAnalysisPrompt,
  buildSystemPrompt,
  withOutputFormatInstruction
} from '../ai/prompt';
import {
  SchemaFailureError,
  buildAnalysisSchema,
  normalizeAnalysis,
  parseAnalysisText,
  parseJsonFromText
} from '../ai/schema';

interface RecordedRequest {
  method: string;
  url: string;
  headers: http.IncomingHttpHeaders;
  body: any;
}

type Handler = (req: RecordedRequest, res: http.ServerResponse) => void;

const servers: { close: () => Promise<void> }[] = [];

async function startServer(handler: Handler) {
  const requests: RecordedRequest[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      let body: any = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = raw;
      }
      const record: RecordedRequest = { method: req.method || '', url: req.url || '', headers: req.headers, body };
      requests.push(record);
      handler(record, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const handle = {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  };
  servers.push(handle);
  return handle;
}

afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close();
});

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

function analysis(summary: string) {
  return {
    summary,
    keyPoints: ['Điểm chính A'],
    decisions: [],
    actionItems: [{ task: 'Gửi báo cáo', owner: 'Bạn', deadline: '08/01' }],
    openQuestions: ['Câu hỏi mở?'],
    suggestions: [
      { kind: 'answer', priority: 'high', title: 'Trả lời', detail: 'Chi tiết', sayThis: 'Sure.' },
      { kind: 'ask', priority: 'medium', title: '', detail: 'Bị lọc vì thiếu tiêu đề', sayThis: '' }
    ]
  };
}

function bilingualAnalysis() {
  return {
    summary: 'We aligned on the launch plan.',
    summaryVi: 'Chúng tôi đã thống nhất kế hoạch ra mắt.',
    keyPoints: ['Security report is due Friday'],
    keyPointsVi: ['Báo cáo bảo mật đến hạn thứ Sáu'],
    decisions: [],
    decisionsVi: [],
    actionItems: [{ task: 'Send the security report', owner: 'You', deadline: 'Friday' }],
    actionItemsVi: [{ task: 'Gửi báo cáo bảo mật', owner: 'Bạn', deadline: 'Thứ Sáu' }],
    openQuestions: [],
    openQuestionsVi: [],
    suggestions: [
      {
        kind: 'answer',
        priority: 'high',
        title: 'Confirm the report date',
        titleVi: 'Xác nhận ngày gửi báo cáo',
        detail: 'Confirm the exact date so the review is not delayed.',
        detailVi: 'Xác nhận ngày chính xác để buổi đánh giá không bị trễ.',
        sayThis: "We'll send the security report by Friday.",
        sayThisVi: 'Chúng tôi sẽ gửi báo cáo bảo mật trước thứ Sáu.'
      }
    ]
  };
}

function chatCompletion(
  content: unknown,
  opts: { model?: string; finish?: string; refusal?: string | null; usage?: unknown } = {}
) {
  return {
    id: 'chatcmpl-mock',
    object: 'chat.completion',
    created: 1700000000,
    model: opts.model ?? 'mock-model',
    choices: [
      {
        index: 0,
        message: { role: 'assistant', content, refusal: opts.refusal ?? null },
        finish_reason: opts.finish ?? 'stop'
      }
    ],
    usage: opts.usage ?? { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
  };
}

function anthropicMessage(text: string, opts: { model?: string; stop?: string; content?: unknown[] } = {}) {
  return {
    id: 'msg_mock',
    type: 'message',
    role: 'assistant',
    model: opts.model ?? 'custom-claude',
    content: opts.content ?? [{ type: 'text', text }],
    stop_reason: opts.stop ?? 'end_turn',
    stop_sequence: null,
    usage: { input_tokens: 12, output_tokens: 7 }
  };
}

function openAiError(res: http.ServerResponse, status: number, message: string): void {
  sendJson(res, status, { error: { message, type: 'invalid_request_error', param: null, code: null } });
}

function anthropicError(res: http.ServerResponse, status: number, message: string): void {
  sendJson(res, status, { type: 'error', error: { type: 'invalid_request_error', message } });
}

const PROMPT = { system: 'SYS_PROMPT', user: 'USER_PROMPT' };

const openAiCfg = (url: string, overrides: Partial<OpenAiRuntimeConfig> = {}): OpenAiRuntimeConfig => ({
  baseUrl: `${url}/v1`,
  model: 'mock-gpt',
  jsonMode: 'auto',
  apiKey: 'test-key',
  ...overrides
});

const anthropicCfg = (url: string, overrides: Partial<AnthropicRuntimeConfig> = {}): AnthropicRuntimeConfig => ({
  baseUrl: url,
  model: 'custom-claude',
  jsonMode: 'auto',
  authMode: 'x-api-key',
  official: false,
  apiKey: 'custom-key',
  ...overrides
});

// ============================================================================
// Schema & prompt helpers
// ============================================================================
describe('schema and prompt helpers', () => {
  it('extracts JSON from plain text, code fences and surrounding prose', () => {
    expect(parseJsonFromText('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonFromText('\uFEFF  {"a":2}  ')).toEqual({ a: 2 });
    expect(parseJsonFromText('```json\n{"a":3}\n```')).toEqual({ a: 3 });
    expect(parseJsonFromText('```\n{"a":4}\n```')).toEqual({ a: 4 });
    expect(parseJsonFromText('Đây là kết quả:\n{"a":5}\nHết.')).toEqual({ a: 5 });
    expect(parseJsonFromText('```json\n{"a":6}\n```\nGhi chú thêm {"b":7}')).toEqual({ a: 6 });
    expect(parseJsonFromText('không có json')).toBeNull();
    expect(parseJsonFromText('')).toBeNull();
  });

  it('validates and normalizes the analysis payload', () => {
    const parsed = parseAnalysisText(JSON.stringify(analysis('Tóm tắt')));
    const normalized = normalizeAnalysis(parsed);
    expect(normalized.summary).toBe('Tóm tắt');
    expect(normalized.actionItems).toEqual([{ task: 'Gửi báo cáo', owner: 'Bạn', deadline: '08/01' }]);
    expect(normalized.suggestions).toHaveLength(1);
    expect(normalized.suggestions[0]).toMatchObject({ kind: 'answer', priority: 'high', title: 'Trả lời', sayThis: 'Sure.' });
    expect(normalized.suggestions[0].id).toMatch(/^sug-/);

    expect(() => parseAnalysisText('{"summary": "thiếu trường"}')).toThrow(SchemaFailureError);
    expect(() => parseAnalysisText('không phải json')).toThrow(SchemaFailureError);
  });

  it('appends the explicit JSON contract for schema-less modes', () => {
    const withContract = withOutputFormatInstruction('USER_PROMPT');
    expect(withContract.startsWith('USER_PROMPT')).toBe(true);
    expect(withContract).toContain(OUTPUT_FORMAT_INSTRUCTION);
    expect(OUTPUT_FORMAT_INSTRUCTION).toContain('"actionItems"');
    expect(OUTPUT_FORMAT_INSTRUCTION).toContain('"follow_up"');
    expect(OUTPUT_FORMAT_INSTRUCTION).toContain('"sayThis"');

    const bilingualContract = withOutputFormatInstruction('USER_PROMPT', true);
    expect(bilingualContract).toContain(OUTPUT_FORMAT_INSTRUCTION_BILINGUAL);
    expect(bilingualContract).toContain('"summaryVi"');
    expect(bilingualContract).toContain('"sayThisVi"');
    expect(OUTPUT_FORMAT_INSTRUCTION_BILINGUAL).not.toContain('"sayThis": "<chuỗi>"');
  });

  it('parses and normalizes bilingual (EN + VI) output', () => {
    const parsed = parseAnalysisText(JSON.stringify(bilingualAnalysis()), true);
    const normalized = normalizeAnalysis(parsed, 'both');
    expect(normalized.summary).toBe('We aligned on the launch plan.');
    expect(normalized.summaryVi).toBe('Chúng tôi đã thống nhất kế hoạch ra mắt.');
    expect(normalized.keyPointsVi).toEqual(['Báo cáo bảo mật đến hạn thứ Sáu']);
    expect(normalized.actionItems[0]).toMatchObject({
      task: 'Send the security report',
      owner: 'You',
      deadline: 'Friday',
      taskVi: 'Gửi báo cáo bảo mật',
      ownerVi: 'Bạn',
      deadlineVi: 'Thứ Sáu'
    });
    expect(normalized.suggestions[0]).toMatchObject({
      title: 'Confirm the report date',
      titleVi: 'Xác nhận ngày gửi báo cáo',
      detailVi: 'Xác nhận ngày chính xác để buổi đánh giá không bị trễ.',
      sayThisVi: 'Chúng tôi sẽ gửi báo cáo bảo mật trước thứ Sáu.'
    });

    // A bilingual payload is rejected when the Vietnamese counterparts are missing.
    const withoutVi = { ...bilingualAnalysis(), summaryVi: undefined };
    expect(() => parseAnalysisText(JSON.stringify(withoutVi), true)).toThrow(SchemaFailureError);

    // Single-language output ignores/never invents Vietnamese counterparts.
    const single = normalizeAnalysis(parseAnalysisText(JSON.stringify(analysis('Summary'))), 'en');
    expect(single.summaryVi).toBeUndefined();
    expect(single.suggestions[0].titleVi).toBeUndefined();
    expect(single.actionItems[0].owner).toBe('Bạn');
  });

  it('uses language-specific unknown placeholders and strict output-language rules', () => {
    const single = normalizeAnalysis(
      parseAnalysisText(
        JSON.stringify({ ...analysis('Summary'), actionItems: [{ task: 'Send report', owner: '', deadline: '' }] })
      ),
      'en'
    );
    expect(single.actionItems[0]).toMatchObject({ owner: 'Unknown', deadline: 'Unknown' });

    const enPrompt = buildSystemPrompt('en');
    expect(enPrompt).toContain('mọi trường viết hoàn toàn bằng tiếng Anh');
    expect(enPrompt).toContain('không tự đổi theo ngôn ngữ đối tác');
    expect(enPrompt).toContain('"Unknown"');
    expect(enPrompt).not.toContain('Giữ nguyên tên riêng, tên người, mã dự án và thuật ngữ chuyên ngành ở cả hai bản');

    const viPrompt = buildSystemPrompt('vi');
    expect(viPrompt).toContain('mọi trường viết hoàn toàn bằng tiếng Việt');
    expect(viPrompt).toContain('"Chưa rõ"');

    const bothPrompt = buildSystemPrompt('both');
    expect(bothPrompt).toContain('Song ngữ English + Tiếng Việt');
    expect(bothPrompt).toContain('summaryVi');
    expect(bothPrompt).toContain('sayThisVi');

    const req = {
      brief: {
        title: 'Launch',
        userName: '',
        userRole: '',
        counterpartName: '',
        contextText: '',
        notesLanguage: 'en' as const
      },
      newTurns: [],
      recentTurns: [],
      previous: null,
      mode: 'live' as const
    };
    const userEn = buildAnalysisPrompt(req);
    expect(userEn).toContain('Ngôn ngữ ghi chú cuộc họp');
    expect(userEn).toContain('English — viết hoàn toàn bằng tiếng Anh, không trộn tiếng Việt');
    expect(userEn).toContain('Ngôn ngữ câu "Có thể nói"');
    const userBoth = buildAnalysisPrompt({ ...req, brief: { ...req.brief, notesLanguage: 'both' } });
    expect(userBoth).toContain('Song ngữ');
    expect(userBoth).toContain('titleVi');
  });

  it('supports separate languages for notes, suggestion explanation and sayThis', () => {
    const output = { notes: 'vi' as const, suggestions: 'vi' as const, sayThis: 'both' as const };
    const system = buildSystemPrompt(output);
    expect(system).toContain('Ghi chú cuộc họp (summary, keyPoints, decisions, actionItems, openQuestions): tiếng Việt');
    expect(system).toContain('Gợi ý — tiêu đề & giải thích (suggestions[].title, suggestions[].detail): tiếng Việt');
    expect(system).toContain('Gợi ý — câu "Có thể nói" (suggestions[].sayThis): Song ngữ English + Tiếng Việt');
    expect(system).toContain('suggestions[].sayThisVi');
    expect(system).not.toContain('summaryVi');
    expect(system).not.toContain('titleVi');

    const schema = buildAnalysisSchema(output);
    const props = schema.shape as Record<string, any>;
    expect(props.summaryVi).toBeUndefined();
    expect(props.keyPointsVi).toBeUndefined();
    expect(props.actionItemsVi).toBeUndefined();
    const suggestionProps = (props.suggestions as any).element.shape;
    expect(suggestionProps.sayThisVi).toBeDefined();
    expect(suggestionProps.titleVi).toBeUndefined();
    expect(suggestionProps.detailVi).toBeUndefined();

    const contract = withOutputFormatInstruction('USER', output);
    expect(contract).toContain('"sayThisVi"');
    expect(contract).not.toContain('"summaryVi"');
    expect(contract).not.toContain('"titleVi"');
    expect(contract).toContain('"sayThis": "<English>"');

    const parsed = parseAnalysisText(JSON.stringify(bilingualAnalysis()), schema);
    const normalized = normalizeAnalysis(parsed, output);
    expect(normalized.summaryVi).toBeUndefined();
    expect(normalized.keyPointsVi).toBeUndefined();
    expect(normalized.suggestions[0].titleVi).toBeUndefined();
    expect(normalized.suggestions[0].detailVi).toBeUndefined();
    expect(normalized.suggestions[0].sayThisVi).toBe('Chúng tôi sẽ gửi báo cáo bảo mật trước thứ Sáu.');
    expect(normalized.suggestions[0].sayThis).toBe("We'll send the security report by Friday.");
    // Notes are Vietnamese in this config → Vietnamese unknown placeholder.
    const viPayload = { ...analysis('Tóm tắt'), actionItems: [{ task: 'Gửi báo cáo', owner: '', deadline: '' }] };
    const viOutput = { notes: 'vi', suggestions: 'vi', sayThis: 'vi' } as const;
    const viNormalized = normalizeAnalysis(parseAnalysisText(JSON.stringify(viPayload), viOutput), viOutput);
    expect(viNormalized.actionItems[0]).toMatchObject({ owner: 'Chưa rõ', deadline: 'Chưa rõ' });

    const req = {
      brief: {
        title: 'Launch',
        userName: '',
        userRole: '',
        counterpartName: '',
        contextText: '',
        notesLanguage: 'vi' as const,
        suggestionLanguage: 'vi' as const,
        sayThisLanguage: 'both' as const
      },
      newTurns: [],
      recentTurns: [],
      previous: null,
      mode: 'live' as const
    };
    const user = buildAnalysisPrompt(req);
    expect(user).toContain('Ngôn ngữ ghi chú cuộc họp (summary, keyPoints, decisions, actionItems, openQuestions): Tiếng Việt');
    expect(user).toContain('Ngôn ngữ giải thích gợi ý (suggestions.title, suggestions.detail): Tiếng Việt');
    expect(user).toContain('Ngôn ngữ câu "Có thể nói" (suggestions.sayThis): Song ngữ English + Tiếng Việt');
    expect(user).toContain('sayThis: English ở trường chính + Tiếng Việt ở trường *Vi');
  });
});

// ============================================================================
// OpenAI-compatible provider
// ============================================================================
describe('OpenAI-compatible provider', () => {
  it('sends a chat.completions request with JSON Schema and maps the response', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, chatCompletion(JSON.stringify(analysis('Từ json_schema')), { model: 'mock-gpt-2026' }));
    });
    const result = await analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url));
    expect(result.analysis.summary).toBe('Từ json_schema');
    expect(result.analysis.suggestions).toHaveLength(1);
    expect(result.model).toBe('mock-gpt-2026');
    expect(result.usage).toEqual({ inputTokens: 10, outputTokens: 5 });

    expect(srv.requests).toHaveLength(1);
    const req = srv.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/chat/completions');
    expect(req.headers.authorization).toBe('Bearer test-key');
    expect(req.body.model).toBe('mock-gpt');
    expect(req.body.messages).toEqual([
      { role: 'system', content: 'SYS_PROMPT' },
      { role: 'user', content: 'USER_PROMPT' }
    ]);
    expect(req.body.response_format.type).toBe('json_schema');
    expect(req.body.response_format.json_schema.name).toBe('meeting_analysis');
    expect(req.body.response_format.json_schema.strict).toBe(true);
    expect(req.body.response_format.json_schema.schema.properties).toHaveProperty('suggestions');
    expect(req.body.temperature).toBeUndefined();
    expect(req.body.max_tokens).toBeUndefined();
    expect(req.body.max_completion_tokens).toBeUndefined();
  });

  it('requests and parses the bilingual schema when language is both', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, chatCompletion(JSON.stringify(bilingualAnalysis())));
    });
    const prompt = { system: 'SYS', user: 'USER', language: 'both' as const, bilingual: true };
    const result = await analyzeWithOpenAiCompatible(prompt, 'live', openAiCfg(srv.url, { jsonMode: 'json_schema' }));
    expect(result.analysis.summaryVi).toBe('Chúng tôi đã thống nhất kế hoạch ra mắt.');
    expect(result.analysis.suggestions[0].sayThisVi).toBe('Chúng tôi sẽ gửi báo cáo bảo mật trước thứ Sáu.');
    expect(result.analysis.actionItems[0].taskVi).toBe('Gửi báo cáo bảo mật');

    const schema = srv.requests[0].body.response_format.json_schema.schema;
    expect(schema.properties).toHaveProperty('summaryVi');
    expect(schema.properties).toHaveProperty('keyPointsVi');
    expect(schema.properties.suggestions.items.properties).toHaveProperty('titleVi');
    expect(schema.properties.suggestions.items.properties).toHaveProperty('sayThisVi');
    expect(schema.required).toContain('summaryVi');
  });

  it('requests only the *Vi fields for bilingual sections (notes vi, explanation vi, sayThis both)', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, chatCompletion(JSON.stringify(bilingualAnalysis())));
    });
    const prompt = {
      system: 'SYS',
      user: 'USER',
      output: { notes: 'vi', suggestions: 'vi', sayThis: 'both' } as const
    };
    const result = await analyzeWithOpenAiCompatible(prompt, 'live', openAiCfg(srv.url, { jsonMode: 'json_schema' }));
    expect(result.analysis.summaryVi).toBeUndefined();
    expect(result.analysis.suggestions[0].titleVi).toBeUndefined();
    expect(result.analysis.suggestions[0].sayThisVi).toBe('Chúng tôi sẽ gửi báo cáo bảo mật trước thứ Sáu.');
    const schema = srv.requests[0].body.response_format.json_schema.schema;
    expect(schema.properties).not.toHaveProperty('summaryVi');
    expect(schema.properties.suggestions.items.properties).toHaveProperty('sayThisVi');
    expect(schema.properties.suggestions.items.properties).not.toHaveProperty('titleVi');
    expect(schema.required).not.toContain('summaryVi');
    expect(srv.requests[0].body.messages[1].content).toBe('USER');
  });

  it('auto mode falls back from json_schema (400) to json_object and parses fenced JSON', async () => {
    const srv = await startServer((req, res) => {
      if (req.body.response_format?.type === 'json_schema') {
        openAiError(res, 400, 'response_format type json_schema is not supported by this model');
        return;
      }
      sendJson(res, 200, chatCompletion('```json\n' + JSON.stringify(analysis('Từ json_object')) + '\n```'));
    });
    const result = await analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url));
    expect(result.analysis.summary).toBe('Từ json_object');
    expect(srv.requests).toHaveLength(2);
    expect(srv.requests[0].body.response_format.type).toBe('json_schema');
    expect(srv.requests[1].body.response_format).toEqual({ type: 'json_object' });
    expect(srv.requests[1].body.messages[0].content).toBe('SYS_PROMPT');
    expect(srv.requests[1].body.messages[1].content).toContain(OUTPUT_FORMAT_INSTRUCTION);
  });

  it('auto mode falls back all the way to no response_format and parses prose-wrapped JSON', async () => {
    const srv = await startServer((req, res) => {
      if (req.body.response_format) {
        openAiError(res, 400, 'response_format is not supported');
        return;
      }
      sendJson(res, 200, chatCompletion('Kết quả đây:\n' + JSON.stringify(analysis('Từ plain')) + '\nHết.'));
    });
    const result = await analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url));
    expect(result.analysis.summary).toBe('Từ plain');
    expect(srv.requests).toHaveLength(3);
    expect(srv.requests.map((r) => r.body.response_format?.type)).toEqual(['json_schema', 'json_object', undefined]);
    expect(srv.requests[2].body.response_format).toBeUndefined();
    expect(srv.requests[2].body.messages[1].content).toContain(OUTPUT_FORMAT_INSTRUCTION);
  });

  it('auto mode also steps down when a 200 response is not valid JSON', async () => {
    const srv = await startServer((req, res) => {
      if (req.body.response_format?.type === 'json_schema') {
        sendJson(res, 200, chatCompletion('không phải json'));
        return;
      }
      sendJson(res, 200, chatCompletion(JSON.stringify(analysis('Sau khi hạ bậc'))));
    });
    const result = await analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url));
    expect(result.analysis.summary).toBe('Sau khi hạ bậc');
    expect(srv.requests).toHaveLength(2);
    expect(srv.requests[1].body.response_format.type).toBe('json_object');
  });

  it('explicit mode does not fall back and reports a helpful 400 error', async () => {
    const srv = await startServer((_req, res) => openAiError(res, 400, 'response_format json_object not supported'));
    await expect(
      analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url, { jsonMode: 'json_object' }))
    ).rejects.toThrow(/HTTP 400.*Tự động/s);
    expect(srv.requests).toHaveLength(1);
    expect(srv.requests[0].body.response_format).toEqual({ type: 'json_object' });
  });

  it('does not step down on 401 and reports an auth error', async () => {
    const srv = await startServer((_req, res) => openAiError(res, 401, 'Incorrect API key provided'));
    await expect(analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url))).rejects.toThrow(/401/);
    expect(srv.requests).toHaveLength(1);
  });

  it('reports a schema error after every tier returns unusable output', async () => {
    const srv = await startServer((_req, res) => sendJson(res, 200, chatCompletion('vẫn không phải json')));
    await expect(analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url))).rejects.toThrow(/không đúng định dạng JSON/);
    expect(srv.requests).toHaveLength(3);
  });

  it('stops immediately on a refusal', async () => {
    const srv = await startServer((_req, res) => sendJson(res, 200, chatCompletion(null, { refusal: 'policy refusal' })));
    await expect(analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url))).rejects.toThrow(/từ chối/);
    expect(srv.requests).toHaveLength(1);
  });

  it('supports content arrays, keyless endpoints and marks truncated invalid output', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(
        res,
        200,
        chatCompletion([{ type: 'text', text: JSON.stringify(analysis('Từ mảng content')) }], { model: 'local-model' })
      );
    });
    const result = await analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(srv.url, { apiKey: null }));
    expect(result.analysis.summary).toBe('Từ mảng content');
    expect(result.model).toBe('local-model');
    expect(srv.requests[0].headers.authorization).toBe('Bearer not-needed');

    const truncated = await startServer((_req, res) => {
      sendJson(res, 200, chatCompletion('{"summary": "bị cắt', { finish: 'length' }));
    });
    await expect(
      analyzeWithOpenAiCompatible(PROMPT, 'live', openAiCfg(truncated.url, { jsonMode: 'none' }))
    ).rejects.toThrow(/không đúng định dạng JSON/);
  });

  it('tests the connection via /models, falling back to a minimal chat completion', async () => {
    const listOnly = await startServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        sendJson(res, 200, {
          object: 'list',
          data: [
            { id: 'mock-gpt', object: 'model', created: 1700000000, owned_by: 'mock' },
            { id: 'other-model', object: 'model', created: 1700000000, owned_by: 'mock' }
          ]
        });
        return;
      }
      openAiError(res, 404, 'unexpected');
    });
    const ok = await testOpenAiCompatible(openAiCfg(listOnly.url));
    expect(ok.ok).toBe(true);
    expect(listOnly.requests).toHaveLength(1);
    expect(listOnly.requests[0].url).toBe('/v1/models');

    const chatFallback = await startServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        sendJson(res, 404, { error: { message: 'not found', type: 'invalid_request_error' } });
        return;
      }
      sendJson(res, 200, chatCompletion('OK', { model: 'mock-gpt' }));
    });
    const fallbackResult = await testOpenAiCompatible(openAiCfg(chatFallback.url));
    expect(fallbackResult.ok).toBe(true);
    expect(chatFallback.requests.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /v1/models', 'POST /v1/chat/completions']);
    expect(chatFallback.requests[1].body.messages).toEqual([{ role: 'user', content: 'Reply with OK.' }]);
    expect(chatFallback.requests[1].body.response_format).toBeUndefined();

    const authFail = await startServer((_req, res) => openAiError(res, 401, 'bad key'));
    const failed = await testOpenAiCompatible(openAiCfg(authFail.url));
    expect(failed.ok).toBe(false);
    expect(failed.message).toMatch(/401/);
    expect(authFail.requests).toHaveLength(1);
  });

  it('lists models sorted and unique, and explains unsupported /models', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, {
        object: 'list',
        data: [
          { id: 'zeta', object: 'model' },
          { id: 'alpha', object: 'model' },
          { id: 'alpha', object: 'model' }
        ]
      });
    });
    expect(await listOpenAiCompatibleModels(openAiCfg(srv.url, { model: '' }))).toEqual(['alpha', 'zeta']);

    const unsupported = await startServer((_req, res) => openAiError(res, 404, 'no models endpoint'));
    await expect(listOpenAiCompatibleModels(openAiCfg(unsupported.url, { model: '' }))).rejects.toThrow(/không hỗ trợ liệt kê model/);
  });
});

// ============================================================================
// Anthropic-compatible provider (custom endpoint)
// ============================================================================
describe('Anthropic-compatible provider (custom endpoint)', () => {
  it('uses messages.create with output_config.format, x-api-key auth and no native-only params', async () => {
    const srv = await startServer((req, res) => {
      if (!req.body.output_config?.format) {
        anthropicError(res, 400, 'missing structured format');
        return;
      }
      sendJson(res, 200, anthropicMessage(JSON.stringify(analysis('Từ anthropic custom'))));
    });
    const result = await analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(srv.url));
    expect(result.analysis.summary).toBe('Từ anthropic custom');
    expect(result.usage).toEqual({ inputTokens: 12, outputTokens: 7 });
    expect(srv.requests).toHaveLength(1);

    const req = srv.requests[0];
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/messages');
    expect(req.headers['x-api-key']).toBe('custom-key');
    expect(req.headers.authorization).toBeUndefined();
    expect(String(req.headers['anthropic-beta'] || '')).not.toContain('server-side-fallback');
    expect(req.body.model).toBe('custom-claude');
    expect(req.body.max_tokens).toBe(16000);
    expect(req.body.system).toBe('SYS_PROMPT');
    expect(req.body.messages).toEqual([{ role: 'user', content: 'USER_PROMPT' }]);
    expect(req.body.fallbacks).toBeUndefined();
    expect(req.body.output_config.effort).toBeUndefined();
    expect(req.body.output_config.format.type).toBe('json_schema');
  });

  it('auto mode falls back to plain messages when output_config.format is rejected', async () => {
    const srv = await startServer((req, res) => {
      if (req.body.output_config) {
        anthropicError(res, 400, 'output_config.format is not supported by this gateway');
        return;
      }
      sendJson(res, 200, anthropicMessage('```json\n' + JSON.stringify(analysis('Từ plain anthropic')) + '\n```'));
    });
    const result = await analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(srv.url));
    expect(result.analysis.summary).toBe('Từ plain anthropic');
    expect(srv.requests).toHaveLength(2);
    expect(srv.requests[0].body.output_config.format).toBeTruthy();
    expect(srv.requests[1].body.output_config).toBeUndefined();
    expect(srv.requests[1].body.messages[0].content).toContain(OUTPUT_FORMAT_INSTRUCTION);
  });

  it('explicit json_schema mode reports unsupported structured output without falling back', async () => {
    const srv = await startServer((_req, res) => anthropicError(res, 400, 'output_config not supported'));
    await expect(
      analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(srv.url, { jsonMode: 'json_schema' }))
    ).rejects.toThrow(/Tự động/);
    expect(srv.requests).toHaveLength(1);
  });

  it('retries with max_tokens=4096 when the endpoint rejects the 16k limit', async () => {
    const srv = await startServer((req, res) => {
      if (req.body.max_tokens > 4096) {
        anthropicError(res, 400, `max_tokens: ${req.body.max_tokens} > 4096, which is the maximum allowed number of output tokens`);
        return;
      }
      sendJson(res, 200, anthropicMessage(JSON.stringify(analysis('Sau khi giảm max_tokens'))));
    });
    const result = await analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(srv.url, { jsonMode: 'none' }));
    expect(result.analysis.summary).toBe('Sau khi giảm max_tokens');
    expect(srv.requests).toHaveLength(2);
    expect(srv.requests[0].body.max_tokens).toBe(16000);
    expect(srv.requests[1].body.max_tokens).toBe(4096);
    expect(srv.requests[1].body.output_config).toBeUndefined();
    expect(srv.requests[1].body.messages[0].content).toContain(OUTPUT_FORMAT_INSTRUCTION);
  });

  it('supports Bearer auth for custom gateways', async () => {
    const srv = await startServer((_req, res) => sendJson(res, 200, anthropicMessage(JSON.stringify(analysis('Bearer OK')))));
    const result = await analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(srv.url, { authMode: 'bearer', apiKey: 'bearer-key' }));
    expect(result.analysis.summary).toBe('Bearer OK');
    const req = srv.requests[0];
    expect(req.headers.authorization).toBe('Bearer bearer-key');
    expect(req.headers['x-api-key']).toBeUndefined();
  });

  it('allows keyless custom endpoints via a placeholder credential', async () => {
    const srv = await startServer((_req, res) => sendJson(res, 200, anthropicMessage(JSON.stringify(analysis('Keyless OK')))));
    const result = await analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(srv.url, { apiKey: null }));
    expect(result.analysis.summary).toBe('Keyless OK');
    expect(srv.requests).toHaveLength(1);
  });

  it('maps refusal and auth errors to friendly Vietnamese messages', async () => {
    const refusalSrv = await startServer((_req, res) => sendJson(res, 200, anthropicMessage('', { stop: 'refusal', content: [] })));
    await expect(analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(refusalSrv.url))).rejects.toThrow(/từ chối/);
    expect(refusalSrv.requests).toHaveLength(1);

    const authSrv = await startServer((_req, res) => anthropicError(res, 401, 'invalid x-api-key'));
    await expect(analyzeWithAnthropic(PROMPT, 'live', anthropicCfg(authSrv.url))).rejects.toThrow(/401/);
    expect(authSrv.requests).toHaveLength(1);
  });

  it('tests the connection via /v1/models, falls back to a tiny message, and lists models', async () => {
    const withList = await startServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        sendJson(res, 200, {
          data: [
            { type: 'model', id: 'custom-claude', display_name: 'Custom Claude', created_at: '2026-01-01T00:00:00Z' },
            { type: 'model', id: 'another-model', display_name: 'Another', created_at: '2026-01-01T00:00:00Z' }
          ],
          has_more: false,
          first_id: 'custom-claude',
          last_id: 'another-model'
        });
        return;
      }
      anthropicError(res, 404, 'unexpected');
    });
    const ok = await testAnthropicCompatible(anthropicCfg(withList.url));
    expect(ok.ok).toBe(true);
    expect(withList.requests).toHaveLength(1);
    expect(withList.requests[0].url).toBe('/v1/models');
    expect(await listAnthropicModels(anthropicCfg(withList.url, { model: '' }))).toEqual(['another-model', 'custom-claude']);

    const fallback = await startServer((req, res) => {
      if (req.method === 'GET' && req.url === '/v1/models') {
        anthropicError(res, 404, 'not found');
        return;
      }
      sendJson(res, 200, anthropicMessage('OK'));
    });
    const fallbackResult = await testAnthropicCompatible(anthropicCfg(fallback.url));
    expect(fallbackResult.ok).toBe(true);
    expect(fallback.requests.map((r) => `${r.method} ${r.url}`)).toEqual(['GET /v1/models', 'POST /v1/messages']);
    expect(fallback.requests[1].body.max_tokens).toBe(64);

    const unsupportedList = await startServer((_req, res) => anthropicError(res, 404, 'no models endpoint'));
    await expect(listAnthropicModels(anthropicCfg(unsupportedList.url, { model: '' }))).rejects.toThrow(/không hỗ trợ liệt kê model/);
  });
});


// ============================================================================
// Plain-text answers (selection translate / ask AI)
// ============================================================================
describe('plain-text ask helpers', () => {
  const askPrompt = { system: 'ASK_SYSTEM', user: 'ASK_USER' };

  it('OpenAI-compatible ask sends a free-form chat completion (no JSON schema)', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, chatCompletion('Câu trả lời ngắn gọn.', { model: 'mock-gpt-2026' }));
    });
    const answer = await askWithOpenAiCompatible(askPrompt, openAiCfg(srv.url));
    expect(answer).toEqual({ text: 'Câu trả lời ngắn gọn.', model: 'mock-gpt-2026' });
    expect(srv.requests).toHaveLength(1);
    const body = srv.requests[0].body;
    expect(body.messages).toEqual([
      { role: 'system', content: 'ASK_SYSTEM' },
      { role: 'user', content: 'ASK_USER' }
    ]);
    expect(body.response_format).toBeUndefined();
    expect(body.tools).toBeUndefined();
    expect(body.temperature).toBeUndefined();
  });

  it('OpenAI-compatible ask surfaces refusals and empty answers as friendly errors', async () => {
    const refusal = await startServer((_req, res) => sendJson(res, 200, chatCompletion(null, { refusal: 'nope' })));
    await expect(askWithOpenAiCompatible(askPrompt, openAiCfg(refusal.url))).rejects.toThrow(/từ chối trả lời/);
    const empty = await startServer((_req, res) => sendJson(res, 200, chatCompletion('   ')));
    await expect(askWithOpenAiCompatible(askPrompt, openAiCfg(empty.url))).rejects.toThrow(/nội dung rỗng/);
  });

  it('Anthropic ask uses messages.create without structured output', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, anthropicMessage('Giải thích ngắn.', { model: 'custom-claude' }));
    });
    const answer = await askWithAnthropic(askPrompt, anthropicCfg(srv.url));
    expect(answer).toEqual({ text: 'Giải thích ngắn.', model: 'custom-claude' });
    const req = srv.requests[0];
    expect(req.url).toBe('/v1/messages');
    expect(req.body.system).toBe('ASK_SYSTEM');
    expect(req.body.messages).toEqual([{ role: 'user', content: 'ASK_USER' }]);
    expect(req.body.max_tokens).toBe(1200);
    expect(req.body.output_config).toBeUndefined();
    expect(req.body.temperature).toBeUndefined();
  });

  it('Anthropic ask reports refusals clearly', async () => {
    const srv = await startServer((_req, res) => {
      sendJson(res, 200, { ...anthropicMessage(''), stop_reason: 'refusal', content: [] });
    });
    await expect(askWithAnthropic(askPrompt, anthropicCfg(srv.url))).rejects.toThrow(/từ chối trả lời/);
  });
});
