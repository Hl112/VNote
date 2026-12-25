import { app } from 'electron';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { CopilotSession, Model as CopilotModel } from '@microsoft/copilot-sdk';
import type { CopilotQuota, CopilotStatus } from '../../shared/types';
import { promptOutputLanguages, withOutputFormatInstruction, type AnalysisPrompt, type PlainPrompt } from './prompt';
import {
  AiUserError,
  AnalysisRefusalError,
  SchemaFailureError,
  buildAnalysisSchema,
  normalizeAnalysis,
  parseAnalysisText,
  type PlainAnswer,
  type ProviderAnalysisResult
} from './schema';

export interface CopilotRuntimeConfig {
  model: string;
  token: string | null;
  tokenSource?: 'stored' | 'env' | null;
}

export interface CopilotBackend {
  analyze(prompt: AnalysisPrompt, mode: 'live' | 'final', cfg: CopilotRuntimeConfig): Promise<ProviderAnalysisResult>;
  ask(prompt: PlainPrompt, cfg: CopilotRuntimeConfig): Promise<PlainAnswer>;
  test(cfg: CopilotRuntimeConfig): Promise<{ ok: boolean; message: string }>;
  listModels(cfg: CopilotRuntimeConfig): Promise<string[]>;
  status(cfg: CopilotRuntimeConfig): Promise<CopilotStatus>;
  stop(): Promise<void>;
}

type CopilotSdk = typeof import('@microsoft/copilot-sdk');
type CopilotClientInstance = InstanceType<CopilotSdk['CopilotClient']>;

const ANALYSIS_TIMEOUT_MS = 60_000;
const TEST_TIMEOUT_MS = 30_000;
const MODEL_CACHE_MS = 5 * 60_000;
const MAX_LISTED_MODELS = 300;

const RETRY_PROMPT =
  'Phản hồi trước không phải JSON hợp lệ theo cấu trúc đã yêu cầu. Hãy trả lời lại: CHỈ một đối tượng JSON hợp lệ, không giải thích, không bọc trong markdown/code fence, đúng các khóa đã nêu (summary, keyPoints, decisions, actionItems, openQuestions, suggestions).';

const NO_TOOLS_STATE = {
  infiniteSessions: { enabled: false },
  memory: { enabled: false },
  enableCrossSessionStore: false,
  embeddingCacheStorage: 'in-memory' as const,
  skipEmbeddingRetrieval: true
};

function isFake(): boolean {
  return process.env.VNOTE_COPILOT_FAKE === '1';
}

async function fakeBackend(): Promise<CopilotBackend> {
  return (await import('./copilotFake')).copilotFake;
}

let sdkPromise: Promise<CopilotSdk> | null = null;

function loadSdk(): Promise<CopilotSdk> {
  if (!sdkPromise) {
    sdkPromise = import('@microsoft/copilot-sdk').catch((err) => {
      sdkPromise = null;
      throw err;
    });
  }
  return sdkPromise;
}

interface ClientState {
  key: string;
  client: CopilotClientInstance;
}

let state: ClientState | null = null;
let starting: Promise<ClientState> | null = null;
let modelCache: { key: string; at: number; models: string[] } | null = null;

/** Classic `ghp_` PATs are rejected by GitHub Copilot; fine-grained `github_pat_` (Copilot Requests) or OAuth tokens work. */
export function validateCopilotToken(token: string | null | undefined): string | null {
  const value = String(token ?? '').trim();
  if (!value) return null;
  if (value.startsWith('ghp_')) {
    return 'Classic PAT (ghp_…) không được GitHub Copilot hỗ trợ. Hãy tạo fine-grained PAT (github_pat_…) thuộc tài khoản cá nhân có quyền "Copilot Requests", hoặc đăng nhập Copilot CLI bằng lệnh "copilot login".';
  }
  return null;
}

function clientKey(token: string | null): string {
  return token ? `token:${token}` : 'ambient';
}

function copilotHome(): string {
  return process.env.COPILOT_HOME?.trim() || join(homedir(), '.copilot');
}

/**
 * In a packaged app the SDK platform package lives in app.asar.unpacked. Its default resolver returns
 * a virtual app.asar path, which Windows cannot spawn directly, so pass the real unpacked wrapper path.
 */
