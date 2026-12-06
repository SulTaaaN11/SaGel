'use client';

import { useCallback, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';

const INTRO_REVEAL_POINTER_MS = 2150;
const INTRO_TOTAL_MS = 2750;
const REDUCED_MOTION_TOTAL_MS = 260;

const LETTERS = [
  { char: 'S', slotClass: 'sagel-letter-1' },
  { char: 'a', slotClass: 'sagel-letter-2' },
  { char: 'G', slotClass: 'sagel-letter-3' },
  { char: 'e', slotClass: 'sagel-letter-4' },
  { char: 'l', slotClass: 'sagel-letter-5' },
] as const;

/**
 * شاشة فتح سريعة (2.75 ثانية إجمالاً) غير حاجبة لتحميل البيانات أو التحديثات اللحظية أو الجلسة في الخلفية.
 */
export default function AppLaunchSplash() {
  const pathname = usePathname();
  const isAdminRoute = pathname?.startsWith('/admin') ?? false;

  const [visible, setVisible] = useState(() => !isAdminRoute);
  const [closing, setClosing] = useState(false);

  const dismiss = useCallback(() => {
    setClosing(true);
    setVisible(false);
  }, []);

  useEffect(() => {
    if (isAdminRoute) {
      setVisible(false);
      return;
    }
    if (!visible) return;

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReduced) {
      const reducedTimer = setTimeout(dismiss, REDUCED_MOTION_TOTAL_MS);
      return () => clearTimeout(reducedTimer);
    }

    const releasePointerTimer = setTimeout(() => {
      setClosing(true);
    }, INTRO_REVEAL_POINTER_MS);

    const finishTimer = setTimeout(dismiss, INTRO_TOTAL_MS);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ') {
        dismiss();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      clearTimeout(releasePointerTimer);
      clearTimeout(finishTimer);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isAdminRoute, visible, dismiss]);

  if (!visible) return null;

  return (
    <div
      className="sagel-splash-overlay no-print"
      data-closing={closing ? 'true' : 'false'}
      onClick={dismiss}
      role="presentation"
      aria-hidden="true"
    >
      <div className="sagel-splash-aura" />
      <div className="sagel-splash-ring" />

      <div className="sagel-splash-stage">
        <div className="sagel-letters-spin" dir="ltr">
          {LETTERS.map((item) => (
            <span key={item.char} className={`sagel-letter ${item.slotClass}`}>
              {item.char}
            </span>
          ))}
        </div>

        <div className="sagel-logo-wrap">
          <img
            src="/brand/sagel-logo.png"
            alt="SaGel"
            width={230}
            height={230}
            decoding="sync"
            fetchPriority="high"
            className="sagel-splash-logo"
          />
        </div>
      </div>

      <button
        type="button"
        className="sagel-splash-skip"
        onClick={(e) => {
          e.stopPropagation();
          dismiss();
        }}
        tabIndex={-1}
      >
        تخطي
      </button>
    </div>
  );
}
