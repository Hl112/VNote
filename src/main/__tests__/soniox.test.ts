import { describe, expect, it } from 'vitest';
import type { SttEvent, Turn } from '../../shared/types';
import { TurnBuilder } from '../soniox';

function collect(channelId: string, channel: 'mic' | 'system' = 'system') {
  const events: SttEvent[] = [];
  const builder = new TurnBuilder(channelId, channel, (ev) => events.push(ev));
  const updates = () => events.filter((e): e is Extract<SttEvent, { type: 'update' }> => e.type === 'update');
  const commits = () => events.filter((e): e is Extract<SttEvent, { type: 'commit' }> => e.type === 'commit');
  return { builder, events, updates, commits };
}

describe('TurnBuilder', () => {
  it('streams partial originals/translations and commits one turn at <end>', () => {
    const { builder, updates, commits } = collect('system');

    builder.handleResult({
      tokens: [{ text: 'Hello', is_final: false, translation_status: 'original', language: 'en' }]
    });
    expect(updates()).toHaveLength(1);
    expect(updates()[0].turn).toMatchObject({
      original: 'Hello',
      translation: '',
      sourceLang: 'en',
      targetLang: 'vi',
      status: 'partial',
      speaker: 'Đối tác'
    });
    const id = updates()[0].turn.id;

    builder.handleResult({
      tokens: [
        { text: 'Hello', is_final: true, translation_status: 'original', language: 'en' },
        { text: ' there', is_final: false, translation_status: 'original', language: 'en' },
        { text: 'Xin', is_final: false, translation_status: 'translation', language: 'vi', source_language: 'en' }
      ]
    });
    const latest = updates().at(-1)!.turn;
    expect(latest.id).toBe(id);
    expect(latest.original).toBe('Hello there');
    expect(latest.translation).toBe('Xin');
    expect(latest.status).toBe('partial');

    builder.handleResult({
      tokens: [
        { text: ' there', is_final: true, translation_status: 'original', language: 'en' },
        { text: 'Xin', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' },
        { text: ' chào', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' },
        { text: '<end>', is_final: true }
      ]
    });

    expect(commits()).toHaveLength(1);
    const turn = commits()[0].turn;
    expect(turn).toMatchObject({
      id,
      channelId: 'system',
      channel: 'system',
      speaker: 'Đối tác',
      sourceLang: 'en',
      targetLang: 'vi',
      original: 'Hello there',
      translation: 'Xin chào',
      status: 'final'
    });
    expect(typeof turn.endedAt).toBe('number');
  });

  it('keeps final tokens exactly once across incremental results', () => {
    const { builder, updates } = collect('mic', 'mic');
    builder.handleResult({
      tokens: [
        { text: 'Cảm', is_final: true, translation_status: 'original', language: 'vi' },
        { text: ' ơn', is_final: false, translation_status: 'original', language: 'vi' }
      ]
    });
    builder.handleResult({
      tokens: [
        { text: ' ơn', is_final: true, translation_status: 'original', language: 'vi' },
        { text: 'Thank', is_final: false, translation_status: 'translation', language: 'en', source_language: 'vi' }
      ]
    });
    const turn = updates().at(-1)!.turn;
    expect(turn.original).toBe('Cảm ơn');
    expect(turn.translation).toBe('Thank');
    expect(turn.sourceLang).toBe('vi');
    expect(turn.targetLang).toBe('en');
    expect(turn.speaker).toBe('Bạn');
  });

  it('attaches late translation tokens to the just-committed turn', () => {
    const { builder, events, commits } = collect('system');
    builder.handleResult({
      tokens: [
        { text: 'Good', is_final: true, translation_status: 'original', language: 'en' },
        { text: ' morn', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' },
        { text: '<end>', is_final: true }
      ]
    });
    const committed = commits()[0].turn;
    expect(committed.translation).toBe('morn');

    // Continuation of a word arrives after the endpoint: no artificial space.
    builder.handleResult({
      tokens: [{ text: 'ing', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }]
    });
    const late = events.at(-1) as Extract<SttEvent, { type: 'update' }>;
    expect(late.type).toBe('update');
    expect(late.turn.id).toBe(committed.id);
    expect(late.turn.translation).toBe('morning');
    expect(late.turn.status).toBe('final');

    // A new word boundary keeps its leading space, outer whitespace trimmed.
    builder.handleResult({
      tokens: [{ text: ' everyone', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' }]
    });
    const late2 = events.at(-1) as Extract<SttEvent, { type: 'update' }>;
    expect(late2.turn.translation).toBe('morning everyone');
  });

  it('splits turns on a language switch and routes translations by source_language', () => {
    const { builder, events, commits, updates } = collect('system');

    builder.handleResult({
      tokens: [{ text: 'Cảm ơn', is_final: true, translation_status: 'original', language: 'vi' }]
    });

    // Language switches without <end>; old translation starts arriving in the same message.
    builder.handleResult({
      tokens: [
        { text: 'Thanks', is_final: true, translation_status: 'original', language: 'en' },
        { text: 'Thank', is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' },
        { text: ' you', is_final: true, translation_status: 'translation', language: 'en', source_language: 'vi' }
      ]
    });
    expect(commits()).toHaveLength(1);
    // The old turn was committed first, then updated with the late translation (same id, final).
    const viEvents = events.filter(
      (e): e is Extract<SttEvent, { type: 'update' | 'commit' }> =>
        (e.type === 'update' || e.type === 'commit') && e.turn.id === commits()[0].turn.id
    );
    expect(viEvents.at(-1)!.type).toBe('update');
    expect(viEvents.at(-1)!.turn).toMatchObject({
      sourceLang: 'vi',
      targetLang: 'en',
      original: 'Cảm ơn',
      translation: 'Thank you',
      status: 'final'
    });
    const partialEn = updates().at(-1)!.turn;
    expect(partialEn).toMatchObject({ sourceLang: 'en', targetLang: 'vi', original: 'Thanks', translation: '', status: 'partial' });

    builder.handleResult({
      tokens: [
        { text: ' a lot', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' },
        { text: '<end>', is_final: true }
      ]
    });
    expect(commits()).toHaveLength(2);
    expect(commits()[1].turn).toMatchObject({ sourceLang: 'en', original: 'Thanks', translation: 'a lot', status: 'final' });
  });

  it('labels diarized speakers on both channels (system Đối tác N, mic Bạn / Bạn N)', () => {
    const evs: SttEvent[] = [];
    const builder = new TurnBuilder('system', 'system', (ev) => evs.push(ev));
    builder.handleResult({
      tokens: [{ text: 'Hi', is_final: false, translation_status: 'original', language: 'en', speaker: '2' }]
    });
    const t = (evs[0] as Extract<SttEvent, { type: 'update' }>).turn;
    expect(t.speaker).toBe('Đối tác 2');
    expect(t.speakerId).toBe('2');

    const micEvents: SttEvent[] = [];
    const micBuilder = new TurnBuilder('mic', 'mic', (ev) => micEvents.push(ev));
    micBuilder.handleResult({
      tokens: [{ text: 'Chào', is_final: false, translation_status: 'original', language: 'vi', speaker: '1' }]
    });
    const mt = (micEvents[0] as Extract<SttEvent, { type: 'update' }>).turn;
    expect(mt.speaker).toBe('Bạn');
    expect(mt.speakerId).toBe('1');

    micBuilder.handleResult({ tokens: [{ text: '<end>', is_final: true }] });
    micBuilder.handleResult({
      tokens: [{ text: 'Xin chào', is_final: false, translation_status: 'original', language: 'vi', speaker: '2' }]
    });
    const mt2 = (micEvents.filter((e) => e.type === 'update').at(-1) as Extract<SttEvent, { type: 'update' }>).turn;
    expect(mt2.speaker).toBe('Bạn 2');
    expect(mt2.speakerId).toBe('2');
  });

  it('splits a turn when the speaker changes without an endpoint', () => {
    const { builder, commits, updates } = collect('system');
    builder.handleResult({
      tokens: [
        { text: 'Hello', is_final: true, translation_status: 'original', language: 'en', speaker: '1' },
        { text: 'Xin chào', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en', speaker: '1' }
      ]
    });
    builder.handleResult({
      tokens: [{ text: 'Sure', is_final: true, translation_status: 'original', language: 'en', speaker: '2' }]
    });
    expect(commits()).toHaveLength(1);
    expect(commits()[0].turn).toMatchObject({ speaker: 'Đối tác 1', original: 'Hello' });
    expect(updates().at(-1)!.turn).toMatchObject({ speaker: 'Đối tác 2', original: 'Sure', status: 'partial' });
    builder.handleResult({ tokens: [{ text: '<end>', is_final: true }] });
    expect(commits()).toHaveLength(2);
    expect(commits()[1].turn).toMatchObject({ speaker: 'Đối tác 2', original: 'Sure', status: 'final' });
  });

  it('commits on <fin> and on finished without double-committing', () => {
    const { builder, commits } = collect('system');
    builder.handleResult({
      tokens: [
        { text: 'One', is_final: true, translation_status: 'original', language: 'en' },
        { text: 'Một', is_final: true, translation_status: 'translation', language: 'vi', source_language: 'en' },
        { text: '<fin>', is_final: true }
      ]
    });
    expect(commits()).toHaveLength(1);
    builder.handleResult({ tokens: [], finished: true });
    expect(commits()).toHaveLength(1);

    builder.handleResult({
      tokens: [{ text: 'Two', is_final: true, translation_status: 'original', language: 'en' }]
    });
    builder.handleResult({ tokens: [], finished: true });
    const turns: Turn[] = commits().map((c) => c.turn);
    expect(turns.map((t) => t.original)).toEqual(['One', 'Two']);
    expect(turns[0].translation).toBe('Một');
  });

  it('generates unique turn ids for every builder instance (reconnects and new sessions)', () => {
    const first = collect('mic', 'mic');
    first.builder.handleResult({ tokens: [{ text: 'Lần một', is_final: true, translation_status: 'original', language: 'vi' }] });
    const second = collect('mic', 'mic');
    second.builder.handleResult({ tokens: [{ text: 'Lần hai', is_final: true, translation_status: 'original', language: 'vi' }] });
    const idA = first.updates()[0].turn.id;
    const idB = second.updates()[0].turn.id;
    expect(idA).not.toBe(idB);
  });

  it('keeps other source languages instead of discarding them (fr -> vi for a vi/en pair)', () => {
    const { builder, commits } = collect('system');
    builder.handleResult({
      tokens: [
        { text: 'Bonjour', is_final: true, translation_status: 'none', language: 'fr' },
        { text: '<end>', is_final: true }
      ]
    });
    const t = commits()[0].turn;
    expect(t.sourceLang).toBe('fr');
    expect(t.targetLang).toBe('vi');
    expect(t.original).toBe('Bonjour');
  });

  it('uses the configured vi/zh pair for target language and keeps Chinese source language', () => {
    const events: SttEvent[] = [];
    const pair = { myLanguage: 'vi', counterpartLanguage: 'zh' };
    const system = new TurnBuilder('system', 'system', (ev) => events.push(ev), pair);
    system.handleResult({
      tokens: [
        { text: '是的，也弹了。', is_final: true, translation_status: 'original', language: 'zh' },
        { text: '<end>', is_final: true }
      ]
    });
    const sysTurn = events.filter((e): e is Extract<SttEvent, { type: 'commit' }> => e.type === 'commit')[0].turn;
    expect(sysTurn.sourceLang).toBe('zh');
    expect(sysTurn.targetLang).toBe('vi');

    const micEvents: SttEvent[] = [];
    const mic = new TurnBuilder('mic', 'mic', (ev) => micEvents.push(ev), pair);
    mic.handleResult({
      tokens: [
        { text: 'Tôi đồng ý', is_final: true, translation_status: 'original', language: 'vi' },
        { text: '<end>', is_final: true }
      ]
    });
    const micTurn = micEvents.filter((e): e is Extract<SttEvent, { type: 'commit' }> => e.type === 'commit')[0].turn;
    expect(micTurn.sourceLang).toBe('vi');
    expect(micTurn.targetLang).toBe('zh');
  });
});
