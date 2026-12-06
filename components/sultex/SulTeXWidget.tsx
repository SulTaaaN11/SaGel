'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { usePathname } from 'next/navigation';
import { RESTRICTED_STUDENT_MESSAGE } from '@/lib/student-validation';
import {
  type SulTeXChatPayload,
  type SulTeXContextBar,
  type SulTeXQuotaState,
  type SulTeXStatusPayload,
} from '@/lib/sultex-types';
import SulTeXChatPanel, { type SulTeXUiMessage } from './SulTeXChatPanel';

const IDLE_HINTS = [
  'SulTeX · جاهز لمراجعة جدولك',
  'اسألني عن أقرب معاد جاي أو جدول بكرة',
  'فاضي في أيام معينة؟ قولي وأوزّعلك المواد',
  'محتاج مواعيد دكتور أو معيد؟ اسأل SulTeX',
] as const;

const DRAG_THRESHOLD_PX = 5;
const ORB_MARGIN_PX = 14;

type Vec2 = { x: number; y: number };
type VelocitySample = { x: number; y: number; t: number };

function getViewportMetrics() {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800, offsetTop: 0 };
  }
  const vv = window.visualViewport;
  return {
    width: vv?.width ?? window.innerWidth,
    height: vv?.height ?? window.innerHeight,
    offsetTop: vv?.offsetTop ?? 0,
  };
}

function getOrbSize(viewportWidth: number): number {
  return viewportWidth < 480 ? 54 : 60;
}

function clampPosition(pos: Vec2, viewportWidth: number, viewportHeight: number, offsetTop: number): Vec2 {
  const size = getOrbSize(viewportWidth);
  const minX = ORB_MARGIN_PX;
  const maxX = Math.max(minX, viewportWidth - size - ORB_MARGIN_PX);
  const minY = offsetTop + ORB_MARGIN_PX;
  const maxY = Math.max(minY, offsetTop + viewportHeight - size - ORB_MARGIN_PX);
  return {
    x: Math.min(maxX, Math.max(minX, pos.x)),
    y: Math.min(maxY, Math.max(minY, pos.y)),
  };
}

function boxesOverlapArea(
  ax: number,
  ay: number,
  aw: number,
  ah: number,
  b: DOMRect,
): number {
  const xOverlap = Math.max(0, Math.min(ax + aw, b.right) - Math.max(ax, b.left));
  const yOverlap = Math.max(0, Math.min(ay + ah, b.bottom) - Math.max(ay, b.top));
  return xOverlap * yOverlap;
}

/**
 * تجنّب استقرار الكرة فوق العناصر الأساسية (الهيدر، أزرار التبويب، زر الإدارة).
 */
function nudgeAwayFromInteractiveControls(pos: Vec2, vw: number, vh: number, offsetTop: number): Vec2 {
  if (typeof document === 'undefined') return pos;
  const size = getOrbSize(vw);
  const selectors = '.app-header, .tabs, .admin-trigger';
  const nodes = document.querySelectorAll<HTMLElement>(selectors);
  let candidate = { ...pos };

  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;
    const overlap = boxesOverlapArea(candidate.x, candidate.y, size, size, rect);
    if (overlap < size * size * 0.25) continue;

    const aboveY = rect.top - size - 10;
    const belowY = rect.bottom + 10;
    if (belowY + size + ORB_MARGIN_PX <= offsetTop + vh) {
      candidate.y = belowY;
    } else if (aboveY >= offsetTop + ORB_MARGIN_PX) {
      candidate.y = aboveY;
    }
    candidate = clampPosition(candidate, vw, vh, offsetTop);
  }
  return candidate;
}

function chatStorageKey(cairoDate: string, studentFirstName?: string): string {
  const suffix = studentFirstName ? studentFirstName.trim() : 'guest';
  return `sagel_sultex_chat_v1_${cairoDate}_${suffix}`;
}