function packagedRuntimePath(): string | undefined {
  if (!app?.isPackaged) return undefined;
  const candidate = join(
    process.resourcesPath,
    'app.asar.unpacked',
    'node_modules',
    '@microsoft',
    'copilot-sdk-win32-x64',
    'prebuilds',
    'win32-x64',
    'copilot-runtime.exe'
  );
  return existsSync(candidate) ? candidate : undefined;
}

function friendlyRuntimeError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  if (
    lower.includes('cannot find module') ||
    lower.includes('err_module_not_found') ||
    lower.includes('enoent') ||
    lower.includes('spawn') ||
    lower.includes('runtime') ||
    lower.includes('failed to start')
  ) {
    return `Không khởi động được Copilot runtime. Hãy cài lại VNote (bản đóng gói cần @microsoft/copilot-sdk-win32-x64) hoặc đặt biến môi trường COPILOT_CLI_PATH tới Copilot CLI đã cài. Chi tiết: ${raw.slice(0, 240)}`;
  }
  return raw.slice(0, 320) || 'Lỗi không xác định từ Copilot runtime.';
}

export function mapCopilotError(err: unknown, cfg?: Pick<CopilotRuntimeConfig, 'model'>): string {
  if (err instanceof AiUserError) return err.message;
  if (err instanceof AnalysisRefusalError) return 'GitHub Copilot đã từ chối phân tích nội dung này.';
  if (err instanceof SchemaFailureError) return `Phản hồi Copilot không đúng định dạng JSON: ${err.message}`;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();

  if (
    lower.includes('not authenticated') ||
    lower.includes('unauthenticated') ||
    lower.includes('not logged in') ||
    lower.includes('login required') ||
    lower.includes('authentication') ||
    lower.includes('bad credentials') ||
    lower.includes('unauthorized') ||
    lower.includes('401') ||
    lower.includes('invalid token') ||
    lower.includes('token expired')
  ) {
    return 'Chưa đăng nhập GitHub Copilot hoặc token không hợp lệ. Nhập fine-grained PAT (github_pat_… có quyền "Copilot Requests") trong Cài đặt hoặc chạy "copilot login" trên máy rồi thử lại.';
  }
  if (
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('rate-limit') ||
    lower.includes('too many requests') ||
    lower.includes('429') ||
    lower.includes('premium request') ||
    lower.includes('ai credit') ||
    lower.includes('insufficient')
  ) {
    return 'GitHub Copilot đang giới hạn tần suất hoặc đã hết quota/AI credits. Kiểm tra quota trong Cài đặt và thử lại sau.';
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return 'GitHub Copilot phản hồi quá lâu (timeout). Thử lại hoặc chọn model nhanh hơn.';
  }
  if (lower.includes('not found') || lower.includes('unavailable') || lower.includes('unsupported model') || lower.includes('404')) {
    const model = cfg?.model?.trim();
    return `Model Copilot${model ? ` “${model}”` : ''} không khả dụng với tài khoản/gói của bạn. Bấm "Lấy model" để chọn model khác hoặc dùng "auto".`;
  }
  if (
    lower.includes('cannot find module') ||
    lower.includes('err_module_not_found') ||
    lower.includes('enoent') ||
    lower.includes('spawn') ||
    lower.includes('runtime') ||
    lower.includes('failed to start')
  ) {
    return friendlyRuntimeError(err);
  }
  if (lower.includes('403') || lower.includes('forbidden') || lower.includes('not entitled') || lower.includes('subscription')) {
    return 'Tài khoản GitHub này chưa có quyền dùng GitHub Copilot (hoặc token thiếu quyền "Copilot Requests"). Kiểm tra gói Copilot và quyền của token.';
  }
  return `GitHub Copilot báo lỗi: ${raw.slice(0, 320) || 'không rõ nguyên nhân'}`;
}

async function stopState(target: ClientState | null): Promise<void> {
  if (!target) return;
  try {
    const errors = await target.client.stop();
    if (Array.isArray(errors) && errors.length > 0) {
      await target.client.forceStop().catch(() => undefined);
    }
  } catch {
    try {
      await target.client.forceStop();
    } catch {
      // ignore
    }
  }
}

