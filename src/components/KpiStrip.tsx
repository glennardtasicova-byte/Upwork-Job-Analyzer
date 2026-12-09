import type { KpiStats } from '../types/jobs';

interface KpiStripProps {
  stats: KpiStats;
}

export function KpiStrip({ stats }: KpiStripProps) {
  const items = [
    {
      label: 'Total Jobs',
      value: stats.total,
      valueClass: 'text-slate-100',
      subtext: stats.pending > 0 ? `${stats.pending} pending` : 'All queued evaluated',
    },
    {
      label: 'Analyzed',
      value: stats.analyzed,
      valueClass: 'text-slate-100',
      subtext:
        stats.total > 0
          ? `${Math.round((stats.analyzed / stats.total) * 100)}% audited`
          : '0% audited',
    },
    {
      label: 'P1 Must-Apply',
      value: stats.p1MustApply,
      valueClass: 'text-emerald-400',
      subtext: 'Highest Connects ROI',
    },
    {
      label: 'Skip (Connects Saved)',
      value: stats.skipSaved,
      valueClass: 'text-rose-400',
      subtext: 'Low-leverage filtered out',
    },
    {
      label: 'Applied',
      value: stats.applied,
      valueClass: 'text-cyan-400',
      subtext: 'Proposals submitted',
    },
  ];

  return (
    <section
      aria-label="Job pipeline metrics"
      className="bg-[#0D131D] border-b border-slate-800/80"
    >
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-800/80">
          {items.map((item, idx) => (
            <div
              key={item.label}
              className={`py-3.5 px-3 sm:px-5 first:sm:pl-0 last:sm:pr-0 ${
                idx === items.length - 1 ? 'col-span-2 sm:col-span-1' : ''
              }`}
            >
              <div className="text-xs font-medium text-slate-400">{item.label}</div>
              <div className="mt-1 flex items-baseline gap-2.5">
                <span
                  data-testid={`kpi-${item.label.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`}
                  className={`font-mono text-2xl font-semibold tabular-nums ${item.valueClass}`}
                >
                  {item.value}
                </span>
                <span className="text-xs text-slate-500 truncate">{item.subtext}</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
