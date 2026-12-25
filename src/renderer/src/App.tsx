import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { speakerLabel } from '@shared/speakers';
import type {
  AppInfo,
  LocalEnvironmentStatus,
  MeetingAnalysis,
  MeetingSnapshot,
  SettingsPatch,
  SettingsPublic,
  Turn,
  TurnChannel
} from '@shared/types';
import { HistoryDrawer } from './components/HistoryDrawer';
import { NotesPanel } from './components/NotesPanel';
import { RenameSpeakerDialog } from './components/RenameSpeakerDialog';
import { SettingsModal, type SettingsTab } from './components/SettingsModal';
import { SuggestionsPanel } from './components/SuggestionsPanel';
import { Toasts, type ToastItem } from './components/Toasts';
import { TopBar } from './components/TopBar';
import { TranscriptPanel } from './components/TranscriptPanel';
import { useAnalysis } from './hooks/useAnalysis';
import { useAudioSession, type Notify, type SessionMode, type SessionStatus } from './hooks/useAudioSession';
import { DEMO_TITLE } from './lib/demo';
import { describeRealtime } from './lib/realtimeSummary';

function newMeetingId(): string {
  return `m-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function speakerKey(channel: TurnChannel, speakerId?: string): string | null {
  return speakerId ? `${channel}:${speakerId}` : null;
}

/** Applies a user-defined name to a turn that comes from the same diarized speaker. */
function applySpeakerName(turn: Turn, names: Record<string, string>): Turn {
  const key = speakerKey(turn.channel, turn.speakerId);
  const name = key ? names[key] : undefined;
  return name && name !== turn.speaker ? { ...turn, speaker: name } : turn;
}

interface RenameTarget {
  key: string;
  channel: TurnChannel;
  speakerId: string;
  currentLabel: string;
  initialName: string;
}

interface MicDevice {
  deviceId: string;
  label: string;
}

export default function App() {
  const [settings, setSettings] = useState<SettingsPublic | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [meetingId, setMeetingId] = useState<string>(() => newMeetingId());
  const [createdAt, setCreatedAt] = useState<number>(() => Date.now());
  const [turns, setTurns] = useState<Turn[]>([]);
  const [isDemoMeeting, setIsDemoMeeting] = useState(false);
  const [analysis, setAnalysis] = useState<MeetingAnalysis | null>(null);
  const [viewingSaved, setViewingSaved] = useState(false);
  const [loadedDurationSec, setLoadedDurationSec] = useState(0);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('realtime');
  const [localStatus, setLocalStatus] = useState<LocalEnvironmentStatus | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [saveState, setSaveState] = useState<'idle' | 'saved'>('idle');
  const [micDevices, setMicDevices] = useState<MicDevice[]>([]);
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({});
  const speakerNamesRef = useRef<Record<string, string>>({});
  speakerNamesRef.current = speakerNames;
  const [renameTarget, setRenameTarget] = useState<RenameTarget | null>(null);

  // Every turn update (new partial, final, translation…) gets the custom speaker names applied,
  // so renaming a speaker propagates to all of their turns, AI notes and Markdown export.
  const setTurnsWithNames = useCallback<Dispatch<SetStateAction<Turn[]>>>((updater) => {
    setTurns((prev) => {
      const next = typeof updater === 'function' ? (updater as (p: Turn[]) => Turn[])(prev) : updater;
      const names = speakerNamesRef.current;
      return Object.keys(names).length === 0 ? next : next.map((t) => applySpeakerName(t, names));
    });
  }, []);

  const resetSpeakerNames = useCallback(() => {
    speakerNamesRef.current = {};
    setSpeakerNames({});
    setRenameTarget(null);
  }, []);

  const handleRenameSpeaker = useCallback((turn: Turn) => {
    const key = speakerKey(turn.channel, turn.speakerId);
    if (!key || !turn.speakerId) return;
    setRenameTarget({
      key,
      channel: turn.channel,
      speakerId: turn.speakerId,
      currentLabel: speakerLabel(turn.channel, turn.speakerId),
      initialName: speakerNamesRef.current[key] ?? ''
    });
  }, []);

  const commitRename = useCallback(
    (name: string) => {
      const target = renameTarget;
      if (!target) return;
      const next = { ...speakerNamesRef.current, [target.key]: name };
      speakerNamesRef.current = next;
      setSpeakerNames(next);
      setTurns((prev) => prev.map((t) => (speakerKey(t.channel, t.speakerId) === target.key ? { ...t, speaker: name } : t)));
      setRenameTarget(null);
    },
    [renameTarget]
  );

  const clearRename = useCallback(() => {
    const target = renameTarget;
    if (!target) return;
    const next = { ...speakerNamesRef.current };
    delete next[target.key];
    speakerNamesRef.current = next;
    setSpeakerNames(next);
    const auto = speakerLabel(target.channel, target.speakerId);
    setTurns((prev) => prev.map((t) => (speakerKey(t.channel, t.speakerId) === target.key ? { ...t, speaker: auto } : t)));
    setRenameTarget(null);
  }, [renameTarget]);

  // --- toasts ---
  const toastSeq = useRef(0);
  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);
  const notify = useCallback<Notify>(
    (message, tone = 'info') => {
      const id = ++toastSeq.current;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      window.setTimeout(() => dismissToast(id), tone === 'error' ? 7000 : tone === 'info' ? 4500 : 4000);
    },
    [dismissToast]
  );

  // --- boot: settings + app info ---
  const loadBoot = useCallback(async () => {
    setBootError(null);
    try {
      const [s, info] = await Promise.all([window.vnote.settings.get(), window.vnote.app.info()]);
      if (!s.ok) {
        setBootError(s.error);
        return;
      }
      setSettings(s.data);
      if (info.ok) setAppInfo(info.data);
    } catch (err) {
      setBootError(err instanceof Error ? err.message : 'Không khởi động được VNote.');
    }
  }, []);

  useEffect(() => {
    void loadBoot();
  }, [loadBoot]);

  const refreshLocal = useCallback(async () => {
    try {
      const res = await window.vnote.local.check();
      if (res.ok) setLocalStatus(res.data);
    } catch {
      // local environment probing is best-effort and must never block the app
    }
  }, []);

  useEffect(() => {
    void refreshLocal();
  }, [refreshLocal]);

  // --- latest state refs for async callbacks ---
  const latestRef = useRef({
    meetingId,
    title,
    createdAt,
    turns,
    analysis,
    isDemoMeeting,
    settings,
    viewingSaved,
    loadedDurationSec
  });
  latestRef.current = { meetingId, title, createdAt, turns, analysis, isDemoMeeting, settings, viewingSaved, loadedDurationSec };

  const sessionRef = useRef<{ elapsedSec: number; status: SessionStatus; mode: SessionMode | null }>({
    elapsedSec: 0,
    status: 'idle',
    mode: null
  });

  const savedFlashTimer = useRef<number | null>(null);
  const flashSaved = useCallback(() => {
    setSaveState('saved');
    if (savedFlashTimer.current) window.clearTimeout(savedFlashTimer.current);
    savedFlashTimer.current = window.setTimeout(() => setSaveState('idle'), 2000);
  }, []);

  const buildSnapshot = useCallback((): MeetingSnapshot => {
    const l = latestRef.current;
    const s = sessionRef.current;
    return {
      id: l.meetingId,
      title: l.title,
      createdAt: l.createdAt,
      updatedAt: Date.now(),
      durationSec: l.viewingSaved ? l.loadedDurationSec : s.elapsedSec,
      turns: l.turns.filter((t) => t.status === 'final'),
      analysis: l.analysis,
      brief: {
        userName: l.settings?.userName ?? '',
        userRole: l.settings?.userRole ?? '',
        counterpartName: l.settings?.counterpartName ?? ''
      },
      isDemo: l.isDemoMeeting
    };
  }, []);

  const saveCurrent = useCallback(
    async (silent: boolean): Promise<boolean> => {
      const l = latestRef.current;
      const hasFinals = l.turns.some((t) => t.status === 'final');
      if (!hasFinals && !l.analysis) {
        if (!silent) notify('Chưa có nội dung để lưu.', 'info');
        return false;
      }
      try {
        const res = await window.vnote.meetings.save(buildSnapshot());
        if (!res.ok) {
          if (!silent) notify(res.error, 'error');
          return false;
        }
        flashSaved();
        if (!silent) notify('Đã lưu cuộc họp vào Lịch sử.', 'success');
        return true;
      } catch (err) {
        if (!silent) notify(err instanceof Error ? err.message : 'Không lưu được cuộc họp.', 'error');
        return false;
      }
    },
    [buildSnapshot, flashSaved, notify]
  );

  const exportSnapshot = useCallback(
    async (snapshot: MeetingSnapshot) => {
      try {
        const res = await window.vnote.meetings.exportMarkdown(snapshot);
        if (res.ok) notify(`Đã xuất biên bản: ${res.path}`, 'success');
        else if (!res.canceled) notify(res.error || 'Không xuất được biên bản.', 'error');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Không xuất được biên bản.', 'error');
      }
    },
    [notify]
  );

  const resetAnalysisRef = useRef<(startCount?: number) => void>(() => undefined);
  const lastPersistedMetaRef = useRef(0);

  const openSettings = useCallback(() => {
    setSettingsTab('realtime');
    setSettingsOpen(true);
  }, []);
  const openSettingsTab = useCallback((tab: SettingsTab) => {
    setSettingsTab(tab);
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const closeHistory = useCallback(() => setHistoryOpen(false), []);

  const beforeStart = useCallback(
    async (mode: SessionMode) => {
      const l = latestRef.current;
      const hadContent = l.turns.some((t) => t.status === 'final') || l.analysis !== null;
      if (hadContent) await saveCurrent(true);
      setMeetingId(newMeetingId());
      setCreatedAt(Date.now());
      resetSpeakerNames();
      setTurns([]);
      setAnalysis(null);
      setIsDemoMeeting(mode === 'demo');
      setViewingSaved(false);
      setLoadedDurationSec(0);
      setTitle(mode === 'demo' ? DEMO_TITLE : hadContent ? '' : l.title);
      lastPersistedMetaRef.current = 0;
      resetAnalysisRef.current(0);
    },
    [resetSpeakerNames, saveCurrent]
  );

  const afterStop = useCallback(() => {
    void saveCurrent(true);
  }, [saveCurrent]);

  const audio = useAudioSession({
    settings,
    appInfo,
    turns,
    setTurns: setTurnsWithNames,
    beforeStart,
    afterStop,
    notify,
    openSettings
  });
  sessionRef.current = { elapsedSec: audio.elapsedSec, status: audio.status, mode: audio.mode };

  const analysisApi = useAnalysis({
    settings,
    turns,
    title,
    mode: audio.mode,
    status: audio.status,
    isDemo: isDemoMeeting,
    analysis,
    setAnalysis,
    notify,
    appInfo
  });
  resetAnalysisRef.current = analysisApi.reset;

  // Auto-save whenever a new analysis lands.
  useEffect(() => {
    const stamp = analysisApi.meta.updatedAt;
    if (!stamp || stamp === lastPersistedMetaRef.current) return;
    lastPersistedMetaRef.current = stamp;
    void saveCurrent(true);
  }, [analysisApi.meta.updatedAt, saveCurrent]);

  const openMeeting = useCallback(
    (snap: MeetingSnapshot) => {
      if (sessionRef.current.status !== 'idle') return;
      setMeetingId(snap.id);
      setTitle(snap.title);
      setCreatedAt(snap.createdAt);
      resetSpeakerNames();
      setTurns(snap.turns);
      setAnalysis(snap.analysis);
      setIsDemoMeeting(snap.isDemo);
      setViewingSaved(true);
      setLoadedDurationSec(snap.durationSec);
      const finals = snap.turns.filter((t) => t.status === 'final');
      const stamp = snap.analysis ? snap.updatedAt : 0;
      lastPersistedMetaRef.current = stamp;
      analysisApi.hydrate({ analyzedCount: finals.length, updatedAt: stamp, simulated: false, isFinal: false, model: null });
      notify('Đã mở cuộc họp đã lưu.', 'info');
    },
    [analysisApi.hydrate, notify, resetSpeakerNames]
  );

  const handleNewMeeting = useCallback(async () => {
    if (sessionRef.current.status !== 'idle') return;
    const l = latestRef.current;
    const hadContent = l.turns.some((t) => t.status === 'final') || l.analysis !== null;
    if (hadContent) {
      const saved = await saveCurrent(true);
      if (saved) notify('Đã lưu cuộc họp hiện tại. Bắt đầu cuộc họp mới.', 'info');
    }
    setMeetingId(newMeetingId());
    setCreatedAt(Date.now());
    resetSpeakerNames();
    setTurns([]);
    setAnalysis(null);
    setTitle('');
    setIsDemoMeeting(false);
    setViewingSaved(false);
    setLoadedDurationSec(0);
    lastPersistedMetaRef.current = 0;
    resetAnalysisRef.current(0);
  }, [notify, resetSpeakerNames, saveCurrent]);

  // --- settings updates from inline controls ---
  const updatePrefs = useCallback(
    async (patch: SettingsPatch) => {
      try {
        const res = await window.vnote.settings.save(patch);
        if (res.ok) setSettings(res.data);
        else notify(res.error, 'error');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Không lưu được cài đặt.', 'error');
      }
    },
    [notify]
  );

  const handleToggleSource = useCallback(
    (channel: TurnChannel) => {
      const s = latestRef.current.settings;
      if (!s) return;
      void updatePrefs(channel === 'mic' ? { captureMic: !s.captureMic } : { captureSystem: !s.captureSystem });
    },
    [updatePrefs]
  );

  const handleChangeMicDevice = useCallback(
    (deviceId: string) => {
      void updatePrefs({ micDeviceId: deviceId });
    },
    [updatePrefs]
  );

  const handleToggleAuto = useCallback(() => {
    const s = latestRef.current.settings;
    if (!s) return;
    void updatePrefs({ autoAnalyze: !s.autoAnalyze });
  }, [updatePrefs]);

  // --- mic device list ---
  const refreshMicDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices?.enumerateDevices) return;
      const devices = await navigator.mediaDevices.enumerateDevices();
      setMicDevices(
        devices
          .filter((d) => d.kind === 'audioinput')
          .map((d) => ({ deviceId: d.deviceId, label: d.label }))
      );
    } catch {
      // ignore: device labels become available after the first successful capture
    }
  }, []);

  useEffect(() => {
    void refreshMicDevices();
    const handler = () => void refreshMicDevices();
    navigator.mediaDevices?.addEventListener?.('devicechange', handler);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', handler);
  }, [refreshMicDevices]);

  useEffect(() => {
    if (audio.status === 'live') void refreshMicDevices();
  }, [audio.status, refreshMicDevices]);

  // --- keyboard shortcuts ---
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!settingsOpen && !historyOpen) void saveCurrent(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [historyOpen, saveCurrent, settingsOpen]);

  // --- derived UI values ---
  const finalsCount = useMemo(() => turns.reduce((n, t) => n + (t.status === 'final' ? 1 : 0), 0), [turns]);
  const realtimeSummary = useMemo(() => (settings ? describeRealtime(settings) : ''), [settings]);
  const hasExportable = finalsCount > 0 || analysis !== null;
  const displayElapsed = viewingSaved ? loadedDurationSec : audio.elapsedSec;

  // Debounced autosave after each finalized turn so closing the app mid-meeting loses as little as possible.
  useEffect(() => {
    if (finalsCount === 0 || viewingSaved) return;
    const id = window.setTimeout(() => {
      void saveCurrent(true);
    }, 1300);
    return () => window.clearTimeout(id);
  }, [finalsCount, viewingSaved, saveCurrent]);

  const handleSaveClick = useCallback(() => {
    void saveCurrent(false);
  }, [saveCurrent]);

  const handleExportCurrent = useCallback(() => {
    const l = latestRef.current;
    const hasFinals = l.turns.some((t) => t.status === 'final');
    if (!hasFinals && !l.analysis) {
      notify('Chưa có nội dung để xuất.', 'info');
      return;
    }
    void exportSnapshot(buildSnapshot());
  }, [buildSnapshot, exportSnapshot, notify]);

  const handleAnalyzeManual = useCallback(() => {
    void analysisApi.analyze('manual');
  }, [analysisApi]);

  const handleFinalReport = useCallback(() => {
    void analysisApi.analyze('final');
  }, [analysisApi]);

  if (!settings) {
    return (
      <div className="boot-screen">
        <div className="brand-mark brand-mark-lg" aria-hidden="true">
          <span>V</span>
        </div>
        {bootError ? (
          <>
            <h1>Không khởi động được VNote</h1>
            <p>{bootError}</p>
            <button type="button" className="btn btn-primary" onClick={() => void loadBoot()}>
              Thử lại
            </button>
          </>
        ) : (
          <>
            <span className="spinner" aria-hidden="true" />
            <p>Đang khởi động VNote…</p>
          </>
        )}
      </div>
    );
  }

  return (
    <div className="app">
      <TopBar
        title={title}
        onTitleChange={setTitle}
        status={audio.status}
        mode={audio.mode}
        elapsedSec={displayElapsed}
        saveState={saveState}
        canExport={hasExportable}
        onSave={handleSaveClick}
        onExport={handleExportCurrent}
        onOpenHistory={() => setHistoryOpen(true)}
        onOpenSettings={openSettings}
        onNew={handleNewMeeting}
        newDisabled={audio.status !== 'idle'}
      />

      <main className="workspace">
        <TranscriptPanel
          status={audio.status}
          mode={audio.mode}
          turns={turns}
          liveTurn={audio.liveTurn}
          levels={audio.levels}
          channelUi={audio.channelUi}
          sessionError={audio.sessionError}
          paused={audio.paused}
          channelEnabled={audio.channelEnabled}
          sessionChannels={audio.sessionChannels}
          settings={settings}
          realtimeSummary={realtimeSummary}
          micDevices={micDevices}
          onStart={() => void audio.startLive()}
          onPause={audio.pause}
          onResume={audio.resume}
          onStop={() => void audio.stop()}
          onDemo={() => void audio.startDemo()}
          onDismissError={audio.clearError}
          onOpenSettings={openSettings}
          onToggleSource={handleToggleSource}
          onToggleLiveSource={audio.toggleLiveChannel}
          onChangeMicDevice={handleChangeMicDevice}
          onRenameSpeaker={handleRenameSpeaker}
        />

        <NotesPanel
          analysis={analysis}
          meetingTitle={title}
          turns={turns}
          meta={analysisApi.meta}
          aiReady={settings.hasAiConfig}
          autoAnalyze={settings.autoAnalyze}
          isLive={audio.status === 'live'}
          isDemo={isDemoMeeting}
          finalsCount={finalsCount}
          onToggleAuto={handleToggleAuto}
          onRefresh={handleAnalyzeManual}
          onFinal={handleFinalReport}
          onOpenSettings={() => openSettingsTab('ai')}
        />

        <SuggestionsPanel
          analysis={analysis}
          meetingTitle={title}
          meta={analysisApi.meta}
          aiReady={settings.hasAiConfig}
          isDemo={isDemoMeeting}
          isLive={audio.status === 'live'}
          finalsCount={finalsCount}
          onRefresh={handleAnalyzeManual}
          onOpenSettings={() => openSettingsTab('ai')}
        />
      </main>

      {settingsOpen && (
        <SettingsModal
          settings={settings}
          micDevices={micDevices}
          onRefreshDevices={refreshMicDevices}
          onClose={closeSettings}
          onSaved={(next) => setSettings(next)}
          notify={notify}
          initialTab={settingsTab}
          sessionActive={audio.status !== 'idle'}
          localStatus={localStatus}
          onRefreshLocal={refreshLocal}
        />
      )}

      {historyOpen && (
        <HistoryDrawer
          currentId={meetingId}
          sessionActive={audio.status !== 'idle'}
          onClose={closeHistory}
          onOpen={openMeeting}
          onExport={(snap) => void exportSnapshot(snap)}
          notify={notify}
        />
      )}

      {renameTarget && (
        <RenameSpeakerDialog
          currentLabel={renameTarget.currentLabel}
          initialName={renameTarget.initialName}
          onSave={commitRename}
          onClear={clearRename}
          onClose={() => setRenameTarget(null)}
        />
      )}

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
