import { describe, expect, it } from 'vitest';
import type { SttEvent } from '../../shared/types';
import { EndpointDetector, endpointSilenceMs } from '../realtime/endpointDetector';
import {
  detectSourceLang,
  expectedSourceLang,
  normalizeLang,
  normalizePair,
  oppositeLang,
  resolveTargetLang,
  translatorLanguage
} from '../realtime/language';
import { Pcm16Resampler, concatBytes, pcm16Rms } from '../realtime/pcm';
import { TranslationPipeline } from '../realtime/translationPipeline';
import { buildTranslateGemmaPrompt, buildTranslatorMessages, resolvePromptProfile } from '../realtime/translatorPrompt';
import type { TranslatorClient } from '../realtime/translatorClient';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(predicate: () => boolean, timeoutMs = 2000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error('waitFor timed out');
}

function makeTranslator(
  impl: (text: string, source: string, target: string) => Promise<string> | string = (text, _s, t) =>
    `[${t}] ${text}`
): TranslatorClient & { calls: { text: string; source: string; target: string }[] } {
  const calls: { text: string; source: string; target: string }[] = [];
  return {
    label: 'Fake translator',
    calls,
    translate: async (text, source, target) => {
      calls.push({ text, source, target });
      return impl(text, source, target);
    },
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
    errors: () => events.filter((e): e is Extract<SttEvent, { type: 'error' }> => e.type === 'error')
  };
}

function pcmTone(samples: number, amplitude: number, rate = 16000, hz = 440): Uint8Array {
  const bytes = new Uint8Array(samples * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * hz * i) / rate) * amplitude);
    view.setInt16(i * 2, v, true);
  }
  return bytes;
}

function pcmSilence(samples: number): Uint8Array {
  return new Uint8Array(samples * 2);
}

