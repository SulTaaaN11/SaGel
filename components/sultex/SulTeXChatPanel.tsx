'use client';

import { useEffect, useId, useRef } from 'react';
import type { FormEvent, KeyboardEvent } from 'react';
import Link from 'next/link';
import { IconClose } from '@/components/Icons';
import { acquireBodyScrollLock } from '@/lib/scroll-lock';
import { RESTRICTED_STUDENT_MESSAGE } from '@/lib/student-validation';
import {
  SULTEX_DAILY_LIMIT,
  SULTEX_MAX_MESSAGE_LENGTH,
  type SulTeXContextBar,
  type SulTeXQuotaState,
  type SulTeXSlotCard,
} from '@/lib/sultex-types';

export type SulTeXUiMessage = {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  language?: 'ar' | 'en';
  cards?: SulTeXSlotCard[];
  timestamp: string;
};

type Props = {
  open: boolean;
  isMobile: boolean;
  viewportHeight: number;
  viewportOffsetTop: number;
  authenticated: boolean;
  restricted?: boolean;
  restrictionMessage?: string | null;
  loadingStatus: boolean;
  sending: boolean;
  input: string;
  onInputChange: (next: string) => void;
  onSend: (text?: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
  messages: SulTeXUiMessage[];
  suggestions: string[];
  quota: SulTeXQuotaState | null;
  context: SulTeXContextBar | null;
};

function SlotResultCard({ card }: { card: SulTeXSlotCard }) {
  const roleLabel = card.staffRole === 'doctor' ? 'دكتور' : 'معيد';
  const kindLabel = card.kind === 'lecture' ? 'محاضرة' : 'سكشن';
  const sectionSuffix = card.sectionNumber !== null ? ` · سكشن ${card.sectionNumber}` : '';

  return (
    <div
      className="sultex-slot-card"
      data-kind={card.kind}
      data-nearest={card.isNearest ? 'true' : 'false'}
    >
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="kind-pill" data-kind={card.kind}>
            {kindLabel}
          </span>
          {card.badge ? (
            <span className="sultex-card-badge" data-live={card.isLiveNow ? 'true' : 'false'}>
              {card.badge}
            </span>
          ) : null}
        </div>
        <span className="tabular-nums text-[11px] font-semibold text-sky-300">
          فترة {card.periodBlockLabel}
        </span>
      </div>

      <p className="mt-1.5 text-sm font-bold text-slate-100">{card.subjectName}</p>
      <p className="mt-0.5 text-xs text-slate-300">
        <span className="text-slate-400">{roleLabel}: </span>
        {card.staffName}
      </p>

      <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-300 tabular-nums">
        <span>
          {card.dayName} · {card.timeRange}
        </span>
        <span aria-hidden="true">•</span>
        <span>{card.room}</span>
        <span aria-hidden="true">•</span>
        <span>
          مجموعة {card.groupName}
          {sectionSuffix}
        </span>
      </div>
    </div>
  );
}

export default function SulTeXChatPanel({
  open,
  isMobile,
  viewportHeight,
  viewportOffsetTop,
  authenticated,
  restricted = false,
  restrictionMessage = null,
  loadingStatus,
  sending,
  input,
  onInputChange,
  onSend,
  onClearHistory,
  onClose,
  messages,
  suggestions,
  quota,
  context,
}: Props) {
  const titleId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open || !isMobile) return;
    return acquireBodyScrollLock();
  }, [open, isMobile]);

  useEffect(() => {
    if (!open) return;
    const timer = setTimeout(() => {
      inputRef.current?.focus();
    }, 60);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const node = listRef.current;
    if (node) {
      node.scrollTop = node.scrollHeight;
    }
  }, [open, messages, sending]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const noLimit = Boolean(quota?.noLimit);
  const isRestrictedLocked = Boolean(restricted);
  const exhausted = noLimit ? false : Boolean(quota?.exhausted);
  const remaining = noLimit ? null : (quota?.remaining ?? SULTEX_DAILY_LIMIT);
  const limit = noLimit ? null : (quota?.limit ?? SULTEX_DAILY_LIMIT);
  const quotaTone = noLimit ? 'ok' : remaining === 0 ? 'empty' : (remaining ?? 0) <= 2 ? 'low' : 'ok';

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (sending || exhausted || isRestrictedLocked) return;
    if (!input.trim()) return;
    onSend();
  }

  function handleInputKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!sending && !exhausted && !isRestrictedLocked && input.trim()) {
        onSend();
      }
    }
  }

  const mobilePanelStyle = isMobile
    ? {
        top: `${Math.max(8, viewportOffsetTop + 8)}px`,
        height: `${Math.max(300, viewportHeight - 16)}px`,
        maxHeight: `${Math.max(300, viewportHeight - 16)}px`,
      }
    : undefined;

  const welcomeText = authenticated
    ? `أهلاً${context?.studentFirstName ? ` يا ${context.studentFirstName}` : ''} — أنا SulTeX، أساعدك في إيه النهاردة؟`
    : 'أهلاً بك — أنا SulTeX، رفيقك الذكي في الجدول والمواعيد.';

  return (
    <>
      {isMobile ? (
        <div
          className="sultex-mobile-backdrop"
          onPointerDown={(e) => {
            if (e.target === e.currentTarget) onClose();
          }}
        />
      ) : null}

      <section
        role="dialog"
        aria-modal={isMobile ? 'true' : 'false'}
        aria-labelledby={titleId}
        className="sultex-chat-panel dialog-enter"
        data-mobile={isMobile ? 'true' : 'false'}
        style={mobilePanelStyle}
      >
        <header className="sultex-chat-header">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="sultex-mini-orb" aria-hidden="true">
                <img
                  src="/brand/sultex-logo.png"
                  alt=""
                  width={32}
                  height={32}
                  decoding="async"
                  draggable={false}
                  className="sultex-orb-img"
                />
              </span>
              <div>
                <h2 id={titleId} className="text-sm font-bold text-slate-100">
                  SulTeX
                </h2>
                <p className="text-[11px] text-slate-400">
                  {authenticated ? 'مساعدك الشخصي للجدول والمواعيد' : 'مساعد جداول الفرقة الأولى'}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {messages.length > 0 ? (
                <button
                  type="button"
                  className="sultex-header-btn"
                  onClick={onClearHistory}
                  title="مسح المحادثة المعروضة فقط دون المساس برصيدك"
                >
                  مسح المحادثة
                </button>
              ) : null}
              <button
                type="button"
                className="toast-close"
                onClick={onClose}
                aria-label="إغلاق SulTeX"
              >
                <IconClose />
              </button>
            </div>
          </div>

          <div className="sultex-context-bar">
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-300">
              <span className="sultex-live-dot" data-active={authenticated ? 'true' : 'false'} aria-hidden="true" />
              {context ? (
                <span className="tabular-nums">
                  {context.cairoDayLabel} · {context.cairoTimeLabel} بتوقيت القاهرة
                </span>
              ) : (
                <span>توقيت القاهرة</span>
              )}
              {authenticated && context?.groupName ? (
                <span className="text-slate-400 tabular-nums">
                  · مجموعة {context.groupName}
                  {context.sectionNumber ? ` / س ${context.sectionNumber}` : ''}
                </span>
              ) : null}
            </div>

            {isRestrictedLocked ? (
              <span className="sultex-quota-pill" data-tone="empty">
                حساب مقيّد
              </span>
            ) : authenticated ? (
              noLimit ? (
                <span className="sultex-quota-pill tabular-nums" data-tone="nolimit">
                  بلا حدود · اليوم {quota?.used ?? 0}
                </span>
              ) : (
                <span className="sultex-quota-pill tabular-nums" data-tone={quotaTone}>
                  المتبقي {remaining}/{limit}
                </span>
              )
            ) : (
              <span className="sultex-quota-pill" data-tone="guest">
                وضع الزائر
              </span>
            )}
          </div>
        </header>

        <div ref={listRef} className="sultex-chat-body">
          {loadingStatus && messages.length === 0 ? (
            <div className="sultex-welcome-box">
              <p className="text-xs text-slate-300">جارٍ التحقق من حالة الجلسة...</p>
            </div>
          ) : null}

          {!loadingStatus && messages.length === 0 ? (
            <div className="sultex-welcome-box">
              <p className="text-sm font-bold text-slate-100">{welcomeText}</p>
              <p className="mt-1 text-xs leading-relaxed text-slate-300">
                {authenticated
                  ? 'اسألني عن جدول النهاردة وبكرة، تعارضاتك، مقارنة السكاشن، أوقات فراغك، توزيع المواد على أيام فراغك، أو مواعيد أي دكتور ومعيد داخل SaGel.'
                  : 'لعرض مواعيدك الخاصة، فحص التعارضات، مقارنة السكاشن، وتخطيط أيام فراغك برصيد 7 رسائل يومياً، سجّل دخولك الأول من بوابة الطلاب.'}
              </p>

              {!authenticated ? (
                <div className="mt-2.5">
                  <Link href="/" className="btn btn-ghost btn-sm text-xs" onClick={onClose}>
                    الانتقال لبوابة تسجيل دخول الطلاب
                  </Link>
                </div>
              ) : null}

              <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="اقتراحات ذكية">
                {suggestions.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className="sultex-chip"
                    onClick={() => onSend(s)}
                    disabled={sending || exhausted || isRestrictedLocked}
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((msg) => (
            <div key={msg.id} className="sultex-msg" data-role={msg.role}>
              <div
                className="sultex-bubble"
                data-role={msg.role}
                dir={msg.language === 'en' ? 'ltr' : 'rtl'}
              >
                <p className="whitespace-pre-line text-[13px] leading-relaxed">{msg.text}</p>
              </div>

              {msg.cards && msg.cards.length > 0 ? (
                <div className="mt-2 flex flex-col gap-2">
                  {msg.cards.map((card) => (
                    <SlotResultCard key={`${msg.id}-${card.id}`} card={card} />
                  ))}
                </div>
              ) : null}
            </div>
          ))}

          {sending ? (
            <div className="sultex-msg" data-role="assistant">
              <div className="sultex-bubble" data-role="assistant">
                <span className="sultex-typing" aria-label="SulTeX يراجع البيانات">
                  <span />
                  <span />
                  <span />
                </span>
              </div>
            </div>
          ) : null}
        </div>

        <footer className="sultex-chat-footer">
          {isRestrictedLocked ? (
            <div className="sultex-quota-banner" role="alert">
              <p className="text-xs font-semibold text-rose-200">
                التقييد مفعّل: {restrictionMessage ?? RESTRICTED_STUDENT_MESSAGE}. لا يمكن الدخول أو الكتابة إلا بعد فك التقييد من الإدارة.
              </p>
            </div>
          ) : authenticated && exhausted ? (
            <div className="sultex-quota-banner" role="status">
              <p className="text-xs font-semibold text-rose-200">
                اكتمل رصيد اليوم ({limit}/{limit} رسائل). يتجدد رصيدك غداً بتوقيت القاهرة، وتظل محادثة اليوم متاحة للقراءة.
              </p>
            </div>
          ) : authenticated ? (
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>{noLimit ? 'وضع بلا حدود مفعّل من الإدارة (No Limit)' : 'يتجدد الرصيد غداً منتصف الليل بتوقيت القاهرة'}</span>
              {input.length > 350 ? (
                <span className="tabular-nums">
                  {input.length}/{SULTEX_MAX_MESSAGE_LENGTH}
                </span>
              ) : null}
            </div>
          ) : null}

          {messages.length > 0 && !exhausted && !isRestrictedLocked ? (
            <div className="mb-2 flex gap-1.5 overflow-x-auto overflow-y-hidden pb-0.5">
              {suggestions.slice(0, 3).map((s) => (
                <button
                  key={s}
                  type="button"
                  className="sultex-chip shrink-0"
                  onClick={() => onSend(s)}
                  disabled={sending || isRestrictedLocked}
                >
                  {s}
                </button>
              ))}
            </div>
          ) : null}

          <form onSubmit={handleSubmit} className="flex items-center gap-2">
            <input
              ref={inputRef}
              type="text"
              className="input glass-input text-sm"
              placeholder={
                isRestrictedLocked
                  ? 'التقييد مفعّل — لا يمكن الكتابة حتى فك التقييد من الإدارة'
                  : exhausted
                    ? 'يتجدد الرصيد غداً بتوقيت القاهرة'
                    : authenticated
                      ? 'اسأل SulTeX عن موعد أو دكتور...'
                      : 'اسأل عن التسجيل أو المساعد...'
              }
              value={input}
              onChange={(e) => onInputChange(e.target.value.slice(0, SULTEX_MAX_MESSAGE_LENGTH))}
              onKeyDown={handleInputKeyDown}
              maxLength={SULTEX_MAX_MESSAGE_LENGTH}
              disabled={sending || exhausted || isRestrictedLocked}
              aria-label="رسالتك إلى SulTeX"
            />
            <button
              type="submit"
              className="btn btn-accent btn-sm shrink-0"
              disabled={sending || exhausted || isRestrictedLocked || !input.trim()}
            >
              إرسال
            </button>
          </form>
        </footer>
      </section>
    </>
  );
}
