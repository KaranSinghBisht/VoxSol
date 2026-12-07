import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { LegalPage } from '@/features/legal/legal-page';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('Legal');
  return { title: `${t('termsTitle')} | VoxSol` };
}

export default function TermsPage() {
  return <LegalPage name="terms" />;
}