describe('language helpers', () => {
  it('normalizes language codes and names', () => {
    expect(normalizeLang('vi')).toBe('vi');
    expect(normalizeLang('vi-VN')).toBe('vi');
    expect(normalizeLang('Vietnamese')).toBe('vi');
    expect(normalizeLang('en-US')).toBe('en');
    expect(normalizeLang('English')).toBe('en');
    expect(normalizeLang('zh')).toBe('zh');
    expect(normalizeLang('zh-CN')).toBe('zh');
    expect(normalizeLang('Chinese')).toBe('zh');
    expect(normalizeLang('ja-JP')).toBe('ja');
    expect(normalizeLang('fr')).toBe('fr');
    expect(normalizeLang('')).toBe('other');
    expect(normalizeLang('klingon')).toBe('other');
    expect(oppositeLang('vi')).toBe('en');
    expect(oppositeLang('en')).toBe('vi');
    expect(translatorLanguage('vi')).toEqual({ name: 'Vietnamese', code: 'vi' });
    expect(translatorLanguage('en')).toEqual({ name: 'English', code: 'en' });
    expect(translatorLanguage('zh')).toEqual({ name: 'Chinese', code: 'zh' });
    expect(translatorLanguage('ja')).toEqual({ name: 'Japanese', code: 'ja' });
  });

  it('detects Vietnamese via diacritics and stopwords, English otherwise', () => {
    expect(detectSourceLang('Xin chào, hôm nay chúng ta họp về tính năng mới.')).toBe('vi');
    expect(detectSourceLang('khong duoc dau, de toi kiem tra lai')).toBe('vi');
    expect(detectSourceLang('Hello everyone, let us review the launch plan today.')).toBe('en');
    expect(detectSourceLang('we need to check the timeline and the budget')).toBe('en');
    expect(detectSourceLang('')).toBe('en');
  });

  it('detects Chinese, Japanese, Korean and other scripts, with an explicit fallback', () => {
    expect(detectSourceLang('是的，也弹了。')).toBe('zh');
    expect(detectSourceLang('花晓辣了')).toBe('zh');
    expect(detectSourceLang('これはテストです')).toBe('ja');
    expect(detectSourceLang('東京で会議をします')).toBe('ja');
    expect(detectSourceLang('안녕하세요 반갑습니다')).toBe('ko');
    expect(detectSourceLang('สวัสดีครับ')).toBe('th');
    expect(detectSourceLang('Привет, как дела?')).toBe('ru');
    expect(detectSourceLang('مرحبا')).toBe('ar');
    expect(detectSourceLang('नमस्ते')).toBe('hi');
    // Ambiguous/latin text without clear markers uses the channel fallback instead of English.
    expect(detectSourceLang('Okay.', 'zh')).toBe('zh');
    expect(detectSourceLang('Okay.', 'vi')).toBe('vi');
    expect(detectSourceLang('', 'ja')).toBe('ja');
    // Vietnamese diacritics win over the fallback.
    expect(detectSourceLang('Tôi đồng ý', 'en')).toBe('vi');
  });

  it('resolves targets per channel for a configured language pair', () => {
    const pair = { myLanguage: 'vi', counterpartLanguage: 'zh' };
    expect(normalizePair(pair)).toEqual({ myLanguage: 'vi', counterpartLanguage: 'zh' });
    expect(normalizePair({ myLanguage: 'zh-CN', counterpartLanguage: 'Vietnamese' })).toEqual({
      myLanguage: 'zh',
      counterpartLanguage: 'vi'
    });
    // Same languages get a safe default pair.
    expect(normalizePair({ myLanguage: 'vi', counterpartLanguage: 'vi' })).toEqual({
      myLanguage: 'vi',
      counterpartLanguage: 'en'
    });
    expect(expectedSourceLang('mic', pair)).toBe('vi');
    expect(expectedSourceLang('system', pair)).toBe('zh');
    // System: Chinese partner -> Vietnamese for me; if partner speaks Vietnamese -> Chinese for them.
    expect(resolveTargetLang('zh', 'system', pair)).toBe('vi');
    expect(resolveTargetLang('vi', 'system', pair)).toBe('zh');
    expect(resolveTargetLang('en', 'system', pair)).toBe('vi');
    // Mic: Vietnamese me -> Chinese for partner; if I switch to Chinese -> Vietnamese.
    expect(resolveTargetLang('vi', 'mic', pair)).toBe('zh');
    expect(resolveTargetLang('zh', 'mic', pair)).toBe('vi');
    expect(resolveTargetLang('en', 'mic', pair)).toBe('zh');
    // Unknown/empty source uses the channel's expected language.
    expect(resolveTargetLang('other', 'system', pair)).toBe('vi');
    expect(resolveTargetLang('', 'mic', pair)).toBe('zh');
    // Default vi/en pair keeps the original behavior.
    const classic = { myLanguage: 'vi', counterpartLanguage: 'en' };
    expect(resolveTargetLang('en', 'system', classic)).toBe('vi');
    expect(resolveTargetLang('vi', 'mic', classic)).toBe('en');
  });
});

