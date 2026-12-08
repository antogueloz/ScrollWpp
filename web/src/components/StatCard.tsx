import { Icon } from '@iconify/react';

interface StatCardProps {
  label: string;
  value: string | number;
  icon: string;
  tone?: 'slate' | 'emerald' | 'sky' | 'rose';
}

const TONES = {
  slate: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  emerald: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400',
  sky: 'bg-sky-50 text-sky-700 dark:bg-sky-900/30 dark:text-sky-400',
  rose: 'bg-rose-50 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400',
};

export function StatCard({ label, value, icon, tone = 'slate' }: StatCardProps) {
  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-4 shadow-xs dark:shadow-slate-900/50">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500 dark:text-slate-400">{label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">{value}</p>
        </div>
        <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${TONES[tone]}`}>
          <Icon icon={icon} className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
