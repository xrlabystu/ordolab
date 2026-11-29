import TermsGlossary from '@/components/TermsGlossary';

export const metadata = {
  title: 'Словарь архитектурных терминов — ArchOrder CAD',
  description:
    'Словарь классических архитектурных обломов и элементов ордеров с чертежами на русском, английском, французском и итальянском языках.',
};

export default function TermsPage() {
  return <TermsGlossary />;
}