describe('translator prompts', () => {
  it('resolves prompt profiles from explicit setting or model name', () => {
    expect(resolvePromptProfile('translategemma:12b', 'auto')).toBe('translategemma');
    expect(resolvePromptProfile('mradermacher/translate-gemma-4b', 'auto')).toBe('translategemma');
    expect(resolvePromptProfile('qwen3:8b', 'auto')).toBe('generic');
    expect(resolvePromptProfile('translategemma:12b', 'generic')).toBe('generic');
    expect(resolvePromptProfile('qwen3:8b', 'translategemma')).toBe('translategemma');
  });

  it('builds the official TranslateGemma template with two blank lines before the text', () => {
    const prompt = buildTranslateGemmaPrompt('Hello world', 'en', 'vi');
    expect(prompt).toContain('You are a professional English (en) to Vietnamese (vi) translator.');
    expect(prompt).toContain('Produce only the Vietnamese translation, without any additional explanations or commentary.');
    expect(prompt).toContain('Please translate the following English text into Vietnamese:\n\n\nHello world');
    const back = buildTranslateGemmaPrompt('Xin chào', 'vi', 'en');
    expect(back).toContain('You are a professional Vietnamese (vi) to English (en) translator.');
    expect(back.endsWith(':\n\n\nXin chào')).toBe(true);
  });

  it('builds messages for either protocol', () => {
    const tg = buildTranslatorMessages({ text: 'Hi', source: 'en', target: 'vi', model: 'translategemma:12b', promptProfile: 'auto' });
    expect(tg.system).toBeUndefined();
    expect(tg.user).toContain(':\n\n\nHi');

    const generic = buildTranslatorMessages({ text: 'Hi', source: 'en', target: 'vi', model: 'qwen3:8b', promptProfile: 'auto' });
    expect(generic.system).toBeTruthy();
    expect(generic.user).toContain('Hi');
    expect(generic.system).toMatch(/Vietnamese/);
    expect(generic.system).toMatch(/English/);
    // Generic prompt forbids commentary about the source text (the "source text is garbled" leak).
    expect(generic.system).toMatch(/Never comment on the source text/i);
    expect(generic.system).toMatch(/never write "the source text is garbled"/i);
  });

  it('supports non vi/en pairs in both prompt profiles', () => {
    const tgZh = buildTranslateGemmaPrompt('你好', 'zh', 'vi');
    expect(tgZh).toContain('You are a professional Chinese (zh) to Vietnamese (vi) translator.');
    expect(tgZh.endsWith(':\n\n\n你好')).toBe(true);

    const tgViZh = buildTranslateGemmaPrompt('Xin chào', 'vi', 'zh');
    expect(tgViZh).toContain('You are a professional Vietnamese (vi) to Chinese (zh) translator.');
    expect(tgViZh.endsWith(':\n\n\nXin chào')).toBe(true);

    const generic = buildTranslatorMessages({ text: '是的，也弹了。', source: 'zh', target: 'vi', model: 'claude-haiku-5.5', promptProfile: 'auto' });
    expect(generic.system).toMatch(/from Chinese to Vietnamese/);
    expect(generic.system).toMatch(/Always translate as Vietnamese/);
    expect(generic.user).toBe('是的，也弹了。');

    const genericUp = buildTranslatorMessages({ text: 'Xin chào', source: 'vi', target: 'zh', model: 'claude-haiku-5.5', promptProfile: 'auto' });
    expect(genericUp.system).toMatch(/from Vietnamese to Chinese/);
    expect(genericUp.system).toMatch(/Always translate as Chinese/);
  });
});

describe('PCM helpers', () => {
  it('resamples 16 kHz PCM16 to 24 kHz preserving state between chunks', () => {
    const resampler = new Pcm16Resampler(16000, 24000);
    const whole = resampler.process(pcmTone(1600, 12000)); // 100 ms → ~150 ms
    expect(whole.byteLength % 2).toBe(0);
    expect(whole.byteLength).toBeGreaterThanOrEqual(4790);
    expect(whole.byteLength).toBeLessThanOrEqual(4800);

    const resampler2 = new Pcm16Resampler(16000, 24000);
    const a = resampler2.process(pcmTone(800, 12000));
    const b = resampler2.process(pcmTone(800, 12000));
    expect(a.byteLength).toBeGreaterThan(0);
    expect(b.byteLength).toBeGreaterThan(0);
    expect(a.byteLength + b.byteLength).toBe(whole.byteLength);
    expect(concatBytes([a, b]).byteLength).toBe(whole.byteLength);
  });

  it('computes RMS and ignores empty chunks', () => {
    expect(pcm16Rms(new Uint8Array(0))).toBe(0);
    expect(pcm16Rms(pcmSilence(400))).toBe(0);
    const rms = pcm16Rms(pcmTone(800, 16384));
    expect(rms).toBeGreaterThan(0.3);
    expect(rms).toBeLessThan(0.5);
  });
});

