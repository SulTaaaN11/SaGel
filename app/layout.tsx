import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import AdminGate from '@/components/AdminGate';
import AppLaunchSplash from '@/components/AppLaunchSplash';
import PwaManager from '@/components/PwaManager';
import ToastProvider from '@/components/ToastProvider';
import SulTeXWidget from '@/components/sultex/SulTeXWidget';
import { ibmPlexArabic } from '@/lib/fonts';
import './globals.css';

export const metadata: Metadata = {
  applicationName: 'SaGel',
  title: 'SaGel - جداول الفرقة الأولى | نظم المعلومات الإدارية',
  description: 'تنظيم وحجز مواعيد المحاضرات والسكاشن لطلاب الفرقة الأولى بدقة وبدون تعارض.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { url: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
    ],
    apple: [{ url: '/icons/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    shortcut: '/icons/icon-192.png',
  },
  appleWebApp: {
    capable: true,
    title: 'SaGel',
    statusBarStyle: 'black-translucent',
  },
  formatDetection: {
    telephone: false,
  },
};

export const viewport: Viewport = {
  themeColor: '#0B1120',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="ar" dir="rtl" className={ibmPlexArabic.variable}>
      <body>
        <ToastProvider>
          <PwaManager />
          <AppLaunchSplash />
          {children}
          <AdminGate />
          <SulTeXWidget />
        </ToastProvider>
      </body>
    </html>
  );
}
