import type { Metadata } from 'next';
import { Manrope, JetBrains_Mono } from 'next/font/google';
import './globals.css';

const manrope = Manrope({
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-sans',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin', 'cyrillic'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
});

export const metadata: Metadata = {
  title: 'ArchOrder CAD — Конструктор архитектурных профилей',
  description:
    'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF, DWG и JSON.',
  openGraph: {
    title: 'ArchOrder CAD — Конструктор архитектурных профилей',
    description:
      'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF, DWG и JSON.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'ArchOrder CAD — Конструктор архитектурных профилей',
    description:
      'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF, DWG и JSON.',
  },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru" className={`${manrope.variable} ${jetbrainsMono.variable}`}>
      <body
        className="font-sans antialiased bg-slate-50 text-slate-900 selection:bg-amber-200 selection:text-slate-900"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