describe('EndpointDetector', () => {
  it('maps endpoint modes to silence durations', () => {
    expect(endpointSilenceMs('fast')).toBe(450);
    expect(endpointSilenceMs('balanced')).toBe(650);
    expect(endpointSilenceMs('accurate')).toBe(950);
  });

  it('detects speech onset after two frames and emits an endpoint after silence', () => {
    const detector = new EndpointDetector({ silenceMs: 200, minSpeechMs: 100, maxSpeechMs: 1000 });
    const frameLoud = pcmTone(320, 8000); // 20 ms
    const frameSilent = pcmSilence(320);

    expect(detector.process(frameLoud).speechStarted).toBe(false);
    expect(detector.process(frameLoud).speechStarted).toBe(true);
    // 120 ms of speech
    for (let i = 0; i < 5; i++) expect(detector.process(frameLoud).endpoint).toBe(false);
    // silence until the 200ms threshold
    let endpoint = false;
    for (let i = 0; i < 12; i++) {
      const step = detector.process(frameSilent);
      if (step.endpoint) {
        endpoint = true;
        expect(step.speechMs).toBeGreaterThanOrEqual(100);
        break;
      }
    }
    expect(endpoint).toBe(true);
    expect(detector.isSpeaking).toBe(false);
  });

  it('forces an endpoint when speech runs too long', () => {
    const detector = new EndpointDetector({ silenceMs: 500, minSpeechMs: 50, maxSpeechMs: 200 });
    detector.process(pcmTone(320, 8000));
    detector.process(pcmTone(320, 8000));
    let ended = false;
    for (let i = 0; i < 20 && !ended; i++) ended = detector.process(pcmTone(320, 8000)).endpoint;
    expect(ended).toBe(true);
  });
});

