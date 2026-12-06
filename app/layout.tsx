import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import AdminGate from '@/components/AdminGate';
import ToastProvider from '@/components/ToastProvider';
import SulTeXWidget from '@/components/sultex/SulTeXWidget';
import { ibmPlexArabic } from '@/lib/fonts';
import './globals.css';

export const metadata: Metadata = {
  title: 'جداول الفرقة الأولى - نظم المعلومات الإدارية',
  description: 'تنظيم وحجز مواعيد المحاضرات والسكاشن لطلاب الفرقة الأولى بدقة وبدون تعارض.',
};

export const viewport: Viewport = {
  themeColor: '#0B1120',
  width: 'device-width',
  initialScale: 1,
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={ibmPlexArabic.variable}>
      <body>
        <ToastProvider>
          {children}
          <AdminGate />
          <SulTeXWidget />
        </ToastProvider>
      </body>
    </html>
  );
}
