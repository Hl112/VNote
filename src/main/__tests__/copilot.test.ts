import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  const state: {
    clients: any[];
    sessions: any[];
    sends: { options: any; timeout?: number }[];
    deleted: string[];
    disconnected: string[];
    authStatus: { isAuthenticated: boolean; authType?: string; login?: string; statusMessage?: string };
    models: { id: string; name?: string }[];
    quota: any;
    quotaError: Error | null;
    startError: Error | null;
    onSend: ((options: any, session: any) => Promise<any>) | null;
    sessionSeq: number;
  } = {
    clients: [],
    sessions: [],
    sends: [],
    deleted: [],
    disconnected: [],
    authStatus: { isAuthenticated: true, authType: 'token', login: 'octocat' },
    models: [
      { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' },
      { id: 'gpt-6', name: 'GPT-6' }
    ],
    quota: {
      quotaSnapshots: {
        premium_interactions: {
          entitlementRequests: 300,
          usedRequests: 42,
          remainingPercentage: 86,
          isUnlimitedEntitlement: false,
          resetDate: '2027-01-01T00:00:00Z'
        }
      }
    },
    quotaError: null,
    startError: null,
    onSend: null,
    sessionSeq: 0
  };

  class CopilotClient {
    options: any;
    startCalls = 0;
    stopCalls = 0;
    forceStopCalls = 0;
    listModelsCalls = 0;
    rpc: any;

    constructor(options: any) {
      this.options = options;
      state.clients.push(this);
      this.rpc = {
        account: {
          getQuota: vi.fn(async () => {
            if (state.quotaError) throw state.quotaError;
            return state.quota;
          })
        }
      };
    }

    async start() {
      this.startCalls += 1;
      if (state.startError) throw state.startError;
    }

    async stop() {
      this.stopCalls += 1;
      return [];
    }

    async forceStop() {
      this.forceStopCalls += 1;
    }

    async getAuthStatus() {
      return state.authStatus;
    }

    async listModels() {
      this.listModelsCalls += 1;
      return state.models;
    }

    async createSession(config: any) {
      state.sessionSeq += 1;
      const handlers = new Map<string, ((event: any) => void)[]>();
      const session: any = {
        sessionId: `sess-${state.sessionSeq}`,
        config,
        handlers,
        emit(type: string, event: any) {
          for (const fn of handlers.get(type) ?? []) fn(event);
        },
        on(type: string, handler: (event: any) => void) {
          const list = handlers.get(type) ?? [];
          list.push(handler);
          handlers.set(type, list);
          return () => {
            handlers.set(
              type,
              (handlers.get(type) ?? []).filter((h2) => h2 !== handler)
            );
          };
        },
        sendAndWait: vi.fn(async (options: any, timeout?: number) => {
          state.sends.push({ options, timeout });
          if (state.onSend) return state.onSend(options, session);
          return { data: { content: 'OK', model: config.model } };
        }),
        disconnect: vi.fn(async () => {
          state.disconnected.push(session.sessionId);
        })
      };
      state.sessions.push(session);
      return session;
    }

    async deleteSession(id: string) {
      state.deleted.push(id);
    }
  }

  const RuntimeConnection = {
    forSpawnedStdio: vi.fn((opts: any) => ({ kind: 'spawned-stdio', ...opts })),
    forDefault: vi.fn((opts: any) => ({ kind: 'in-process', ...opts }))
  };

  return { state, CopilotClient, RuntimeConnection };
});

vi.mock('@microsoft/copilot-sdk', () => ({
  CopilotClient: h.CopilotClient,
  RuntimeConnection: h.RuntimeConnection
}));

vi.mock('electron', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  return {
    app: {
      isPackaged: false,
      getPath: () => path.join(os.tmpdir(), `vnote-copilot-unit-${process.pid}`),
      getAppPath: () => process.cwd()
    },
    safeStorage: {
      isEncryptionAvailable: () => false,
      encryptString: () => Buffer.alloc(0),
      decryptString: () => ''
    }
  };
});

import { mkdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AnalysisPrompt } from '../ai/prompt';
import {
  analyzeWithCopilot,
  askWithCopilot,
  getCopilotStatus,
  listCopilotModels,
  mapCopilotError,
  resetCopilotStateForTests,
  stopCopilot,
  testCopilotConnection,
  validateCopilotToken,
  type CopilotRuntimeConfig
} from '../ai/copilot';
import {
  applySettingsPatch,
  clearStoredSecret,
  getCopilotToken,
  getCopilotTokenInfo,
  getPublicSettings,
  loadPrefs
} from '../settings';
import { AiUserError, SchemaFailureError } from '../ai/schema';

const RAW_ANALYSIS = {
  summary: 'Tóm tắt từ Copilot',
  keyPoints: ['Điểm 1'],
  decisions: ['Quyết định 1'],
  actionItems: [{ task: 'Gửi báo cáo', owner: 'Bạn', deadline: '08/01' }],
  openQuestions: ['Câu hỏi mở?'],
  suggestions: [
    { kind: 'answer', priority: 'high', title: 'Trả lời', detail: 'Chi tiết', sayThis: 'I will confirm.' }
  ]
};

const PROMPT: AnalysisPrompt = { system: 'SYSTEM PROMPT VNOTE', user: 'USER PROMPT VNOTE' };

const TOKEN_CFG: CopilotRuntimeConfig = { model: 'claude-sonnet-5-6', token: 'github_pat_test_token', tokenSource: 'stored' };

const testDir = path.join(os.tmpdir(), `vnote-copilot-unit-${process.pid}`);

function okSend(content: string, model = 'claude-sonnet-5-6') {
  return async (_options: any, session: any) => {
    session.emit('assistant.usage', {
      agentId: undefined,
      data: { inputTokens: 120, outputTokens: 45, model }
    });
    return { data: { content, model } };
  };
}

beforeEach(() => {
  rmSync(testDir, { recursive: true, force: true });
  mkdirSync(testDir, { recursive: true });
  h.state.clients.length = 0;
  h.state.sessions.length = 0;
  h.state.sends.length = 0;
  h.state.deleted.length = 0;
  h.state.disconnected.length = 0;
  h.state.sessionSeq = 0;
  h.state.authStatus = { isAuthenticated: true, authType: 'token', login: 'octocat' };
  h.state.models = [
    { id: 'claude-sonnet-5-6', name: 'Claude Sonnet 5.6' },
    { id: 'gpt-6', name: 'GPT-6' }
  ];
  h.state.quota = {
    quotaSnapshots: {
      premium_interactions: {
        entitlementRequests: 300,
        usedRequests: 42,
        remainingPercentage: 86,
        isUnlimitedEntitlement: false,
        resetDate: '2027-01-01T00:00:00Z'
      }
    }
  };
  h.state.quotaError = null;
  h.state.startError = null;
  h.state.onSend = null;
  resetCopilotStateForTests();
  h.RuntimeConnection.forSpawnedStdio.mockClear();
  delete process.env.VNOTE_COPILOT_FAKE;
  delete process.env.VNOTE_COPILOT_FAKE_MODE;
  delete process.env.VNOTE_COPILOT_FAKE_LOGIN;
  delete process.env.COPILOT_GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
  delete process.env.COPILOT_HOME;
});

afterEach(async () => {
  await stopCopilot();
  resetCopilotStateForTests();
  delete process.env.VNOTE_COPILOT_FAKE;
  delete process.env.VNOTE_COPILOT_FAKE_MODE;
  delete process.env.VNOTE_COPILOT_FAKE_LOGIN;
  delete process.env.COPILOT_GITHUB_TOKEN;
  delete process.env.GH_TOKEN;
  delete process.env.GITHUB_TOKEN;
});

afterAll(() => {
  rmSync(testDir, { recursive: true, force: true });
});