describe('TranslationPipeline', () => {
  it('emits partial updates without translating when partialTranslation is off, then commits translated final', async () => {
    const translator = makeTranslator();
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'openai-stt',
      translator,
      partialTranslation: false,
      emit: c.emit
    });

    pipeline.onPartial('Hello everyone');
    expect(c.updates().at(-1)!.turn.original).toBe('Hello everyone');
    expect(c.updates().at(-1)!.turn.translation).toBe('');
    expect(c.updates().at(-1)!.turn.speaker).toBe('Đối tác');
    expect(translator.calls).toHaveLength(0);

    pipeline.onFinal('Hello everyone, welcome to the meeting.');
    await waitFor(() => c.commits().length === 1);
    expect(translator.calls).toHaveLength(1);
    expect(translator.calls[0]).toMatchObject({ text: 'Hello everyone, welcome to the meeting.', source: 'en', target: 'vi' });
    const commit = c.commits()[0].turn;
    expect(commit.status).toBe('final');
    expect(commit.original).toBe('Hello everyone, welcome to the meeting.');
    expect(commit.translation).toBe('[vi] Hello everyone, welcome to the meeting.');
    expect(commit.sourceLang).toBe('en');
    expect(commit.targetLang).toBe('vi');
    // The partial and final share the same turn id.
    expect(commit.id).toBe(c.updates()[0].turn.id);
  });

  it('uses ASR language hints and speaker for the mic channel', async () => {
    const translator = makeTranslator();
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'mic',
      channel: 'mic',
      provider: 'local',
      translator,
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onPartial('Xin chào mọi người', 'vi');
    pipeline.onFinal('Xin chào mọi người', 'vi');
    await waitFor(() => c.commits().length === 1);
    const turn = c.commits()[0].turn;
    expect(turn.speaker).toBe('Bạn');
    expect(turn.sourceLang).toBe('vi');
    expect(turn.targetLang).toBe('en');
    expect(translator.calls[0]).toMatchObject({ source: 'vi', target: 'en' });
  });

  it('commits the original without translation and emits a non-fatal error when translation fails', async () => {
    const translator = makeTranslator(() => Promise.reject(new Error('Bộ dịch timeout')));
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator,
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onFinal('The budget is approved.');
    await waitFor(() => c.commits().length === 1);
    expect(c.commits()[0].turn.translation).toBe('');
    expect(c.commits()[0].turn.original).toBe('The budget is approved.');
    expect(c.errors().some((e) => e.message.includes('timeout'))).toBe(true);
  });

  it('translates partials on a throttle interval and discards stale partial translations', async () => {
    let releaseFirst: ((v: string) => void) | null = null;
    let call = 0;
    const translator = makeTranslator(async (text, _s, target) => {
      call += 1;
      if (call === 1) {
        return new Promise<string>((resolve) => {
          releaseFirst = resolve;
        });
      }
      return `[${target}] ${text}`;
    });
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator,
      partialTranslation: true,
      partialIntervalMs: 0,
      emit: c.emit
    });

    pipeline.onPartial('Hello everyone in the room');
    await waitFor(() => translator.calls.length === 1);
    // The hypothesis changes while the first partial translation is still in flight.
    pipeline.onPartial('Hello everyone in the room today');
    releaseFirst!('STALE TRANSLATION');
    await sleep(30);
    expect(c.updates().some((u) => u.turn.translation === 'STALE TRANSLATION')).toBe(false);

    // The pipeline retries with the latest text.
    await waitFor(() => translator.calls.length >= 2);
    await waitFor(() => c.updates().at(-1)!.turn.translation === '[vi] Hello everyone in the room today');

    // A final identical to the last partial reuses the cached translation instead of calling the model again.
    const callsBeforeFinal = translator.calls.length;
    pipeline.onFinal('Hello everyone in the room today');
    await waitFor(() => c.commits().length === 1);
    expect(translator.calls.length).toBe(callsBeforeFinal);
    expect(c.commits()[0].turn.translation).toBe('[vi] Hello everyone in the room today');
  });

  it('serializes final translations in order', async () => {
    const order: string[] = [];
    const translator = makeTranslator(async (text) => {
      order.push(`start:${text}`);
      await sleep(text === 'First sentence' ? 40 : 5);
      order.push(`end:${text}`);
      return `vi:${text}`;
    });
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator,
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onFinal('First sentence');
    pipeline.onFinal('Second sentence');
    await waitFor(() => c.commits().length === 2);
    expect(order).toEqual(['start:First sentence', 'end:First sentence', 'start:Second sentence', 'end:Second sentence']);
    expect(c.commits().map((x) => x.turn.original)).toEqual(['First sentence', 'Second sentence']);
  });

  it('honors an ASR language hint outside vi/en and translates Chinese -> Vietnamese on the system channel', async () => {
    const translator = makeTranslator();
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator,
      partialTranslation: false,
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      emit: c.emit
    });
    pipeline.onPartial('是的，也弹了。', 'zh');
    pipeline.onFinal('是的，也弹了。', 'zh');
    await waitFor(() => c.commits().length === 1);
    expect(translator.calls[0]).toMatchObject({ text: '是的，也弹了。', source: 'zh', target: 'vi' });
    const turn = c.commits()[0].turn;
    expect(turn.sourceLang).toBe('zh');
    expect(turn.targetLang).toBe('vi');
    expect(turn.original).toBe('是的，也弹了。');
    expect(turn.translation).toBe('[vi] 是的，也弹了。');
    expect(c.updates()[0].turn.sourceLang).toBe('zh');
    expect(c.updates()[0].turn.targetLang).toBe('vi');
  });

  it('translates the mic channel from Vietnamese into the counterpart language (zh)', async () => {
    const translator = makeTranslator();
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'mic',
      channel: 'mic',
      provider: 'local',
      translator,
      partialTranslation: false,
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      emit: c.emit
    });
    pipeline.onFinal('Tôi đồng ý.', 'vi');
    await waitFor(() => c.commits().length === 1);
    expect(translator.calls[0]).toMatchObject({ source: 'vi', target: 'zh' });
    expect(c.commits()[0].turn).toMatchObject({ sourceLang: 'vi', targetLang: 'zh', speaker: 'Bạn' });
  });

  it('falls back to script detection and channel language when ASR returns no usable language', async () => {
    const translator = makeTranslator();
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator,
      partialTranslation: false,
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      emit: c.emit
    });
    pipeline.onFinal('花晓辣了', 'other');
    await waitFor(() => c.commits().length === 1);
    expect(translator.calls[0]).toMatchObject({ source: 'zh', target: 'vi' });
    expect(c.commits()[0].turn).toMatchObject({ sourceLang: 'zh', targetLang: 'vi' });

    // No script clues at all -> expected channel language (zh) is used, not English.
    const translator2 = makeTranslator();
    const c2 = collect();
    const pipeline2 = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator: translator2,
      partialTranslation: false,
      myLanguage: 'vi',
      counterpartLanguage: 'zh',
      emit: c2.emit
    });
    pipeline2.onFinal('...', undefined);
    await waitFor(() => c2.commits().length === 1);
    expect(translator2.calls[0]).toMatchObject({ source: 'zh', target: 'vi' });
    expect(c2.commits()[0].turn).toMatchObject({ sourceLang: 'zh', targetLang: 'vi' });
  });

  it('uses auto-detected language on the mic channel when it is not my language', async () => {
    const translator = makeTranslator();
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'mic',
      channel: 'mic',
      provider: 'local',
      translator,
      partialTranslation: false,
      myLanguage: 'vi',
      counterpartLanguage: 'en',
      emit: c.emit
    });
    // Suppose the user speaks Chinese on the mic while the counterpart language is English:
    // the turn goes to the counterpart's language (en), not the hard-coded vi<->en opposite.
    pipeline.onFinal('你好世界', 'zh');
    await waitFor(() => c.commits().length === 1);
    expect(translator.calls[0]).toMatchObject({ source: 'zh', target: 'en' });
    expect(c.commits()[0].turn).toMatchObject({ sourceLang: 'zh', targetLang: 'en', speaker: 'Bạn' });
  });

  it('drops unfinished partials and stops cleanly', async () => {
    const translator = makeTranslator(async () => {
      await sleep(10);
      return 'x';
    });
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator,
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onPartial('partial text only');
    pipeline.dropPartial();
    await pipeline.stop();
    pipeline.onPartial('ignored after stop');
    expect(c.commits()).toHaveLength(0);
    expect(c.updates()).toHaveLength(1);
  });
});

