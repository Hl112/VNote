import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import type { AppInfo, MeetingAnalysis, MeetingBrief, SettingsPublic, Turn } from '@shared/types';
import { mockFinalAnalysis, pickMockAnalysis } from '../lib/demo';
import type { Notify, SessionMode, SessionStatus } from './useAudioSession';

export interface AnalysisMeta {
  updatedAt: number;
  updating: boolean;
  updatingKind: 'live' | 'final' | null;
  error: string | null;
  simulated: boolean;
  isFinal: boolean;
  model: string | null;
  elapsedMs: number;
  usage: { inputTokens: number; outputTokens: number } | null;
  analyzedCount: number;
}

export const INITIAL_ANALYSIS_META: AnalysisMeta = {
  updatedAt: 0,
  updating: false,
  updatingKind: null,
  error: null,
  simulated: false,
  isFinal: false,
  model: null,
  elapsedMs: 0,
  usage: null,
  analyzedCount: 0
};

interface Params {
  settings: SettingsPublic | null;
  turns: Turn[];
  title: string;
  mode: SessionMode | null;
  status: SessionStatus;
  isDemo: boolean;
  analysis: MeetingAnalysis | null;
  setAnalysis: Dispatch<SetStateAction<MeetingAnalysis | null>>;
  notify: Notify;
  appInfo: AppInfo | null;
}