async function getClient(cfg: CopilotRuntimeConfig): Promise<ClientState> {
  const token = cfg.token?.trim() || null;
  const tokenProblem = validateCopilotToken(token);
  if (tokenProblem) throw new AiUserError(tokenProblem);
  const key = clientKey(token);

  for (let attempt = 0; attempt < 3; attempt++) {
    if (starting) {
      await starting.catch(() => undefined);
      continue;
    }
    if (state?.key === key) return state;

    if (state) {
      const old = state;
      state = null;
      await stopState(old);
      modelCache = null;
    }

    let sdk: CopilotSdk;
    try {
      sdk = await loadSdk();
    } catch (err) {
      throw new AiUserError(
        `Không tải được Copilot SDK (@microsoft/copilot-sdk): ${err instanceof Error ? err.message : 'thiếu module'}. Hãy chạy lại npm install hoặc cài lại VNote.`
      );
    }

    const explicitPath = process.env.COPILOT_CLI_PATH?.trim() || packagedRuntimePath();
    const runtime = sdk.RuntimeConnection.forSpawnedStdio({
      ...(explicitPath ? { path: explicitPath } : {}),
      baseDirectory: copilotHome(),
      sessionIdleTimeoutSeconds: 120
    });
    const client = new sdk.CopilotClient({
      mode: 'empty',
      runtime,
      github: token ? { token } : { useLoggedInUser: true }
    });
    const next: ClientState = { key, client };
    starting = (async () => {
      try {
        await client.start();
      } catch (err) {
        try {
          await client.forceStop();
        } catch {
          // ignore
        }
        throw err;
      }
      state = next;
      return next;
    })();
    try {
      const ready = await starting;
      return ready;
    } finally {
      starting = null;
    }
  }
  throw new AiUserError('Không khởi động được GitHub Copilot. Hãy thử lại.');
}

async function disposeSession(client: CopilotClientInstance, session: CopilotSession): Promise<void> {
  const id = session.sessionId;
  try {
    await session.disconnect();
  } catch {
    // ignore
  }
  try {
    await client.deleteSession(id);
  } catch {
    // ignore
  }
}

function modelId(model: CopilotModel | { id?: unknown } | null | undefined): string | null {
  const id = model && typeof model === 'object' ? (model as { id?: unknown }).id : null;
  return typeof id === 'string' && id.trim() ? id.trim() : null;
}

async function fetchModels(client: CopilotClientInstance): Promise<string[]> {
  const models = await client.listModels();
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const model of models ?? []) {
    const id = modelId(model);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= MAX_LISTED_MODELS) break;
  }
  return ['auto', ...ids.filter((id) => id !== 'auto')];
}

function createAnalysisSession(client: CopilotClientInstance, model: string, system: string): Promise<CopilotSession> {
  return client.createSession({
    model,
    systemMessage: { mode: 'replace', content: system },
    tools: { availableTools: [] },
    state: NO_TOOLS_STATE
  });
}

export async function analyzeWithCopilot(
  prompt: AnalysisPrompt,
  mode: 'live' | 'final',
  cfg: CopilotRuntimeConfig
): Promise<ProviderAnalysisResult> {
  if (isFake()) return (await fakeBackend()).analyze(prompt, mode, cfg);
  let session: CopilotSession | null = null;
  let client: CopilotClientInstance | null = null;
  try {
    const ready = await getClient(cfg);
    client = ready.client;
    const model = cfg.model.trim() || 'auto';
    const usage = { inputTokens: 0, outputTokens: 0, model: '' };

    session = await createAnalysisSession(client, model, prompt.system);
    session.on('assistant.usage', (event) => {
      if (event.agentId) return;
      const data = event.data;
      usage.inputTokens += typeof data.inputTokens === 'number' ? data.inputTokens : 0;
      usage.outputTokens += typeof data.outputTokens === 'number' ? data.outputTokens : 0;
      if (typeof data.model === 'string' && data.model) usage.model = data.model;
    });

    const output = promptOutputLanguages(prompt);
    const schema = buildAnalysisSchema(output);
    let response = await session.sendAndWait(
      { prompt: withOutputFormatInstruction(prompt.user, output) },
      ANALYSIS_TIMEOUT_MS
    );
    let text = String(response?.data?.content ?? '').trim();
    if (!text) throw new SchemaFailureError('Phản hồi rỗng.');

    let parsed;
    try {
      parsed = parseAnalysisText(text, schema);
    } catch (err) {
      if (!(err instanceof SchemaFailureError)) throw err;
      response = await session.sendAndWait({ prompt: RETRY_PROMPT }, ANALYSIS_TIMEOUT_MS);
      text = String(response?.data?.content ?? '').trim();
      if (!text) throw new SchemaFailureError('Phản hồi rỗng sau khi thử lại.');
      parsed = parseAnalysisText(text, schema);
    }

    const total =
      usage.inputTokens > 0 || usage.outputTokens > 0
        ? { inputTokens: usage.inputTokens, outputTokens: usage.outputTokens }
        : null;
    return {
      analysis: normalizeAnalysis(parsed, output),
      usage: total,
      model: response?.data?.model || usage.model || model
    };
  } catch (err) {
    if (err instanceof AiUserError || err instanceof SchemaFailureError || err instanceof AnalysisRefusalError) throw err;
    throw new AiUserError(mapCopilotError(err, cfg));
  } finally {
    if (session && client) await disposeSession(client, session);
  }
}

