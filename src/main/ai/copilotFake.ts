import type { CopilotQuota, CopilotStatus } from '../../shared/types';
import type { AnalysisPrompt } from './prompt';
import { AiUserError, normalizeAnalysis, type ProviderAnalysisResult } from './schema';
import type { CopilotBackend, CopilotRuntimeConfig } from './copilot';

const FAKE_MODELS = ['auto', 'claude-sonnet-5-6', 'gpt-6'];

const FAKE_QUOTA: CopilotQuota[] = [
  {
    type: 'premium_interactions',
    entitlement: 300,
    used: 42,
    remainingPercent: 86,
    unlimited: false,
    resetDate: '2027-01-01T00:00:00Z'
  }
];

function mode(): string {
  return (process.env.VNOTE_COPILOT_FAKE_MODE || '').trim() || 'ok';
}

function hasAuth(cfg: CopilotRuntimeConfig): boolean {
  return Boolean(cfg.token || process.env.VNOTE_COPILOT_FAKE_LOGIN === '1');
}

const CLASSIC_PAT_MESSAGE =
  'Classic PAT (ghp_…) không được GitHub Copilot hỗ trợ. Hãy tạo fine-grained PAT (github_pat_…) thuộc tài khoản cá nhân có quyền "Copilot Requests", hoặc đăng nhập Copilot CLI bằng lệnh "copilot login".';

function assertAuth(cfg: CopilotRuntimeConfig): void {
  if (cfg.token?.trim().startsWith('ghp_')) {
    throw new AiUserError(CLASSIC_PAT_MESSAGE);
  }
  if (!hasAuth(cfg)) {
    throw new AiUserError('Chưa đăng nhập GitHub Copilot (mock). Nhập token hoặc đăng nhập Copilot CLI.');
  }
  const m = mode();
  if (m === 'auth-error') {
    throw new AiUserError('GitHub Copilot từ chối xác thực (mock 401). Kiểm tra token hoặc đăng nhập lại.');
  }
  if (m === 'quota-error') {
    throw new AiUserError('Đã hết quota GitHub Copilot (mock 429). Thử lại sau hoặc đổi nhà cung cấp AI.');
  }
  if (m === 'runtime-error') {
    throw new AiUserError('Không khởi động được Copilot runtime (mock).');
  }
}

function fakeAnalysis(model: string, mode: 'live' | 'final', prompt: AnalysisPrompt) {
  const hasContract = prompt.user.includes('ĐỊNH DẠNG ĐẦU RA BẮT BUỘC');
  return normalizeAnalysis({
    summary:
      mode === 'final'
        ? `BẢN TỔNG KẾT CUỐI (mock Copilot · ${model}): Hai bên đã chốt kế hoạch ra mắt và các mốc bàn giao.`
        : `Phân tích trực tiếp (mock Copilot · ${model}${hasContract ? '' : ' · thiếu JSON contract'}): Hai bên đang thống nhất tiến độ ra mắt.`,
    keyPoints: ['Báo cáo kiểm thử bảo mật dự kiến ngày 08/01.', 'Launch review ngày 15/01.'],
    decisions: mode === 'final' ? ['Thí điểm 10% người dùng tại TP.HCM trong hai tuần đầu.'] : [],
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
  });
}

function describeQuota(quota: CopilotQuota[] | undefined): string {
  const premium = quota?.find((q) => q.type === 'premium_interactions') ?? quota?.[0];
  if (!premium) return '';
  if (premium.unlimited) return ' Quota: không giới hạn.';
  if (typeof premium.entitlement === 'number' && typeof premium.used === 'number') {
    return ` Quota: còn ${Math.max(0, premium.entitlement - premium.used)}/${premium.entitlement} request.`;
  }
  if (typeof premium.remainingPercent === 'number') return ` Quota còn ${premium.remainingPercent}%.`;
  return '';
}

export const copilotFake: CopilotBackend = {
  async analyze(prompt, analysisMode, cfg): Promise<ProviderAnalysisResult> {
    assertAuth(cfg);
    if (mode() === 'schema-error') {
      throw new AiUserError('Phản hồi Copilot không đúng định dạng JSON (mock).');
    }
    const model = cfg.model.trim() || 'auto';
    return {
      analysis: fakeAnalysis(model, analysisMode, prompt),
      usage: { inputTokens: 1234, outputTokens: 210 },
      model
    };
  },

  async ask(prompt, cfg) {
    assertAuth(cfg);
    const model = cfg.model.trim() || 'auto';
    return {
      text: `Trả lời từ GitHub Copilot (mock · ${model}): ${prompt.user.includes('# Đoạn được chọn') ? 'đã đọc đoạn được chọn' : 'đã nhận yêu cầu'}.`,
      model
    };
  },

  async test(cfg): Promise<{ ok: boolean; message: string }> {
    try {
      assertAuth(cfg);
      if (mode() === 'schema-error') throw new AiUserError('Phản hồi Copilot không đúng định dạng JSON (mock).');
      const model = cfg.model.trim() || 'auto';
      return {
        ok: true,
        message: `Kết nối GitHub Copilot thành công (mock · tài khoản mock-copilot-user · model ${model}).${describeQuota(FAKE_QUOTA)}`
      };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : 'Lỗi không xác định (mock).' };
    }
  },

  async listModels(cfg): Promise<string[]> {
    assertAuth(cfg);
    return [...FAKE_MODELS];
  },

  async status(cfg): Promise<CopilotStatus> {
    if (cfg.token?.trim().startsWith('ghp_')) {
      return { runtimeAvailable: true, authenticated: false, authSource: 'none', message: CLASSIC_PAT_MESSAGE };
    }
    if (mode() === 'runtime-error') {
      return {
        runtimeAvailable: false,
        authenticated: false,
        authSource: 'none',
        message: 'Không khởi động được Copilot runtime (mock).'
      };
    }
    if (!hasAuth(cfg)) {
      return {
        runtimeAvailable: true,
        authenticated: false,
        authSource: 'none',
        models: [...FAKE_MODELS],
        message: 'Chưa đăng nhập GitHub Copilot (mock). Nhập token hoặc đăng nhập Copilot CLI.'
      };
    }
    const authSource = cfg.tokenSource === 'env' ? 'env' : cfg.token ? 'stored-token' : 'copilot-cli';
    return {
      runtimeAvailable: true,
      authenticated: true,
      authSource,
      login: 'mock-copilot-user',
      authType: 'token',
      models: [...FAKE_MODELS],
      quota: FAKE_QUOTA,
      message: 'Đã đăng nhập GitHub Copilot (mock) với tài khoản mock-copilot-user.'
    };
  },

  async stop(): Promise<void> {
    // nothing to stop in the fake backend
  }
};
