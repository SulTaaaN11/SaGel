let lockCount = 0;
let savedHtmlOverflow = '';
let savedBodyOverflow = '';

/**
 * قفل تمرير الصفحة بالعدّاد المرجعي لمنع تسرب `overflow: hidden` عند فتح أكثر من نافذة معاً،
 * ولمنع تمرير الخلفية أثناء فتح أي نافذة حوارية.
 */
export function acquireBodyScrollLock(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  const root = document.documentElement;
  const body = document.body;

  if (lockCount === 0) {
    savedHtmlOverflow = root.style.overflow;
    savedBodyOverflow = body.style.overflow;
    root.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
  }
  lockCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    lockCount = Math.max(0, lockCount - 1);
    if (lockCount === 0) {
      root.style.overflow = savedHtmlOverflow;
      body.style.overflow = savedBodyOverflow;
    }
  };
}
