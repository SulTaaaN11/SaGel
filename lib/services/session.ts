import { ServiceError } from './errors';
import type { DB } from './types';

let pending: Promise<string> | null = null;

/**
 * يتحقق من وجود جلسة طالب مصادق عليها صادرة من الخادم ويرجع auth.uid()،
 * دون السماح بالإنشاء المجهول (Anonymous Sign-in) لتجاوز بوابة كلمة السر.
 */
export function ensureSession(db: DB): Promise<string> {
  if (!pending) {
    pending = (async () => {
      const {
        data: { session },
      } = await db.auth.getSession();
      if (session?.user?.id) return session.user.id;
      throw new ServiceError('NOT_SIGNED_IN', 'يرجى تسجيل الدخول بكودك الجامعي وكلمة السر أولاً.');
    })().finally(() => {
      pending = null;
    });
  }
  return pending;
}
