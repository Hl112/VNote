import { app, dialog } from 'electron';
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { meetingToMarkdown } from '../shared/markdown';
import type { ExportResult, MeetingSnapshot, MeetingSummary } from '../shared/types';

function meetingsDir(): string {
  const dir = join(app.getPath('userData'), 'meetings');
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

function isValidId(id: string): boolean {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{6,80}$/.test(id);
}

function fileFor(id: string): string {
  return join(meetingsDir(), `${id}.json`);
}

function safeFileName(title: string): string {
  const cleaned = title
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || 'bien-ban-cuoc-hop';
}

function sanitizeSnapshot(input: MeetingSnapshot): MeetingSnapshot {
  const now = Date.now();
  const turns = Array.isArray(input.turns) ? input.turns : [];
  const brief = input.brief ?? { userName: '', userRole: '', counterpartName: '' };
  return {
    id: isValidId(input.id) ? input.id : `m-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    title: String(input.title ?? '').slice(0, 200),
    createdAt: Number(input.createdAt) || now,
    updatedAt: now,
    durationSec: Math.max(0, Math.round(Number(input.durationSec) || 0)),
    turns,
    analysis: input.analysis ?? null,
    brief: {
      userName: String(brief.userName ?? '').slice(0, 80),
      userRole: String(brief.userRole ?? '').slice(0, 120),
      counterpartName: String(brief.counterpartName ?? '').slice(0, 120)
    },
    isDemo: Boolean(input.isDemo)
  };
}

export function saveMeeting(input: MeetingSnapshot): MeetingSnapshot {
  const snapshot = sanitizeSnapshot(input);
  writeFileSync(fileFor(snapshot.id), JSON.stringify(snapshot, null, 2), 'utf8');
  return snapshot;
}

export function listMeetings(): MeetingSummary[] {
  const dir = meetingsDir();
  const out: MeetingSummary[] = [];
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue;
    try {
      const raw = JSON.parse(readFileSync(join(dir, name), 'utf8')) as MeetingSnapshot;
      if (!isValidId(raw.id)) continue;
      out.push({
        id: raw.id,
        title: raw.title || '',
        createdAt: raw.createdAt,
        updatedAt: raw.updatedAt,
        durationSec: raw.durationSec || 0,
        turnCount: Array.isArray(raw.turns) ? raw.turns.filter((t) => t.status === 'final').length : 0,
        isDemo: Boolean(raw.isDemo),
        summary: raw.analysis?.summary?.slice(0, 180) ?? ''
      });
    } catch {
      // Skip unreadable files.
    }
  }
  return out.sort((a, b) => b.updatedAt - a.updatedAt);
}

export function loadMeeting(id: string): MeetingSnapshot | null {
  if (!isValidId(id)) return null;
  const file = fileFor(id);
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as MeetingSnapshot;
  } catch {
    return null;
  }
}

export function removeMeeting(id: string): boolean {
  if (!isValidId(id)) return false;
  const file = fileFor(id);
  if (!existsSync(file)) return false;
  try {
    unlinkSync(file);
    return true;
  } catch {
    return false;
  }
}

function suggestedFileName(snapshot: MeetingSnapshot): string {
  const d = new Date(snapshot.createdAt || Date.now());
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  return `${safeFileName(snapshot.title || 'bien-ban-cuoc-hop')}_${stamp}.md`;
}

export async function exportMeetingMarkdown(snapshot: MeetingSnapshot): Promise<ExportResult> {
  const markdown = meetingToMarkdown(snapshot);
  const defaultDir = app.getPath('documents');
  const defaultPath = join(defaultDir, suggestedFileName(snapshot));
  const result = await dialog.showSaveDialog({
    title: 'Xuất biên bản cuộc họp',
    defaultPath,
    filters: [{ name: 'Markdown', extensions: ['md'] }]
  });
  if (result.canceled || !result.filePath) return { ok: false, canceled: true };
  try {
    writeFileSync(result.filePath, markdown, 'utf8');
    return { ok: true, path: result.filePath, data: null };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Không ghi được tệp.' };
  }
}
