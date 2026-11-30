import { Suspense } from 'react';
import TermsGlossary from '@/components/TermsGlossary';

export const metadata = {
  title: 'Словарь архитектурных терминов — OrdoLab',
  description:
    'Словарь классических архитектурных обломов и элементов ордеров с чертежами на русском, английском, французском и итальянском языках.',
};

export default function TermsPage() {
  return (
    <Suspense fallback={null}>
      <TermsGlossary />
    </Suspense>
  );
}
