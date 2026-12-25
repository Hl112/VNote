import { languageDisplayName, languageShortLabel } from './languages';
import type { LangCode, Priority, SuggestionKind, TurnChannel } from './types';

export function shortLang(lang: LangCode): string {
  return languageShortLabel(lang);
}

export function langName(lang: LangCode): string {
  return languageDisplayName(lang);
}

export function channelLabel(channel: TurnChannel): string {
  return channel === 'mic' ? 'Mic' : 'Hệ thống';
}

export const SUGGESTION_KIND_LABEL: Record<SuggestionKind, string> = {
  ask: 'Nên hỏi',
  answer: 'Nên trả lời',
  clarify: 'Làm rõ',
  risk: 'Rủi ro',
  follow_up: 'Theo dõi',
  insight: 'Góc nhìn'
};

export const PRIORITY_LABEL: Record<Priority, string> = {
  high: 'Ưu tiên cao',
  medium: 'Trung bình',
  low: 'Thấp'
};

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}`;
}

export function formatDurationLong(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const parts: string[] = [];
  if (h > 0) parts.push(`${h} giờ`);
  if (m > 0) parts.push(`${m} phút`);
  if (h === 0 && (m === 0 || sec > 0)) parts.push(`${sec} giây`);
  return parts.join(' ') || '0 giây';
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatClock(epochMs: number): string {
  const d = new Date(epochMs);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatDateTime(epochMs: number): string {
  const d = new Date(epochMs);
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function formatRelative(epochMs: number, nowMs: number): string {
  const diff = Math.max(0, Math.floor((nowMs - epochMs) / 1000));
  if (diff < 5) return 'vừa xong';
  if (diff < 60) return `${diff} giây trước`;
  const mins = Math.floor(diff / 60);
  if (mins < 60) return `${mins} phút trước`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} giờ trước`;
  return formatDateTime(epochMs);
}
