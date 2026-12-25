import { useCallback, useEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { createPortal } from 'react-dom';
import { languageDisplayName, languageShortLabel } from '@shared/languages';
import type { SelectionAssistMode, SelectionAssistResult } from '@shared/types';
import { Icon } from './Icon';

interface SelectionAssistProps {
  /** Panel body whose text can be selected. */
  containerRef: RefObject<HTMLElement | null>;
  source: 'notes' | 'suggestions';
  meetingTitle: string;
  meetingSummary?: string;
}

interface AnchorRect {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

interface MenuState {
  text: string;
  rect: AnchorRect;
}

interface PopoverState {
  mode: SelectionAssistMode;
  text: string;
  rect: AnchorRect;
}

const ASK_QUICK_PROMPTS = [
  'Giải thích đoạn này ngắn gọn.',
  'Tóm tắt ý chính của đoạn này.',
  'Viết lại đoạn này tự nhiên, trang trọng hơn.',
  'Tôi nên làm gì tiếp theo từ đoạn này?'
];

const MENU_WIDTH = 168;
const POPOVER_WIDTH = 356;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function menuPosition(rect: AnchorRect): { left: number; top: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = clamp(rect.left + rect.width / 2 - MENU_WIDTH / 2, 8, vw - MENU_WIDTH - 8);
  const above = rect.top - 48 >= 8;
  const top = above ? rect.top - 48 : clamp(rect.bottom + 8, 8, vh - 48);
  return { left, top };
}

function popoverPosition(rect: AnchorRect, height = 380): { left: number; top: number; maxHeight: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = clamp(rect.left, 8, vw - POPOVER_WIDTH - 8);
  const belowTop = rect.bottom + 10;
  const top = belowTop + Math.min(height, 300) <= vh - 8 ? belowTop : clamp(vh - height - 8, 8, vh - 160);
  return { left, top, maxHeight: Math.max(180, vh - top - 12) };
}

export function SelectionAssist({ containerRef, source, meetingTitle, meetingSummary }: SelectionAssistProps) {
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [popover, setPopover] = useState<PopoverState | null>(null);
  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<SelectionAssistResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const requestSeq = useRef(0);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const copyTimer = useRef<number | null>(null);

  const evaluateSelection = useCallback(() => {
    const container = containerRef.current;
    const sel = window.getSelection();
    if (!container || !sel || sel.isCollapsed || sel.rangeCount === 0) {
      setMenu(null);
      return;
    }
    const range = sel.getRangeAt(0);
    if (!container.contains(range.commonAncestorContainer)) {
      setMenu(null);
      return;
    }
    const text = sel.toString().replace(/\r\n/g, '\n').trim().slice(0, 4000);
    if (text.length < 2) {
      setMenu(null);
      return;
    }
    const box = range.getBoundingClientRect();
    if (!box || (box.width === 0 && box.height === 0)) {
      setMenu(null);
      return;
    }
    setMenu({ text, rect: { top: box.top, bottom: box.bottom, left: box.left, width: box.width } });
  }, [containerRef]);

  // Show the small action menu right after the user finishes selecting text.
  useEffect(() => {
    const onUp = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('[data-selection-ui]')) return;
      window.setTimeout(evaluateSelection, 0);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.shiftKey || event.key === 'Shift') window.setTimeout(evaluateSelection, 0);
    };
    document.addEventListener('mouseup', onUp);
    document.addEventListener('keyup', onKeyUp);
    return () => {
      document.removeEventListener('mouseup', onUp);
      document.removeEventListener('keyup', onKeyUp);
    };
  }, [evaluateSelection]);

  // Hide the menu when the selection collapses; close everything on outside click / Escape.
  useEffect(() => {
    const onSelectionChange = () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) setMenu(null);
    };
    const onMouseDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest?.('[data-selection-ui]')) return;
      setMenu(null);
      setPopover(null);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && (menu || popover)) {
        event.stopPropagation();
        setMenu(null);
        setPopover(null);
      }
    };
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('mousedown', onMouseDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('mousedown', onMouseDown, true);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menu, popover]);

  useEffect(() => {
    return () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    };
  }, []);

  const ask = useCallback(
    async (mode: SelectionAssistMode, text: string, q?: string) => {
      const seq = ++requestSeq.current;
      setLoading(true);
      setError(null);
      setResult(null);
      setCopied(false);
      try {
        const res = await window.vnote.ai.assist({
          mode,
          text,
          question: mode === 'ask' ? q : undefined,
          source,
          meetingTitle,
          meetingSummary
        });
        if (seq !== requestSeq.current) return;
        if (!res.ok) {
          setError(res.error);
          return;
        }
        setResult(res.data);
      } catch (err) {
        if (seq !== requestSeq.current) return;
        setError(err instanceof Error ? err.message : 'Không gọi được AI. Hãy thử lại.');
      } finally {
        if (seq === requestSeq.current) setLoading(false);
      }
    },
    [meetingSummary, meetingTitle, source]
  );

  const openTranslate = useCallback(() => {
    if (!menu) return;
    const next = { mode: 'translate' as const, text: menu.text, rect: menu.rect };
    setMenu(null);
    setPopover(next);
    setQuestion('');
    void ask('translate', next.text);
  }, [ask, menu]);

  const openAsk = useCallback(() => {
    if (!menu) return;
    const next = { mode: 'ask' as const, text: menu.text, rect: menu.rect };
    setMenu(null);
    setPopover(next);
    setQuestion('');
    setResult(null);
    setError(null);
    setLoading(false);
    window.setTimeout(() => inputRef.current?.focus(), 30);
  }, [menu]);

  const submitAsk = useCallback(
    (value?: string) => {
      if (!popover) return;
      const q = (value ?? question).trim();
      if (!q) {
        setError('Hãy nhập câu hỏi cho AI hoặc chọn một gợi ý bên dưới.');
        return;
      }
      setQuestion(q);
      void ask('ask', popover.text, q);
    },
    [ask, popover, question]
  );

  const closePopover = useCallback(() => {
    requestSeq.current += 1;
    setPopover(null);
    setLoading(false);
  }, []);

  const copyResult = useCallback(async () => {
    if (!result?.text) return;
    try {
      await window.vnote.app.copyText(result.text);
      setCopied(true);
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard failures are non-fatal.
    }
  }, [result]);

  const menuPos = menu ? menuPosition(menu.rect) : null;
  const popPos = popover ? popoverPosition(popover.rect) : null;

  return (
    <>
      {menu &&
        menuPos &&
        createPortal(
          <div
            className="selection-menu"
            data-selection-ui
            data-testid="selection-menu"
            role="menu"
            aria-label="Thao tác với đoạn đã chọn"
            style={{ left: menuPos.left, top: menuPos.top, width: MENU_WIDTH }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <button
              type="button"
              role="menuitem"
              className="selection-menu-btn"
              data-testid="selection-translate"
              onClick={openTranslate}
              title="Dịch đoạn đã chọn"
            >
              <Icon name="globe" size={14} />
              Dịch
            </button>
            <span className="selection-menu-sep" aria-hidden="true" />
            <button
              type="button"
              role="menuitem"
              className="selection-menu-btn"
              data-testid="selection-ask"
              onClick={openAsk}
              title="Hỏi AI về đoạn đã chọn"
            >
              <Icon name="sparkles" size={14} />
              Hỏi AI
            </button>
          </div>,
          document.body
        )}

      {popover &&
        popPos &&
        createPortal(
          <div
            className="selection-popover"
            data-selection-ui
            data-testid="selection-popover"
            data-mode={popover.mode}
            role="dialog"
            aria-label={popover.mode === 'translate' ? 'Dịch đoạn đã chọn' : 'Hỏi AI về đoạn đã chọn'}
            style={{ left: popPos.left, top: popPos.top, width: POPOVER_WIDTH, maxHeight: popPos.maxHeight }}
          >
            <header className="selection-pop-head">
              <div className="selection-pop-title">
                <Icon name={popover.mode === 'translate' ? 'globe' : 'sparkles'} size={15} />
                <span>
                  {popover.mode === 'translate'
                    ? result?.sourceLang && result?.targetLang
                      ? `Dịch · ${languageShortLabel(result.sourceLang)} → ${languageShortLabel(result.targetLang)}`
                      : 'Dịch đoạn đã chọn'
                    : 'Hỏi AI về đoạn đã chọn'}
                </span>
              </div>
              <button
                type="button"
                className="icon-btn selection-pop-close"
                data-testid="selection-close"
                onClick={closePopover}
                aria-label="Đóng"
                title="Đóng (Esc)"
              >
                <Icon name="x" size={15} />
              </button>
            </header>

            <div className="selection-quote" title={popover.text}>
              {popover.text}
            </div>

            {popover.mode === 'ask' && (
              <form
                className="selection-ask-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  submitAsk();
                }}
              >
                <textarea
                  ref={inputRef}
                  id="selection-question"
                  className="selection-input"
                  data-testid="selection-question"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault();
                      submitAsk();
                    }
                  }}
                  rows={2}
                  placeholder="Hỏi AI về đoạn này… (vd. giải thích, tóm tắt, viết lại, nên làm gì tiếp?)"
                  aria-label="Câu hỏi cho AI"
                />
                <div className="selection-chips" aria-label="Câu hỏi gợi ý">
                  {ASK_QUICK_PROMPTS.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      className="selection-chip"
                      data-testid="selection-chip"
                      onClick={() => submitAsk(prompt)}
                      disabled={loading}
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
                <div className="selection-ask-actions">
                  <button
                    type="submit"
                    className="btn btn-small btn-primary selection-send"
                    data-testid="selection-send"
                    disabled={loading || !question.trim()}
                  >
                    {loading ? <span className="spinner spinner-sm" aria-hidden="true" /> : <Icon name="message" size={13} />}
                    {loading ? 'Đang hỏi…' : 'Hỏi AI'}
                  </button>
                </div>
              </form>
            )}

            {popover.mode === 'translate' && loading && (
              <div className="selection-loading" data-testid="selection-loading">
                <span className="spinner spinner-sm" aria-hidden="true" />
                Đang dịch…
              </div>
            )}

            {popover.mode === 'ask' && loading && (
              <div className="selection-loading" data-testid="selection-loading">
                <span className="spinner spinner-sm" aria-hidden="true" />
                Đang hỏi AI…
              </div>
            )}

            {error && (
              <div className="selection-error" role="alert" data-testid="selection-error">
                <Icon name="alert" size={14} />
                <span>{error}</span>
              </div>
            )}

            {result && (
              <div className="selection-result-wrap">
                <div className="selection-result" data-testid="selection-result" lang={result.targetLang}>
                  {result.text}
                </div>
                <div className="selection-result-foot">
                  <span className="selection-result-meta">
                    {result.mode === 'translate'
                      ? result.provider === 'translator'
                        ? `Bộ dịch${result.model ? ` · ${result.model}` : ''}`
                        : `AI${result.model ? ` · ${result.model}` : ''}`
                      : `AI${result.model ? ` · ${result.model}` : ''}`}
                    {result.mode === 'translate' && result.targetLang ? ` · ${languageDisplayName(result.targetLang)}` : ''}
                  </span>
                  <button
                    type="button"
                    className={`copy-btn ${copied ? 'is-copied' : ''}`}
                    data-testid="selection-copy"
                    onClick={() => void copyResult()}
                    title="Sao chép kết quả"
                  >
                    <Icon name={copied ? 'check' : 'copy'} size={12} />
                    {copied ? 'Đã chép' : 'Chép'}
                  </button>
                </div>
              </div>
            )}
          </div>,
          document.body
        )}
    </>
  );
}
