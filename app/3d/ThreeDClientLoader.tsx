'use client';

import dynamic from 'next/dynamic';

const ThreeDViewer = dynamic(() => import('./ThreeDViewer'), {
  ssr: false,
  loading: () => (
    <div className="min-h-screen w-full flex items-center justify-center bg-slate-50 dark:bg-neutral-950 text-slate-600 dark:text-neutral-400 text-sm">
      Загрузка 3D-сцены…
    </div>
  ),
});

export default function ThreeDClientLoader() {
  return <ThreeDViewer />;
}
