/** الألوان الأكاديمية المعتمدة (مطابقة لمتغيرات CSS في app/globals.css). */
export const palette = {
  bg: '#0B1120', // كحلي غامق/فحمي مريح للعين
  bgElevated: '#0F172A',
  surface: '#111A2E', // أسطح الحاويات الأساسية
  surfaceElevated: '#17223B', // الكروت والأسطح الثانوية
  primary: '#2563EB', // الأزرق الأساسي الفعّال
  accent: '#60A5FA', // التحديد والتركيز والروابط
  text: '#E2E8F0', // النص الأساسي
  muted: '#94A3B8', // النص الثانوي
  line: '#24324D', // الحدود المتوازنة
  lecture: '#3B82F6', // تمييز المحاضرات
  section: '#2DD4BF', // تمييز السكاشن
} as const;

export const motion = {
  fast: '140ms',
  base: '180ms',
  ease: 'cubic-bezier(0.2, 0.8, 0.2, 1)',
} as const;
