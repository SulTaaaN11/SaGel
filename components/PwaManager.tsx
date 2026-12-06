'use client';

import { useEffect } from 'react';

/** تسجيل Service Worker لتخزين الأصول الثابتة فقط مع إبقاء مسارات البيانات والمصادقة NetworkOnly. */
export default function PwaManager() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let active = true;
    const register = async () => {
      try {
        const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        if (active) {
          void registration.update().catch(() => undefined);
        }
      } catch {
        // تجاهل آمن في البيئات التي لا تدعم Service Worker (أو HTTP غير localhost)
      }
    };

    void register();
    return () => {
      active = false;
    };
  }, []);

  return null;
}