describe('Copilot token validation & auth options', () => {
  it('rejects classic ghp_ PATs and accepts fine-grained / OAuth tokens', () => {
    expect(validateCopilotToken('ghp_123')).toContain('Classic PAT');
    expect(validateCopilotToken('github_pat_abc')).toBeNull();
    expect(validateCopilotToken('gho_abc')).toBeNull();
    expect(validateCopilotToken('ghu_abc')).toBeNull();
    expect(validateCopilotToken('')).toBeNull();
    expect(validateCopilotToken(null)).toBeNull();
  });

  it('creates an empty-mode spawned runtime with the stored token and caches model listings', async () => {
    const models = await listCopilotModels(TOKEN_CFG);
    expect(models).toEqual(['auto', 'claude-sonnet-5-6', 'gpt-6']);
    expect(h.state.clients).toHaveLength(1);
    const client = h.state.clients[0];
    expect(client.startCalls).toBe(1);
    expect(client.options.mode).toBe('empty');
    expect(client.options.github).toEqual({ token: 'github_pat_test_token' });
    expect(client.options.runtime).toMatchObject({ kind: 'spawned-stdio' });
    expect(client.options.runtime.baseDirectory).toContain('.copilot');
    expect(h.RuntimeConnection.forSpawnedStdio).toHaveBeenCalledTimes(1);
    expect(client.rpc).toBeDefined();

    // Second call uses both the client cache and the model cache.
    expect(await listCopilotModels(TOKEN_CFG)).toEqual(['auto', 'claude-sonnet-5-6', 'gpt-6']);
    expect(h.state.clients).toHaveLength(1);
    expect(client.listModelsCalls).toBe(1);
  });

  it('uses the logged-in Copilot CLI user when no token is configured', async () => {
    const models = await listCopilotModels({ model: 'auto', token: null, tokenSource: null });
    expect(models[0]).toBe('auto');
    expect(h.state.clients[0].options.github).toEqual({ useLoggedInUser: true });
  });

  it('recreates the client (and stops the old one) when the token changes, and clears model cache', async () => {
    await listCopilotModels(TOKEN_CFG);
    const first = h.state.clients[0];
    await listCopilotModels({ ...TOKEN_CFG, token: 'github_pat_other_token' });
    expect(h.state.clients).toHaveLength(2);
    expect(first.stopCalls).toBe(1);
    expect(h.state.clients[1].listModelsCalls).toBe(1);
    expect(h.state.clients[1].options.github).toEqual({ token: 'github_pat_other_token' });
    await stopCopilot();
    expect(h.state.clients[1].stopCalls).toBe(1);
  });

  it('rejects ghp_ tokens before starting the runtime', async () => {
    await expect(listCopilotModels({ model: 'auto', token: 'ghp_bad', tokenSource: 'stored' })).rejects.toThrow(/Classic PAT/);
    expect(h.state.clients).toHaveLength(0);
  });
});

