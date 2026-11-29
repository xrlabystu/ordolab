import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="min-h-screen flex flex-col items-center justify-center bg-slate-50 text-slate-900 p-6 text-center">
      <h1 className="text-2xl font-bold tracking-tight mb-2">
        Страница не найдена
      </h1>
      <p className="text-sm text-slate-600 mb-6">
        Вернитесь в конструктор архитектурных профилей ArchOrder CAD.
      </p>
      <Link
        href="/"
        className="px-4 py-2 text-xs font-semibold bg-slate-900 text-white rounded-md hover:bg-slate-800 transition-colors"
      >
        На главную
      </Link>
    </main>
  );
}
