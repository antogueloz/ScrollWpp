import { Icon } from './AppIcon';

interface StatCardProps {
  label: string;
  value: string | number;
  icon: string;
  tone?: 'slate' | 'blue' | 'indigo' | 'sky' | 'emerald' | 'rose';
}

const TONES = {
  slate: 'bg-slate-100 text-slate-600 ring-slate-400/20 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-600/30',
  blue: 'bg-blue-50 text-blue-600 ring-blue-500/15 dark:bg-blue-900/30 dark:text-blue-400 dark:ring-blue-500/20',
  indigo: 'bg-indigo-50 text-indigo-600 ring-indigo-500/15 dark:bg-indigo-900/30 dark:text-indigo-400 dark:ring-indigo-500/20',
  sky: 'bg-sky-50 text-sky-600 ring-sky-500/15 dark:bg-sky-900/30 dark:text-sky-400 dark:ring-sky-500/20',
  emerald: 'bg-emerald-50 text-emerald-600 ring-emerald-500/15 dark:bg-emerald-900/30 dark:text-emerald-400 dark:ring-emerald-500/20',
  rose: 'bg-rose-50 text-rose-600 ring-rose-500/15 dark:bg-rose-900/30 dark:text-rose-400 dark:ring-rose-500/20',
};

export function StatCard({ label, value, icon, tone = 'slate' }: StatCardProps) {
  return (
    <div className="stat-card-surface rounded-2xl border border-slate-200/80 bg-white p-4 shadow-xs transition hover:border-blue-200 hover:shadow-sm dark:border-slate-700 dark:bg-slate-800 dark:hover:border-slate-600 dark:shadow-slate-900/40">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-medium tracking-wide text-slate-500 dark:text-slate-400">{label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 dark:text-white tabular-nums">{value}</p>
        </div>
        <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${TONES[tone]}`}>
          <Icon icon={icon} className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