describe('analyzeWithCopilot', () => {
  it('creates an isolated empty-mode session (no tools, replaced system prompt) and parses the JSON analysis', async () => {
    h.state.onSend = okSend(JSON.stringify(RAW_ANALYSIS));
    const result = await analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG);

    expect(h.state.sessions).toHaveLength(1);
    const session = h.state.sessions[0];
    expect(session.config).toMatchObject({
      model: 'claude-sonnet-5-6',
      systemMessage: { mode: 'replace', content: 'SYSTEM PROMPT VNOTE' },
      tools: { availableTools: [] },
      state: {
        infiniteSessions: { enabled: false },
        memory: { enabled: false },
        enableCrossSessionStore: false,
        embeddingCacheStorage: 'in-memory'
      }
    });
    expect(session.config.permissions).toBeUndefined();
    expect(session.config.mcp).toBeUndefined();

    expect(h.state.sends).toHaveLength(1);
    expect(h.state.sends[0].timeout).toBe(60_000);
    expect(h.state.sends[0].options.prompt).toContain('USER PROMPT VNOTE');
    expect(h.state.sends[0].options.prompt).toContain('ĐỊNH DẠNG ĐẦU RA BẮT BUỘC');

    expect(result.analysis.summary).toBe('Tóm tắt từ Copilot');
    expect(result.analysis.actionItems).toEqual([{ task: 'Gửi báo cáo', owner: 'Bạn', deadline: '08/01' }]);
    expect(result.analysis.suggestions).toHaveLength(1);
    expect(result.analysis.suggestions[0]).toMatchObject({ kind: 'answer', priority: 'high', sayThis: 'I will confirm.' });
    expect(result.usage).toEqual({ inputTokens: 120, outputTokens: 45 });
    expect(result.model).toBe('claude-sonnet-5-6');

    // Session is disconnected and deleted from disk after use.
    expect(session.disconnect).toHaveBeenCalledTimes(1);
    expect(h.state.deleted).toEqual([session.sessionId]);
  });

  it('defaults to the "auto" model when the configured model is blank', async () => {
    h.state.onSend = okSend(JSON.stringify(RAW_ANALYSIS), 'auto');
    const result = await analyzeWithCopilot(PROMPT, 'live', { model: '  ', token: 'github_pat_x', tokenSource: 'stored' });
    expect(h.state.sessions[0].config.model).toBe('auto');
    expect(result.model).toBe('auto');
  });

  it('does not attribute sub-agent usage events to the turn usage', async () => {
    h.state.onSend = async (_options: any, session: any) => {
      session.emit('assistant.usage', { agentId: 'sub-agent-1', data: { inputTokens: 900, outputTokens: 900, model: 'x' } });
      return { data: { content: JSON.stringify(RAW_ANALYSIS), model: 'gpt-6' } };
    };
    const result = await analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG);
    expect(result.usage).toBeNull();
    expect(result.model).toBe('gpt-6');
  });

  it('retries once with a JSON-only reminder when the first reply is not valid JSON', async () => {
    let calls = 0;
    h.state.onSend = async (_options: any, session: any) => {
      calls += 1;
      session.emit('assistant.usage', { data: { inputTokens: 10, outputTokens: 5, model: 'claude-sonnet-5-6' } });
      return calls === 1
        ? { data: { content: 'Xin lỗi, đây không phải JSON.', model: 'claude-sonnet-5-6' } }
        : { data: { content: '```json\n' + JSON.stringify(RAW_ANALYSIS) + '\n```', model: 'claude-sonnet-5-6' } };
    };
    const result = await analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG);
    expect(h.state.sends).toHaveLength(2);
    expect(h.state.sends[1].options.prompt).toContain('JSON hợp lệ');
    expect(result.analysis.summary).toBe('Tóm tắt từ Copilot');
    // Usage is summed across both model calls.
    expect(result.usage).toEqual({ inputTokens: 20, outputTokens: 10 });
  });

  it('throws SchemaFailureError when both attempts return invalid JSON and still cleans up', async () => {
    h.state.onSend = async () => ({ data: { content: 'not json at all', model: 'claude-sonnet-5-6' } });
    await expect(analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG)).rejects.toBeInstanceOf(SchemaFailureError);
    expect(h.state.sends).toHaveLength(2);
    expect(h.state.sessions[0].disconnect).toHaveBeenCalledTimes(1);
    expect(h.state.deleted).toHaveLength(1);
  });

  it('treats an empty reply as a schema failure (with retry)', async () => {
    h.state.onSend = async () => ({ data: { content: '   ', model: 'claude-sonnet-5-6' } });
    await expect(analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG)).rejects.toBeInstanceOf(SchemaFailureError);
    expect(h.state.sends).toHaveLength(1);
    expect(h.state.deleted).toHaveLength(1);
  });

  it('maps runtime/auth/quota/model/timeout errors to friendly Vietnamese messages', async () => {
    h.state.startError = new Error('Failed to start copilot runtime: ENOENT');
    await expect(analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG)).rejects.toThrow(/COPILOT_CLI_PATH/);
    expect(h.state.clients[0].forceStopCalls).toBe(1);

    // Recover the client after a failed start.
    h.state.startError = null;
    h.state.onSend = async () => {
      throw new Error('Request failed: 401 Unauthorized');
    };
    await expect(analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG)).rejects.toThrow(/Chưa đăng nhập GitHub Copilot/);

    h.state.onSend = async () => {
      throw new Error('429 Too Many Requests: premium request quota exceeded');
    };
    await expect(analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG)).rejects.toThrow(/quota/);

    h.state.onSend = async () => {
      throw new Error('The model gpt-404 is not available for this account');
    };
    await expect(analyzeWithCopilot(PROMPT, 'live', { ...TOKEN_CFG, model: 'gpt-404' })).rejects.toThrow(/không khả dụng/);

    h.state.onSend = async () => {
      throw new Error('Timed out waiting for session.idle');
    };
    await expect(analyzeWithCopilot(PROMPT, 'live', TOKEN_CFG)).rejects.toThrow(/quá lâu/);
    expect(h.state.disconnected.length).toBe(h.state.sessions.length);
  });

  it('mapCopilotError handles direct errors and refusal messages', () => {
    expect(mapCopilotError(new Error('Forbidden: Copilot subscription required'))).toMatch(/chưa có quyền|quyền/);
    expect(mapCopilotError(new Error('not entitled'))).toMatch(/Copilot/);
    expect(mapCopilotError(new Error('weird failure'))).toContain('weird failure');
    expect(mapCopilotError(new SchemaFailureError('bad json'))).toContain('JSON');
    expect(mapCopilotError(new AiUserError('friendly'))).toBe('friendly');
  });
});