/** Free-form question (no JSON schema) for selection translation / questions. */
export async function askWithCopilot(prompt: PlainPrompt, cfg: CopilotRuntimeConfig): Promise<PlainAnswer> {
  if (isFake()) return (await fakeBackend()).ask(prompt, cfg);
  let session: CopilotSession | null = null;
  let client: CopilotClientInstance | null = null;
  try {
    const ready = await getClient(cfg);
    client = ready.client;
    const model = cfg.model.trim() || 'auto';
    session = await createAnalysisSession(client, model, prompt.system);
    const response = await session.sendAndWait({ prompt: prompt.user }, ANALYSIS_TIMEOUT_MS);
    const text = String(response?.data?.content ?? '').trim();
    if (!text) throw new AiUserError('GitHub Copilot trả về nội dung rỗng. Hãy thử lại hoặc đổi model.');
    return { text, model: response?.data?.model || model };
  } catch (err) {
    if (err instanceof AiUserError || err instanceof SchemaFailureError || err instanceof AnalysisRefusalError) throw err;
    throw new AiUserError(mapCopilotError(err, cfg));
  } finally {
    if (session && client) await disposeSession(client, session);
  }
}

async function fetchQuota(client: CopilotClientInstance): Promise<CopilotQuota[]> {
  const result = await client.rpc.account.getQuota({});
  const snapshots = result?.quotaSnapshots ?? {};
  const out: CopilotQuota[] = [];
  for (const [type, snap] of Object.entries(snapshots)) {
    if (!snap) continue;
    out.push({
      type,
      entitlement: typeof snap.entitlementRequests === 'number' ? snap.entitlementRequests : undefined,
      used: typeof snap.usedRequests === 'number' ? snap.usedRequests : undefined,
      remainingPercent: typeof snap.remainingPercentage === 'number' ? snap.remainingPercentage : undefined,
      unlimited: Boolean(snap.isUnlimitedEntitlement),
      resetDate: snap.resetDate
    });
  }
  out.sort((a, b) => {
    if (a.type === 'premium_interactions') return -1;
    if (b.type === 'premium_interactions') return 1;
    return a.type.localeCompare(b.type);
  });
  return out;
}

function quotaSentence(quota: CopilotQuota[] | undefined): string {
  const q = quota?.find((item) => item.type === 'premium_interactions') ?? quota?.[0];
  if (!q) return '';
  if (q.unlimited) return ' Quota: không giới hạn.';
  if (typeof q.entitlement === 'number' && typeof q.used === 'number') {
    const remaining = q.entitlement < 0 ? null : Math.max(0, q.entitlement - q.used);
    if (remaining !== null) return ` Quota còn ${remaining}/${q.entitlement} request.`;
    return ` Đã dùng ${q.used} request.`;
  }
  if (typeof q.remainingPercent === 'number') return ` Quota còn ${q.remainingPercent}%.`;
  return '';
}

function authSourceFor(cfg: CopilotRuntimeConfig, authenticated: boolean, authType?: string): CopilotStatus['authSource'] {
  if (cfg.tokenSource === 'env') return 'env';
  if (cfg.tokenSource === 'stored' || cfg.token) return 'stored-token';
  if (!authenticated) return 'none';
  // Ambient auth: env vars (handled by the runtime), stored Copilot CLI OAuth or gh CLI.
  if (authType === 'env') return 'env';
  return 'copilot-cli';
}