export default function SulTeXWidget() {
  const pathname = usePathname();
  const isAdminRoute = pathname?.startsWith('/admin') ?? false;

  const orbRef = useRef<HTMLButtonElement>(null);
  const posRef = useRef<Vec2>({ x: 18, y: 680 });
  const dragStateRef = useRef<{
    pointerId: number | null;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
    samples: VelocitySample[];
  }>({
    pointerId: null,
    startX: 0,
    startY: 0,
    originX: 18,
    originY: 680,
    moved: false,
    samples: [],
  });
  const rafRef = useRef<number | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const quotaEpochRef = useRef(0);

  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [motionPaused, setMotionPaused] = useState(false);
  const [hintIndex, setHintIndex] = useState(0);
  const [showHint, setShowHint] = useState(false);

  const [viewportMetrics, setViewportMetrics] = useState({ width: 1280, height: 800, offsetTop: 0 });
  const [authenticated, setAuthenticated] = useState(false);
  const [restricted, setRestricted] = useState(false);
  const [restrictionMessage, setRestrictionMessage] = useState<string | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);
  const [sending, setSending] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<SulTeXUiMessage[]>([]);
  const [suggestions, setSuggestions] = useState<string[]>([
    'عليا إيه النهاردة؟',
    'عندي إيه بكرة؟',
    'في تعارض في جدولي؟',
    'أوقات فراغي إيه؟',
    'فاضي السبت، أحضر إيه؟',
  ]);
  const [quota, setQuota] = useState<SulTeXQuotaState | null>(null);
  const [context, setContext] = useState<SulTeXContextBar | null>(null);

  const applyOrbTransform = useCallback((next: Vec2) => {
    posRef.current = next;
    if (orbRef.current) {
      orbRef.current.style.transform = `translate3d(${Math.round(next.x)}px, ${Math.round(next.y)}px, 0)`;
    }
  }, []);

  const stopPhysics = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  }, []);

  // تهيئة الموضع والقياسات ومتابعة لوحة المفاتيح وتدوير الشاشة
  useEffect(() => {
    setMounted(true);
    const metrics = getViewportMetrics();
    setViewportMetrics(metrics);
    const size = getOrbSize(metrics.width);
    const initial = clampPosition(
      { x: 18, y: metrics.height - size - 24 },
      metrics.width,
      metrics.height,
      metrics.offsetTop,
    );
    applyOrbTransform(initial);

    const onViewportChange = () => {
      const nextM = getViewportMetrics();
      setViewportMetrics(nextM);
      applyOrbTransform(clampPosition(posRef.current, nextM.width, nextM.height, nextM.offsetTop));
    };

    window.addEventListener('resize', onViewportChange);
    window.addEventListener('orientationchange', onViewportChange);
    window.visualViewport?.addEventListener('resize', onViewportChange);
    window.visualViewport?.addEventListener('scroll', onViewportChange);
    return () => {
      stopPhysics();
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
      window.removeEventListener('resize', onViewportChange);
      window.removeEventListener('orientationchange', onViewportChange);
      window.visualViewport?.removeEventListener('resize', onViewportChange);
      window.visualViewport?.removeEventListener('scroll', onViewportChange);
    };
  }, [applyOrbTransform, stopPhysics]);

  // تطبيق الموضع فور ظهور الكرة في الـ DOM أو عند العودة من صفحة الإدارة
  useEffect(() => {
    if (!mounted || isAdminRoute) return;
    const m = getViewportMetrics();
    applyOrbTransform(clampPosition(posRef.current, m.width, m.height, m.offsetTop));
  }, [mounted, isAdminRoute, applyOrbTransform]);

  // إيقاف الحركة المستمرة عند إخفاء التبويب أو انخفاض الأداء
  useEffect(() => {
    const checkPerfAndVisibility = () => {
      if (document.visibilityState === 'hidden') {
        setMotionPaused(true);
        return;
      }
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        setMotionPaused(true);
        return;
      }
      setMotionPaused(false);
    };
    checkPerfAndVisibility();
    document.addEventListener('visibilitychange', checkPerfAndVisibility);

    let frames = 0;
    let slowFrames = 0;
    let lastTs = performance.now();
    let checkId = 0;
    const probeFps = (ts: number) => {
      frames += 1;
      const dt = ts - lastTs;
      lastTs = ts;
      if (dt > 45) slowFrames += 1;
      if (frames < 12) {
        checkId = requestAnimationFrame(probeFps);
      } else if (slowFrames >= 6) {
        setMotionPaused(true);
      }
    };
    checkId = requestAnimationFrame(probeFps);

    return () => {
      cancelAnimationFrame(checkId);
      document.removeEventListener('visibilitychange', checkPerfAndVisibility);
    };
  }, []);

  // تلميحات خمول لطيفة وهادئة دون فتح الشات أو إزعاج المستخدم
  useEffect(() => {
    if (isAdminRoute || open || motionPaused) {
      setShowHint(false);
      return;
    }
    const startTimer = setTimeout(() => {
      setShowHint(true);
    }, 3800);
    const rotateTimer = setInterval(() => {
      setHintIndex((i) => (i + 1) % IDLE_HINTS.length);
      setShowHint(true);
    }, 18000);
    const hideTimer = setInterval(() => {
      setShowHint(false);
    }, 9500);
    return () => {
      clearTimeout(startTimer);
      clearInterval(rotateTimer);
      clearInterval(hideTimer);
    };
  }, [isAdminRoute, open, motionPaused]);

  const refreshStatus = useCallback(async () => {
    if (isAdminRoute) return;
    const reqEpoch = quotaEpochRef.current;
    setLoadingStatus(true);
    try {
      const res = await fetch('/api/sultex/status', { cache: 'no-store', credentials: 'same-origin' });
      const data = (await res.json().catch(() => null)) as SulTeXStatusPayload | null;
      if (!res.ok || !data || !data.ok) return;
      if (reqEpoch !== quotaEpochRef.current) return;

      setAuthenticated(data.authenticated);
      setRestricted(Boolean(data.restricted));
      setRestrictionMessage(data.restricted ? (data.restrictionMessage ?? RESTRICTED_STUDENT_MESSAGE) : null);
      setContext(data.context);
      setQuota(data.quota);
      if (Array.isArray(data.suggestions) && data.suggestions.length > 0) {
        setSuggestions(data.suggestions);
      }

      if (data.context?.cairoDate) {
        const key = chatStorageKey(data.context.cairoDate, data.context.studentFirstName);
        try {
          const saved = window.sessionStorage.getItem(key);
          if (saved) {
            const parsed = JSON.parse(saved) as SulTeXUiMessage[];
            if (Array.isArray(parsed)) setMessages(parsed);
          } else {
            setMessages([]);
          }
        } catch {
          // تجاهل أخطاء قراءة العرض
        }
      }
    } catch {
      // تجاهل عابر عند انقطاع الشبكة
    } finally {
      setLoadingStatus(false);
    }
  }, [isAdminRoute]);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus, pathname]);

  useEffect(() => {
    const onFocus = () => {
      void refreshStatus();
    };
    const onRestriction = (ev: Event) => {
      const detail = (ev as CustomEvent<{ restricted?: boolean; message?: string }>).detail;
      if (!detail) return;
      if (detail.restricted) {
        setRestricted(true);
        setAuthenticated(false);
        setQuota(null);
        setRestrictionMessage(detail.message ?? RESTRICTED_STUDENT_MESSAGE);
      } else {
        setRestricted(false);
        setRestrictionMessage(null);
      }
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('sagel:restriction', onRestriction);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('sagel:restriction', onRestriction);
    };
  }, [refreshStatus]);

  // حفظ رسائل اليوم في الجلسة الحالية فقط لبقاء القراءة متاحة دون تخزين الرصيد
  useEffect(() => {
    if (!context?.cairoDate) return;
    const key = chatStorageKey(context.cairoDate, context.studentFirstName);
    try {
      window.sessionStorage.setItem(key, JSON.stringify(messages.slice(-30)));
    } catch {
      // تجاهل آمن
    }
  }, [messages, context]);

  function onOrbPointerDown(e: ReactPointerEvent<HTMLButtonElement>) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    stopPhysics();
    dragStateRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: posRef.current.x,
      originY: posRef.current.y,
      moved: false,
      samples: [{ x: e.clientX, y: e.clientY, t: performance.now() }],
    };
  }

  function onOrbPointerMove(e: ReactPointerEvent<HTMLButtonElement>) {
    const st = dragStateRef.current;
    if (st.pointerId !== e.pointerId) return;

    const dx = e.clientX - st.startX;
    const dy = e.clientY - st.startY;
    if (!st.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD_PX) {
      st.moved = true;
      setIsDragging(true);
      setShowHint(false);
      e.currentTarget.setPointerCapture(e.pointerId);
    }
    if (!st.moved) return;

    const now = performance.now();
    st.samples.push({ x: e.clientX, y: e.clientY, t: now });
    if (st.samples.length > 6) st.samples.shift();

    const m = getViewportMetrics();
    const clamped = clampPosition(
      { x: st.originX + dx, y: st.originY + dy },
      m.width,
      m.height,
      m.offsetTop,
    );
    applyOrbTransform(clamped);
  }

  function animateGlideTo(target: Vec2) {
    stopPhysics();
    const start = { ...posRef.current };
    const startTs = performance.now();
    const duration = 220;

    const step = (ts: number) => {
      const p = Math.min(1, (ts - startTs) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      applyOrbTransform({
        x: start.x + (target.x - start.x) * ease,
        y: start.y + (target.y - start.y) * ease,
      });
      if (p < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };
    rafRef.current = requestAnimationFrame(step);
  }

  function onOrbPointerUp(e: ReactPointerEvent<HTMLButtonElement>) {
    const st = dragStateRef.current;
    if (st.pointerId !== e.pointerId) return;
    dragStateRef.current.pointerId = null;

    if (st.moved && e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDragging(false);

    if (!st.moved) {
      const nextOpen = !open;
      setOpen(nextOpen);
      setShowHint(false);
      if (nextOpen) {
        void refreshStatus();
      }
      return;
    }

    // حساب سرعة الرمي الفيزيائية من آخر العينات
    const now = performance.now();
    const recent = st.samples.filter((s) => now - s.t <= 90);
    let vx = 0;
    let vy = 0;
    if (recent.length >= 2) {
      const first = recent[0];
      const last = recent[recent.length - 1];
      const dt = Math.max(8, last.t - first.t);
      vx = Math.max(-2.1, Math.min(2.1, (last.x - first.x) / dt));
      vy = Math.max(-2.1, Math.min(2.1, (last.y - first.y) / dt));
    }

    const m = getViewportMetrics();
    const size = getOrbSize(m.width);
    const minX = ORB_MARGIN_PX;
    const maxX = Math.max(minX, m.width - size - ORB_MARGIN_PX);
    const minY = m.offsetTop + ORB_MARGIN_PX;
    const maxY = Math.max(minY, m.offsetTop + m.height - size - ORB_MARGIN_PX);

    let lastTime = performance.now();
    const tick = (ts: number) => {
      const dt = Math.min(34, Math.max(4, ts - lastTime));
      lastTime = ts;

      let nx = posRef.current.x + vx * dt;
      let ny = posRef.current.y + vy * dt;

      if (nx <= minX) {
        nx = minX;
        vx = Math.abs(vx) * 0.35;
      } else if (nx >= maxX) {
        nx = maxX;
        vx = -Math.abs(vx) * 0.35;
      }
      if (ny <= minY) {
        ny = minY;
        vy = Math.abs(vy) * 0.35;
      } else if (ny >= maxY) {
        ny = maxY;
        vy = -Math.abs(vy) * 0.35;
      }

      const damping = Math.pow(0.915, dt / 16.67);
      vx *= damping;
      vy *= damping;

      applyOrbTransform({ x: nx, y: ny });

      if (Math.hypot(vx, vy) > 0.04) {
        rafRef.current = requestAnimationFrame(tick);
      } else {
        rafRef.current = null;
        const nudged = nudgeAwayFromInteractiveControls(posRef.current, m.width, m.height, m.offsetTop);
        if (Math.hypot(nudged.x - posRef.current.x, nudged.y - posRef.current.y) > 2) {
          animateGlideTo(nudged);
        }
      }
    };

    rafRef.current = requestAnimationFrame(tick);
  }

  async function sendMessage(overrideText?: string) {
    const raw = (overrideText ?? input).trim();
    if (!raw || sending || restricted) return;

    const userMsg: SulTeXUiMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: raw,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    if (!overrideText) setInput('');
    setSending(true);

    try {
      const lastAssistantText = [...messages].reverse().find((m) => m.role === 'assistant')?.text;
      const res = await fetch('/api/sultex/chat', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: raw,
          ...(lastAssistantText ? { lastReply: lastAssistantText.slice(0, 260) } : {}),
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | SulTeXChatPayload
        | { ok: false; code?: string; message?: string; quota?: SulTeXQuotaState }
        | null;

      if (!res.ok || !json || !json.ok) {
        const errPayload = json as { code?: string; message?: string; quota?: SulTeXQuotaState } | null;
        if (errPayload?.quota) {
          quotaEpochRef.current += 1;
          setQuota(errPayload.quota);
        }
        if (res.status === 403 || errPayload?.code === 'ACCOUNT_RESTRICTED') {
          const msg = errPayload?.message ?? RESTRICTED_STUDENT_MESSAGE;
          setRestricted(true);
          setAuthenticated(false);
          setQuota(null);
          setRestrictionMessage(msg);
          window.dispatchEvent(new CustomEvent('sagel:restriction', { detail: { restricted: true, message: msg } }));
        }
        setMessages((prev) => [
          ...prev,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            text: errPayload?.message ?? 'تعذّر الحصول على الرد حالياً. حاول مجدداً.',
            timestamp: new Date().toISOString(),
          },
        ]);
        return;
      }

      quotaEpochRef.current += 1;
      setAuthenticated(json.authenticated);
      setContext(json.context);
      setQuota(json.quota);
      if (json.suggestions?.length) setSuggestions(json.suggestions);

      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: json.reply,
          language: json.language,
          cards: json.cards,
          timestamp: new Date().toISOString(),
        },
      ]);
    } catch {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          text: 'تعذّر الاتصال بالخادم. تأكد من اتصالك بالإنترنت وأعد المحاولة.',
          timestamp: new Date().toISOString(),
        },
      ]);
    } finally {
      setSending(false);
    }
  }

  function handleClearHistory() {
    setMessages([]);
    if (context?.cairoDate) {
      const key = chatStorageKey(context.cairoDate, context.studentFirstName);
      try {
        window.sessionStorage.removeItem(key);
      } catch {
        // تجاهل آمن
      }
    }
  }

  if (!mounted || isAdminRoute) return null;

  const isMobile = viewportMetrics.width < 640;
  const orbOnLeftHalf = posRef.current.x < viewportMetrics.width / 2;
  const rawHintX = orbOnLeftHalf ? posRef.current.x + 68 : posRef.current.x - 232;
  const clampedHintX = Math.round(Math.min(Math.max(12, rawHintX), Math.max(12, viewportMetrics.width - 242)));

  return (
    <div className="sultex-layer no-print" aria-live="polite">
      {showHint && !open ? (
        <button
          type="button"
          className="sultex-idle-hint"
          data-side={orbOnLeftHalf ? 'right' : 'left'}
          style={{
            transform: `translate3d(${clampedHintX}px, ${Math.round(posRef.current.y + 10)}px, 0)`,
          }}
          onClick={() => {
            setShowHint(false);
            setOpen(true);
            void refreshStatus();
          }}
        >
          {IDLE_HINTS[hintIndex]}
        </button>
      ) : null}

      <button
        ref={orbRef}
        type="button"
        className="sultex-orb"
        data-open={open ? 'true' : 'false'}
        data-dragging={isDragging ? 'true' : 'false'}
        data-paused={motionPaused || open ? 'true' : 'false'}
        onPointerDown={onOrbPointerDown}
        onPointerMove={onOrbPointerMove}
        onPointerUp={onOrbPointerUp}
        onPointerCancel={onOrbPointerUp}
        aria-label={open ? 'إغلاق المساعد الذكي SulTeX' : 'فتح المساعد الذكي SulTeX'}
        aria-expanded={open}
        title="SulTeX"
      >
        <span className="sultex-orb-ring" aria-hidden="true" />
        <span className="sultex-orb-media" aria-hidden="true">
          <img
            src="/brand/sultex-logo.png"
            alt=""
            width={60}
            height={60}
            decoding="async"
            draggable={false}
            className="sultex-orb-img"
          />
        </span>
      </button>

      <SulTeXChatPanel
        open={open}
        isMobile={isMobile}
        viewportHeight={viewportMetrics.height}
        viewportOffsetTop={viewportMetrics.offsetTop}
        authenticated={authenticated}
        restricted={restricted}
        restrictionMessage={restrictionMessage}
        loadingStatus={loadingStatus}
        sending={sending}
        input={input}
        onInputChange={setInput}
        onSend={(txt) => void sendMessage(txt)}
        onClearHistory={handleClearHistory}
        onClose={() => setOpen(false)}
        messages={messages}
        suggestions={suggestions}
        quota={quota}
        context={context}
      />
    </div>
  );
}
