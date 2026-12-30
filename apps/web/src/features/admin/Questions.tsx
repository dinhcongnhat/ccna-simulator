import { PageLoad } from '../../components/PageLoad';
import { AdminBank, type Bank } from '../academy/AdminBank';
import type { Change } from './types';
import { Problem, useLoad, useT } from './ui';

export function Questions() {
  const { t } = useT();
  const bank = useLoad<Bank>('/admin/bank');
  const content = useLoad<{ changes: Change[]; exams: { id: string; name: unknown; minutes: number; count: number }[] }>('/admin/content');
  const reload = async () => {
    bank.reload();
    content.reload();
  };
  if (bank.data && Array.isArray(bank.data.questions)) return <AdminBank bank={bank.data} exams={content.data?.exams ?? []} reload={reload} />;
  return bank.error ? <Problem error={bank.error} reload={bank.reload} /> : <PageLoad />;
}