export function useAnalysis(params: Params) {
  const { settings, turns, title, mode, status, isDemo, analysis, setAnalysis, notify, appInfo } = params;
  const [meta, setMeta] = useState<AnalysisMeta>(INITIAL_ANALYSIS_META);

  const refs = useRef({ settings, turns, title, mode, isDemo, analysis, appInfo });
  refs.current = { settings, turns, title, mode, isDemo, analysis, appInfo };
  const metaRef = useRef(meta);
  metaRef.current = meta;
  const busyRef = useRef(false);
  const epochRef = useRef(0);
  const lastAnalyzedAtRef = useRef(Date.now());
  const analyzeRef = useRef<(kind: 'live' | 'manual' | 'final') => Promise<void>>(async () => undefined);

  const analyze = useCallback(
    async (kind: 'live' | 'manual' | 'final') => {
      const r = refs.current;
      if (busyRef.current || !r.settings) return;
      const finals = r.turns.filter((t) => t.status === 'final');
      if (finals.length === 0) {
        if (kind !== 'live') notify('Chưa có nội dung hội thoại để phân tích.', 'info');
        return;
      }

      busyRef.current = true;
      lastAnalyzedAtRef.current = Date.now();
      const analyzedCountBefore = metaRef.current.analyzedCount;

      let newTurns: Turn[];
      let recentTurns: Turn[];
      if (kind === 'final') {
        newTurns = finals;
        recentTurns = [];
      } else {
        const fresh = finals.slice(Math.min(analyzedCountBefore, finals.length));
        if (fresh.length > 0) {
          newTurns = fresh;
          const startIdx = finals.length - fresh.length;
          recentTurns = finals.slice(Math.max(0, startIdx - 6), startIdx);
        } else {
          // Manual refresh with no new turns: re-read the latest turns for fresh suggestions.
          newTurns = finals.slice(-Math.min(4, finals.length));
          const startIdx = finals.length - newTurns.length;
          recentTurns = finals.slice(Math.max(0, startIdx - 6), startIdx);
        }
      }
      const analyzedUpTo = finals.length;
      const demoSession = r.isDemo;
      // Requests that outlive a reset/hydrate (new meeting, another session, opened history)
      // must never write into the new meeting's state.
      const epoch = epochRef.current;
      const stale = () => epoch !== epochRef.current;
      setMeta((prev) => ({ ...prev, updating: true, updatingKind: kind === 'final' ? 'final' : 'live', error: null }));

      const baseSpeed = r.appInfo?.demoSpeed ?? (r.appInfo?.demoFast ? 0.08 : 1);
      const speed = typeof window.__VNOTE_DEMO_SPEED__ === 'number' ? window.__VNOTE_DEMO_SPEED__ : baseSpeed;
      const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, Math.max(1, ms * speed)));

      const applySimulated = async (note?: string): Promise<boolean> => {
        await wait(650);
        if (stale()) return false;
        const mock = kind === 'final' ? mockFinalAnalysis() : pickMockAnalysis(finals.length);
        lastAnalyzedAtRef.current = Date.now();
        setAnalysis(mock);
        setMeta({
          updatedAt: Date.now(),
          updating: false,
          updatingKind: null,
          error: note ?? null,
          simulated: true,
          isFinal: kind === 'final',
          model: 'Mô phỏng',
          elapsedMs: 0,
          usage: null,
          analyzedCount: analyzedUpTo
        });
        return true;
      };

      if (!r.settings.hasAiConfig) {
        if (demoSession) {
          await applySimulated();
          if (!stale()) busyRef.current = false;
          return;
        }
        const msg = 'Chưa cấu hình nhà cung cấp AI. Mở Cài đặt để chọn Anthropic-compatible, OpenAI-compatible hoặc GitHub Copilot, nhập model và thông tin đăng nhập.';
        if (!stale()) {
          lastAnalyzedAtRef.current = Date.now();
          setMeta((prev) => ({ ...prev, updating: false, updatingKind: null, error: msg }));
          if (kind !== 'live') notify(msg, 'error');
          busyRef.current = false;
        }
        return;
      }

      const brief: MeetingBrief = {
        title: r.title.trim() || 'Cuộc họp chưa đặt tên',
        userName: r.settings.userName,
        userRole: r.settings.userRole,
        counterpartName: r.settings.counterpartName,
        contextText: r.settings.contextText,
        notesLanguage: r.settings.noteLanguage,
        suggestionLanguage: r.settings.suggestionLanguage,
        sayThisLanguage: r.settings.sayThisLanguage
      };

      try {
        const res = await window.vnote.ai.analyze({
          brief,
          newTurns,
          recentTurns,
          previous: r.analysis,
          mode: kind === 'final' ? 'final' : 'live',
          isDemo: demoSession
        });
        if (stale()) return;
        if (!res.ok) {
          if (demoSession) {
            const applied = await applySimulated(`Không gọi được AI (${res.error}). Đang hiển thị ghi chú mô phỏng.`);
            if (applied && kind === 'final') notify('Không gọi được AI — đã dùng bản tổng kết mô phỏng.', 'info');
            return;
          }
          lastAnalyzedAtRef.current = Date.now();
          setMeta((prev) => ({ ...prev, updating: false, updatingKind: null, error: res.error }));
          if (kind !== 'live') notify(res.error, 'error');
          return;
        }
        lastAnalyzedAtRef.current = Date.now();
        setAnalysis(res.data.analysis);
        setMeta({
          updatedAt: Date.now(),
          updating: false,
          updatingKind: null,
          error: null,
          simulated: false,
          isFinal: kind === 'final',
          model: res.data.model,
          elapsedMs: res.data.elapsedMs,
          usage: res.data.usage,
          analyzedCount: analyzedUpTo
        });
        if (kind === 'final') {
          notify('Đã tạo bản tổng kết cuối cuộc họp.', 'success');
        } else if (kind === 'manual') {
          notify('Đã cập nhật ghi chú và gợi ý mới.', 'success');
        }
      } catch (err) {
        if (stale()) return;
        const msg = err instanceof Error ? err.message : 'Lỗi không xác định khi phân tích.';
        if (demoSession) {
          await applySimulated(`Không gọi được AI (${msg}). Đang hiển thị ghi chú mô phỏng.`);
          return;
        }
        lastAnalyzedAtRef.current = Date.now();
        setMeta((prev) => ({ ...prev, updating: false, updatingKind: null, error: msg }));
        if (kind !== 'live') notify(msg, 'error');
      } finally {
        if (!stale()) busyRef.current = false;
      }
    },
    [notify, setAnalysis]
  );

  analyzeRef.current = analyze;

  // Automatic live analysis: trigger after enough new finalized turns and the configured interval.
  useEffect(() => {
    if (status !== 'live' || !settings || !settings.autoAnalyze || meta.updating) return;
    const finalsCount = turns.reduce((n, t) => n + (t.status === 'final' ? 1 : 0), 0);
    const newCount = finalsCount - meta.analyzedCount;
    if (newCount < 2) return;
    const intervalSec = mode === 'demo' ? Math.min(settings.analyzeIntervalSec, 10) : settings.analyzeIntervalSec;
    const delay = Math.max(0, intervalSec * 1000 - (Date.now() - lastAnalyzedAtRef.current));
    const id = window.setTimeout(() => {
      void analyzeRef.current('live');
    }, delay);
    return () => window.clearTimeout(id);
  }, [status, settings, turns, mode, meta.analyzedCount, meta.updating, meta.updatedAt]);

  const reset = useCallback((startCount = 0) => {
    epochRef.current += 1;
    busyRef.current = false;
    lastAnalyzedAtRef.current = Date.now();
    setMeta({ ...INITIAL_ANALYSIS_META, analyzedCount: startCount });
  }, []);

  const hydrate = useCallback((next: Partial<AnalysisMeta> & { analyzedCount: number }) => {
    epochRef.current += 1;
    busyRef.current = false;
    lastAnalyzedAtRef.current = Date.now();
    setMeta({ ...INITIAL_ANALYSIS_META, ...next, updating: false, updatingKind: null, error: null });
  }, []);

  return {
    meta,
    analyze,
    reset,
    hydrate,
    runManual: () => analyze('manual'),
    runFinal: () => analyze('final')
  };
}
