'use client';

import { useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { IconClose, IconSearch } from '@/components/Icons';
import { SUGGESTION_KIND_LABEL } from '@/lib/search';
import type { SearchSuggestion } from '@/lib/search';

type Props = {
  value: string;
  onChange: (next: string) => void;
  suggestions: readonly SearchSuggestion[];
  onSelectSuggestion?: (item: SearchSuggestion) => void;
  placeholder?: string;
  ariaLabel?: string;
  hint?: string;
};

export default function SmartSearchInput({
  value,
  onChange,
  suggestions,
  onSelectSuggestion,
  placeholder = 'ابحث باسم المادة أو الدكتور أو القاعة...',
  ariaLabel = 'بحث ذكي',
  hint,
}: Props) {
  const listId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [focused, setFocused] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);

  const open = focused && value.trim().length > 0 && suggestions.length > 0;
  const highlighted = activeIndex >= 0 && activeIndex < suggestions.length ? suggestions[activeIndex] : null;

  function choose(item: SearchSuggestion) {
    if (onSelectSuggestion) {
      onSelectSuggestion(item);
    } else {
      onChange(item.queryValue);
    }
    setFocused(false);
    setActiveIndex(-1);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (!open) {
      if (e.key === 'Escape' && value) {
        e.preventDefault();
        onChange('');
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((idx) => (idx + 1) % suggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((idx) => (idx <= 0 ? suggestions.length - 1 : idx - 1));
    } else if (e.key === 'Enter' && highlighted) {
      e.preventDefault();
      choose(highlighted);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setFocused(false);
      setActiveIndex(-1);
    }
  }

  return (
    <div
      ref={rootRef}
      className="search-wrap"
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setFocused(false);
          setActiveIndex(-1);
        }
      }}
    >
      <div className="search-input-box">
        <span className="search-icon">
          <IconSearch />
        </span>
        <input
          ref={inputRef}
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={highlighted ? `${listId}-${highlighted.id}` : undefined}
          aria-label={ariaLabel}
          className="input search-field"
          placeholder={placeholder}
          value={value}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            onChange(e.target.value);
            setFocused(true);
            setActiveIndex(-1);
          }}
          onKeyDown={onKeyDown}
        />
        {value ? (
          <button
            type="button"
            className="search-clear"
            aria-label="مسح البحث"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              onChange('');
              setActiveIndex(-1);
              inputRef.current?.focus();
            }}
          >
            <IconClose />
          </button>
        ) : null}
      </div>

      {hint ? <p className="field-hint mt-1.5">{hint}</p> : null}

      {open ? (
        <ul id={listId} role="listbox" aria-label="اقتراحات البحث الفورية" className="search-menu">
          {suggestions.map((item, idx) => (
            <li key={item.id} role="presentation">
              <button
                id={`${listId}-${item.id}`}
                type="button"
                role="option"
                aria-selected={idx === activeIndex}
                className="search-item"
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(item);
                }}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{item.label}</p>
                  <p className="muted truncate text-xs">{item.meta}</p>
                </div>
                <span className="search-tag">{SUGGESTION_KIND_LABEL[item.kind]}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
