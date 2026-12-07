import { Icon } from '@iconify/react';

interface StatCardProps {
  label: string;
  value: string | number;
  icon: string;
  tone?: 'slate' | 'emerald' | 'sky' | 'rose';
}

const TONES = {
  slate: 'bg-slate-100 text-slate-700',
  emerald: 'bg-emerald-50 text-emerald-700',
  sky: 'bg-sky-50 text-sky-700',
  rose: 'bg-rose-50 text-rose-700',
};

export function StatCard({ label, value, icon, tone = 'slate' }: StatCardProps) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-xs font-medium text-slate-500">{label}</p>
          <p className="mt-1 text-2xl font-semibold text-slate-900 tabular-nums">{value}</p>
        </div>
        <div className={`flex h-10 w-10 items-center justify-center rounded-lg ${TONES[tone]}`}>
          <Icon icon={icon} className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}