describe('testCopilotConnection', () => {
  it('verifies auth, lists models, sends a short probe and reports quota', async () => {
    h.state.onSend = async () => ({ data: { content: 'OK', model: 'auto' } });
    const res = await testCopilotConnection({ model: 'auto', token: 'github_pat_x', tokenSource: 'stored' });
    expect(res.ok).toBe(true);
    expect(res.message).toContain('Kết nối GitHub Copilot thành công');
    expect(res.message).toContain('octocat');
    expect(res.message).toContain('model auto');
    expect(res.message).toContain('258/300');
    expect(res.message).toContain('OK');
    expect(h.state.sessions[0].config.tools).toEqual({ availableTools: [] });
    expect(h.state.sends[0].timeout).toBe(30_000);
    expect(h.state.sessions[0].disconnect).toHaveBeenCalledTimes(1);
    expect(h.state.deleted).toHaveLength(1);
  });

  it('returns a friendly failure when not authenticated', async () => {
    h.state.authStatus = { isAuthenticated: false };
    const res = await testCopilotConnection({ model: 'auto', token: null, tokenSource: null });
    expect(res.ok).toBe(false);
    expect(res.message).toContain('Chưa đăng nhập GitHub Copilot');
    expect(h.state.sessions).toHaveLength(0);
  });

  it('returns a friendly failure for runtime/auth errors and ghp_ tokens', async () => {
    const classic = await testCopilotConnection({ model: 'auto', token: 'ghp_bad', tokenSource: 'stored' });
    expect(classic.ok).toBe(false);
    expect(classic.message).toContain('Classic PAT');

    h.state.startError = new Error('spawn ENOENT');
    const failed = await testCopilotConnection({ model: 'auto', token: 'github_pat_x', tokenSource: 'stored' });
    expect(failed.ok).toBe(false);
    expect(failed.message).toContain('COPILOT_CLI_PATH');
  });
});