describe('TranslationPipeline speaker diarization labels', () => {
  it('labels system speakers as Đối tác N and keeps the speakerId', async () => {
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onPartial('Hello from the second partner', 'en', '2');
    expect(c.updates().at(-1)!.turn).toMatchObject({ speaker: 'Đối tác 2', speakerId: '2' });
    pipeline.onFinal('Hello from the second partner', 'en', '2');
    await waitFor(() => c.commits().length === 1);
    expect(c.commits()[0].turn).toMatchObject({ speaker: 'Đối tác 2', speakerId: '2', status: 'final' });

    pipeline.onPartial('Now the first partner speaks', 'en', '1');
    expect(c.updates().at(-1)!.turn).toMatchObject({ speaker: 'Đối tác 1', speakerId: '1' });
    await pipeline.stop();
  });

  it('labels mic speakers as Bạn (id 1) and Bạn N for other voices', async () => {
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'mic',
      channel: 'mic',
      provider: 'local',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onPartial('Xin chào mọi người', 'vi', '1');
    expect(c.updates().at(-1)!.turn).toMatchObject({ speaker: 'Bạn', speakerId: '1' });
    pipeline.onFinal('Xin chào mọi người', 'vi', '1');
    await waitFor(() => c.commits().length === 1);
    expect(c.commits()[0].turn).toMatchObject({ speaker: 'Bạn', speakerId: '1' });

    pipeline.onPartial('Tôi đồng ý', 'vi', '2');
    expect(c.updates().at(-1)!.turn).toMatchObject({ speaker: 'Bạn 2', speakerId: '2' });
    pipeline.onFinal('Tôi đồng ý', 'vi', '2');
    await waitFor(() => c.commits().length === 2);
    expect(c.commits()[1].turn).toMatchObject({ speaker: 'Bạn 2', speakerId: '2' });
    await pipeline.stop();
  });

  it('lets the final speaker override a partial label and keeps defaults when no speaker is sent', async () => {
    const c = collect();
    const pipeline = new TranslationPipeline({
      channelId: 'system',
      channel: 'system',
      provider: 'local',
      translator: makeTranslator(),
      partialTranslation: false,
      emit: c.emit
    });
    pipeline.onPartial('First guess', 'en', '1');
    expect(c.updates().at(-1)!.turn.speaker).toBe('Đối tác 1');
    pipeline.onFinal('First guess', 'en', '2');
    await waitFor(() => c.commits().length === 1);
    expect(c.commits()[0].turn).toMatchObject({ speaker: 'Đối tác 2', speakerId: '2' });

    pipeline.onPartial('No diarization here', 'en');
    expect(c.updates().at(-1)!.turn.speaker).toBe('Đối tác');
    expect(c.updates().at(-1)!.turn.speakerId).toBeUndefined();
    pipeline.onFinal('No diarization here', 'en');
    await waitFor(() => c.commits().length === 2);
    expect(c.commits()[1].turn.speaker).toBe('Đối tác');
    expect(c.commits()[1].turn.speakerId).toBeUndefined();
    await pipeline.stop();
  });
});
