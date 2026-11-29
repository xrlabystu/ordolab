import type { Metadata } from 'next';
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
        className="font-sans antialiased bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 selection:bg-amber-200 dark:selection:bg-amber-500/30 selection:text-slate-900 dark:selection:text-amber-100"
        suppressHydrationWarning
      >
        {children}
      </body>
    </html>
  );
}
