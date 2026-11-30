import type { Metadata } from 'next';
import CadSessionProvider from '@/components/CadSessionProvider';
import './globals.css';

export const metadata: Metadata = {
  title: 'OrdoLab — Конструктор архитектурных профилей',
  description:
    'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF и JSON.',
  openGraph: {
    title: 'OrdoLab — Конструктор архитектурных профилей',
    description:
      'Визуальный CAD-конструктор архитектурных профилей, обломов и классических ордеров с живым SVG-превью и экспортом в DXF и JSON.',
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'OrdoLab — Конструктор архитектурных профилей',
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
    <html lang="ru" className="dark" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('ordolab-ui-theme');if(t==='light'){document.documentElement.classList.remove('dark');}else{document.documentElement.classList.add('dark');}}catch(e){}})();`,
          }}
        />
      </head>
      <body
        className="font-sans antialiased bg-slate-50 dark:bg-neutral-950 text-slate-900 dark:text-neutral-100 selection:bg-amber-200 dark:selection:bg-neutral-700 selection:text-slate-900 dark:selection:text-neutral-50"
        suppressHydrationWarning
      >
        <CadSessionProvider>{children}</CadSessionProvider>
      </body>
    </html>
  );
}
