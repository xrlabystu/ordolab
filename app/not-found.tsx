import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 p-6 text-center">
      <h1 className="text-2xl font-bold tracking-tight mb-2">
        Страница не найдена
      </h1>
      <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
        Вернитесь в конструктор архитектурных профилей OrdoLab.
      </p>
      <Link
        href="/"
        className="px-4 py-2 text-xs font-semibold bg-slate-900 dark:bg-amber-500 text-white dark:text-slate-950 rounded-md hover:bg-slate-800 dark:hover:bg-amber-400 transition-colors"
      >
        На главную
      </Link>
    </main>
  );
}