export async function testCopilotConnection(cfg: CopilotRuntimeConfig): Promise<{ ok: boolean; message: string }> {
  if (isFake()) return (await fakeBackend()).test(cfg);
  let session: CopilotSession | null = null;
  let client: CopilotClientInstance | null = null;
  try {
    const ready = await getClient(cfg);
    client = ready.client;
    const auth = await client.getAuthStatus();
    if (!auth.isAuthenticated) {
      return {
        ok: false,
        message:
          'Chưa đăng nhập GitHub Copilot. Nhập fine-grained PAT (github_pat_… có quyền "Copilot Requests") hoặc chạy "copilot login" trên máy rồi thử lại.'
      };
    }
    await client.listModels();
    const model = cfg.model.trim() || 'auto';
    session = await createAnalysisSession(
      client,
      model,
      'Bạn là bài kiểm tra kết nối. Chỉ trả lời đúng hai ký tự: OK.'
    );
    const response = await session.sendAndWait({ prompt: 'Reply with OK.' }, TEST_TIMEOUT_MS);
    const reply = String(response?.data?.content ?? '').trim();
    let quota: CopilotQuota[] | undefined;
    try {
      quota = await fetchQuota(client);
    } catch {
      quota = undefined;
    }
    const who = auth.login ? `tài khoản ${auth.login}` : 'đã đăng nhập';
    return {
      ok: true,
      message: `Kết nối GitHub Copilot thành công (${who} · model ${model}).${quotaSentence(quota)}${reply ? ` Phản hồi thử: “${reply.slice(0, 40)}”.` : ''}`
    };
  } catch (err) {
    return { ok: false, message: mapCopilotError(err, cfg) };
  } finally {
    if (session && client) await disposeSession(client, session);
  }
}

export async function listCopilotModels(cfg: CopilotRuntimeConfig): Promise<string[]> {
  if (isFake()) return (await fakeBackend()).listModels(cfg);
  const token = cfg.token?.trim() || null;
  const problem = validateCopilotToken(token);
  if (problem) throw new AiUserError(problem);
  const key = clientKey(token);
  if (modelCache && modelCache.key === key && Date.now() - modelCache.at < MODEL_CACHE_MS) {
    return [...modelCache.models];
  }
  try {
    const ready = await getClient(cfg);
    const models = await fetchModels(ready.client);
    modelCache = { key: ready.key, at: Date.now(), models };
    return [...models];
  } catch (err) {
    throw new AiUserError(mapCopilotError(err, cfg));
  }
}

export async function getCopilotStatus(cfg: CopilotRuntimeConfig): Promise<CopilotStatus> {
  if (isFake()) return (await fakeBackend()).status(cfg);
  const token = cfg.token?.trim() || null;
  const problem = validateCopilotToken(token);
  if (problem) {
    return { runtimeAvailable: true, authenticated: false, authSource: 'none', message: problem };
  }
  try {
    const ready = await getClient(cfg);
    const auth = await ready.client.getAuthStatus();
    const authenticated = Boolean(auth?.isAuthenticated);
    let models: string[] | undefined;
    let quota: CopilotQuota[] | undefined;
    try {
      models = await fetchModels(ready.client);
    } catch {
      models = undefined;
    }
    if (authenticated) {
      try {
        quota = await fetchQuota(ready.client);
      } catch {
        quota = undefined;
      }
    }
    if (!authenticated) {
      return {
        runtimeAvailable: true,
        authenticated: false,
        authSource: authSourceFor(cfg, false, auth?.authType),
        models,
        message:
          'Chưa đăng nhập GitHub Copilot. Nhập fine-grained PAT (github_pat_… có quyền "Copilot Requests") hoặc chạy "copilot login" trên máy rồi bấm làm mới.'
      };
    }
    return {
      runtimeAvailable: true,
      authenticated: true,
      authSource: authSourceFor(cfg, true, auth?.authType),
      login: auth.login,
      authType: auth.authType,
      models,
      quota,
      message: `Đã đăng nhập GitHub Copilot${auth.login ? ` với tài khoản ${auth.login}` : ''}.`
    };
  } catch (err) {
    const message = mapCopilotError(err, cfg);
    const runtimeProblem =
      message.includes('runtime') || message.includes('SDK') || message.includes('COPILOT_CLI_PATH');
    return {
      runtimeAvailable: !runtimeProblem,
      authenticated: false,
      authSource: 'none',
      message
    };
  }
}

/** Stops the Copilot runtime child process (called when the app quits or the provider is reset). */
export async function stopCopilot(): Promise<void> {
  if (isFake()) {
    await (await fakeBackend()).stop();
    return;
  }
  const pending = starting;
  starting = null;
  if (pending) await pending.catch(() => undefined);
  const current = state;
  state = null;
  modelCache = null;
  await stopState(current);
}

export function resetCopilotStateForTests(): void {
  state = null;
  starting = null;
  modelCache = null;
}