describe('getCopilotStatus', () => {
  it('reports login, auth source, models and quota', async () => {
    const status = await getCopilotStatus({ model: 'auto', token: 'github_pat_x', tokenSource: 'env' });
    expect(status.runtimeAvailable).toBe(true);
    expect(status.authenticated).toBe(true);
    expect(status.authSource).toBe('env');
    expect(status.login).toBe('octocat');
    expect(status.models).toEqual(['auto', 'claude-sonnet-5-6', 'gpt-6']);
    expect(status.quota).toEqual([
      {
        type: 'premium_interactions',
        entitlement: 300,
        used: 42,
        remainingPercent: 86,
        unlimited: false,
        resetDate: '2027-01-01T00:00:00Z'
      }
    ]);
    expect(status.message).toContain('octocat');
  });

  it('detects ambient Copilot CLI login and unauthenticated state', async () => {
    const cli = await getCopilotStatus({ model: 'auto', token: null, tokenSource: null });
    expect(cli.authenticated).toBe(true);
    expect(cli.authSource).toBe('copilot-cli');

    resetCopilotStateForTests();
    h.state.clients.length = 0;
    h.state.authStatus = { isAuthenticated: false };
    const none = await getCopilotStatus({ model: 'auto', token: null, tokenSource: null });
    expect(none.authenticated).toBe(false);
    expect(none.authSource).toBe('none');
    expect(none.message).toContain('Chưa đăng nhập');
    expect(none.quota).toBeUndefined();
  });

  it('keeps working when quota is unavailable and reports runtime failures', async () => {
    h.state.quotaError = new Error('quota endpoint not supported');
    const status = await getCopilotStatus({ model: 'auto', token: 'github_pat_x', tokenSource: 'stored' });
    expect(status.authenticated).toBe(true);
    expect(status.quota).toBeUndefined();

    resetCopilotStateForTests();
    h.state.clients.length = 0;
    h.state.startError = new Error('spawn ENOENT');
    const failed = await getCopilotStatus({ model: 'auto', token: 'github_pat_x', tokenSource: 'stored' });
    expect(failed.runtimeAvailable).toBe(false);
    expect(failed.authenticated).toBe(false);
    expect(failed.message).toContain('COPILOT_CLI_PATH');
  });
});

describe('Copilot fake backend (E2E mode)', () => {
  it('responds without the SDK and reflects the configured model', async () => {
    process.env.VNOTE_COPILOT_FAKE = '1';
    const status = await getCopilotStatus({ model: 'auto', token: 'github_pat_fake', tokenSource: 'stored' });
    expect(status.authenticated).toBe(true);
    expect(status.authSource).toBe('stored-token');
    expect(status.quota?.[0].type).toBe('premium_interactions');

    const models = await listCopilotModels({ model: 'auto', token: 'github_pat_fake', tokenSource: 'stored' });
    expect(models).toEqual(['auto', 'claude-sonnet-5-6', 'gpt-6']);

    const res = await analyzeWithCopilot(PROMPT, 'live', {
      model: 'gpt-6',
      token: 'github_pat_fake',
      tokenSource: 'stored'
    });
    expect(res.analysis.summary).toContain('mock Copilot');
    expect(res.analysis.summary).toContain('gpt-6');
    expect(res.model).toBe('gpt-6');

    const test = await testCopilotConnection({ model: 'gpt-6', token: 'github_pat_fake', tokenSource: 'stored' });
    expect(test.ok).toBe(true);
    expect(test.message).toContain('tài khoản');
    expect(test.message).toContain('gpt-6');

    const answer = await askWithCopilot(
      { system: 'SYS', user: '# Đoạn được chọn\n"""\nXin chào\n"""' },
      { model: 'gpt-6', token: 'github_pat_fake', tokenSource: 'stored' }
    );
    expect(answer.model).toBe('gpt-6');
    expect(answer.text).toContain('mock');
  });

  it('supports error modes and unauthenticated status', async () => {
    process.env.VNOTE_COPILOT_FAKE = '1';
    const unauth = await getCopilotStatus({ model: 'auto', token: null, tokenSource: null });
    expect(unauth.authenticated).toBe(false);

    process.env.VNOTE_COPILOT_FAKE_MODE = 'quota-error';
    await expect(
      analyzeWithCopilot(PROMPT, 'live', { model: 'auto', token: 'github_pat_fake', tokenSource: 'stored' })
    ).rejects.toThrow(/hết quota/);
    const test = await testCopilotConnection({ model: 'auto', token: 'github_pat_fake', tokenSource: 'stored' });
    expect(test.ok).toBe(false);

    process.env.VNOTE_COPILOT_FAKE_MODE = 'runtime-error';
    const status = await getCopilotStatus({ model: 'auto', token: 'github_pat_fake', tokenSource: 'stored' });
    expect(status.runtimeAvailable).toBe(false);
  });
});

