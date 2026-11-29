import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'ArchOrder CAD — Конструктор архитектурных профилей',
  description:
    'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF и JSON.',
  openGraph: {
    title: 'ArchOrder CAD — Конструктор архитектурных профилей',
    description:
      'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF и JSON.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ArchOrder CAD — Конструктор архитектурных профилей',
    description:
      'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF и JSON.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru">
      <body
        className="font-sans antialiased bg-slate-50 text-slate-900 selection:bg-amber-200 selection:text-slate-900"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
