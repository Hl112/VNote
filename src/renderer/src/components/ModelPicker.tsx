import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon';

interface ModelPickerProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** Increment to open the popover (e.g. after fetching models). */
  openSignal?: number;
  emptyHint?: string;
}

interface PopoverPosition {
  left: number;
  width: number;
  top?: number;
  bottom?: number;
  maxHeight: number;
}

export function ModelPicker({
  id,
  value,
  onChange,
  options,
  placeholder,
  ariaLabel,
  disabled,
  openSignal = 0,
  emptyHint
}: ModelPickerProps) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [pos, setPos] = useState<PopoverPosition>({ left: 0, width: 280, top: 0, maxHeight: 280 });
  const lastSignalRef = useRef(openSignal);
  const listboxId = `${id}-listbox`;

  const filtered = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return options;
    return options.filter((option) => option.toLowerCase().includes(q));
  }, [options, filter]);

  const updatePosition = useCallback(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const rect = wrap.getBoundingClientRect();
    const margin = 8;
    const desiredMax = 300;
    const spaceBelow = window.innerHeight - rect.bottom - margin;
    const spaceAbove = rect.top - margin;
    const openUp = spaceBelow < 190 && spaceAbove > spaceBelow;
    const maxHeight = Math.max(130, Math.min(desiredMax, openUp ? spaceAbove : spaceBelow));
    const width = Math.min(Math.max(rect.width, 260), window.innerWidth - margin * 2);
    const left = Math.min(Math.max(margin, rect.left), Math.max(margin, window.innerWidth - width - margin));
    if (openUp) {
      setPos({ left, width, bottom: window.innerHeight - rect.top + 4, maxHeight });
    } else {
      setPos({ left, width, top: rect.bottom + 4, maxHeight });
    }
  }, []);

  const openList = useCallback(
    (initialFilter: string) => {
      updatePosition();
      setFilter(initialFilter);
      setOpen(true);
      setActiveIndex((prev) => {
        const q = initialFilter.trim().toLowerCase();
        const list = q ? options.filter((o) => o.toLowerCase().includes(q)) : options;
        const current = list.findIndex((o) => o === value);
        if (current >= 0) return current;
        return Math.min(prev, Math.max(0, list.length - 1));
      });
    },
    [options, updatePosition, value]
  );

  // Open the list when the parent asks (after "Lấy model" finishes).
  useEffect(() => {
    if (openSignal === lastSignalRef.current) return;
    lastSignalRef.current = openSignal;
    if (openSignal > 0 && options.length > 0) {
      openList('');
      inputRef.current?.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSignal, options.length]);

  // Reposition while open and close on outside clicks.
  useEffect(() => {
    if (!open) return;
    const onResize = () => updatePosition();
    const onScroll = (event: Event) => {
      const target = event.target as Node | null;
      if (target && popoverRef.current && popoverRef.current.contains(target)) return;
      updatePosition();
    };
    const onPointerDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (wrapRef.current?.contains(target) || popoverRef.current?.contains(target)) return;
      setOpen(false);
      setFilter('');
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    document.addEventListener('mousedown', onPointerDown);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('mousedown', onPointerDown);
    };
  }, [open, updatePosition]);

  // Keep the active option visible inside the scrollable list.
  useEffect(() => {
    if (!open) return;
    const node = listRef.current?.querySelector<HTMLElement>(`[data-idx="${activeIndex}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, filtered.length]);

  // Clamp the active index when the filtered list shrinks.
  useEffect(() => {
    if (filtered.length === 0) {
      setActiveIndex(0);
      return;
    }
    setActiveIndex((prev) => Math.min(prev, filtered.length - 1));
  }, [filtered.length]);

  const selectOption = (option: string) => {
    onChange(option);
    setOpen(false);
    setFilter('');
    inputRef.current?.focus();
  };

  const handleChange = (next: string) => {
    onChange(next);
    setFilter(next);
    if (!open) {
      updatePosition();
      setOpen(true);
    }
    setActiveIndex(0);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) {
        openList('');
        return;
      }
      if (filtered.length > 0) setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (!open) {
        openList('');
        return;
      }
      if (filtered.length > 0) setActiveIndex((prev) => Math.max(0, prev - 1));
    } else if (event.key === 'PageDown') {
      if (!open) return;
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((prev) => Math.min(filtered.length - 1, prev + 8));
    } else if (event.key === 'PageUp') {
      if (!open) return;
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex((prev) => Math.max(0, prev - 8));
    } else if (event.key === 'Home') {
      if (!open) return;
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End') {
      if (!open) return;
      event.preventDefault();
      if (filtered.length > 0) setActiveIndex(filtered.length - 1);
    } else if (event.key === 'Enter') {
      if (!open) return;
      event.preventDefault();
      const option = filtered[activeIndex];
      if (option !== undefined) selectOption(option);
      else setOpen(false);
    } else if (event.key === 'Escape') {
      if (open) {
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
        setFilter('');
      }
    } else if (event.key === 'Tab') {
      if (open) setOpen(false);
    }
  };

  const toggleOpen = () => {
    if (open) {
      setOpen(false);
      setFilter('');
    } else {
      openList('');
      inputRef.current?.focus();
    }
  };

  const listMaxHeight = Math.max(90, pos.maxHeight - 32);

  return (
    <div className="model-picker" ref={wrapRef}>
      <input
        ref={inputRef}
        id={id}
        className="input model-picker-input"
        value={value}
        onChange={(event) => handleChange(event.target.value)}
        onFocus={() => {
          if (!open && !disabled) openList('');
        }}
        onClick={() => {
          if (!open && !disabled) openList('');
        }}
        onKeyDown={handleKeyDown}
        placeholder={placeholder}
        spellCheck={false}
        autoComplete="off"
        disabled={disabled}
        role="combobox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-label={ariaLabel}
      />
      <button
        type="button"
        className="model-picker-toggle"
        tabIndex={-1}
        onMouseDown={(event) => event.preventDefault()}
        onClick={toggleOpen}
        disabled={disabled}
        aria-label="Mở danh sách model"
      >
        <Icon name="chevronDown" size={16} className={open ? 'is-open' : undefined} />
      </button>

      {open &&
        createPortal(
          <div
            ref={popoverRef}
            className="model-picker-popover"
            style={{
              left: pos.left,
              width: pos.width,
              top: pos.top,
              bottom: pos.bottom,
              maxHeight: pos.maxHeight
            }}
            onMouseDown={(event) => event.preventDefault()}
          >
            <div className="model-picker-head">
              <span>
                {filter.trim() ? `${filtered.length}/${options.length} model` : `${options.length} model`}
              </span>
              {filter.trim() && <span className="model-picker-query">Lọc: “{filter.trim()}”</span>}
            </div>
            <div
              ref={listRef}
              className="model-picker-list"
              role="listbox"
              id={listboxId}
              style={{ maxHeight: listMaxHeight }}
            >
              {filtered.length === 0 ? (
                <div className="model-picker-empty">
                  {options.length === 0
                    ? emptyHint || 'Bấm "Lấy model" để tải danh sách, hoặc nhập tên model trực tiếp.'
                    : 'Không tìm thấy model phù hợp — vẫn có thể dùng tên bạn vừa nhập.'}
                </div>
              ) : (
                filtered.map((option, index) => (
                  <button
                    key={option}
                    type="button"
                    role="option"
                    aria-selected={value === option}
                    data-idx={index}
                    className={`model-option ${index === activeIndex ? 'is-active' : ''} ${value === option ? 'is-selected' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => selectOption(option)}
                  >
                    <span className="model-option-text">{option}</span>
                    {value === option && <Icon name="check" size={14} />}
                  </button>
                ))
              )}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