describe('settings integration for Copilot', () => {
  it('persists copilotModel and the encrypted-token patch, and exposes hints/sources', () => {
    const pub = applySettingsPatch({
      aiProvider: 'copilot',
      copilotModel: 'gpt-6',
      copilotToken: 'github_pat_abcdef1234'
    });
    expect(pub.aiProvider).toBe('copilot');
    expect(pub.copilotModel).toBe('gpt-6');
    expect(pub.hasCopilotToken).toBe(true);
    expect(pub.copilotTokenSource).toBe('settings');
    expect(pub.copilotTokenHint).toBe('••••1234');
    expect(pub.hasAiConfig).toBe(true);
    expect(getCopilotToken()).toBe('github_pat_abcdef1234');
    expect(getCopilotTokenInfo()).toMatchObject({ source: 'stored' });

    const cleared = applySettingsPatch({ clearCopilotKey: true });
    expect(cleared.hasCopilotToken).toBe(false);
    expect(cleared.copilotTokenSource).toBe(null);
    expect(cleared.aiProvider).toBe('copilot');
    expect(loadPrefs().copilotModel).toBe('gpt-6');
  });

  it('falls back to env tokens in precedence order and sanitizes copilot preferences', () => {
    clearStoredSecret('copilot');
    process.env.GH_TOKEN = 'github_pat_gh_token';
    expect(getCopilotTokenInfo()).toEqual({ token: 'github_pat_gh_token', source: 'env', envName: 'GH_TOKEN' });
    process.env.COPILOT_GITHUB_TOKEN = 'github_pat_priority';
    expect(getCopilotTokenInfo()).toEqual({ token: 'github_pat_priority', source: 'env', envName: 'COPILOT_GITHUB_TOKEN' });
    const pub = applySettingsPatch({ aiProvider: 'copilot', copilotModel: '   ' });
    expect(pub.copilotModel).toBe('auto');
    expect(pub.copilotTokenSource).toBe('env');
    expect(pub.copilotTokenHint).toBe('COPILOT_GITHUB_TOKEN');

    // Unknown provider values fall back to anthropic.
    const fallback = applySettingsPatch({ aiProvider: 'bogus' as any });
    expect(fallback.aiProvider).toBe('anthropic');
    expect(getPublicSettings().copilotModel).toBe('auto');
  });

  it('treats copilot as configured when a model is set (readiness helper)', async () => {
    const { isAiProviderConfigured, aiProviderLabel } = await import('../../shared/aiProvider');
    const base = {
      aiProvider: 'copilot' as const,
      anthropicBaseUrl: 'https://api.anthropic.com',
      anthropicModel: 'claude-opus-5-6',
      openaiBaseUrl: 'https://api.openai.com/v1',
      openaiModel: '',
      copilotModel: 'auto'
    };
    expect(isAiProviderConfigured(base, false)).toBe(true);
    expect(isAiProviderConfigured({ ...base, copilotModel: '   ' }, false)).toBe(false);
    expect(aiProviderLabel('copilot')).toBe('GitHub Copilot (SDK)');
  });
});
