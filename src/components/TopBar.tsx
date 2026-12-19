import type { ReactNode } from 'react';
import { KeyRound, Lock, Plus } from 'lucide-react';

export type ActiveTab = 'spreadsheet' | 'leaderboard' | 'profile';

interface TopBarProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  onOpenQuickAdd: () => void;
  onOpenBackupKeys: () => void;
  hasEnvApiKey: boolean;
  enabledBackupKeyCount: number;
  rankedCount: number;
  authRequired?: boolean;
  onLogout?: () => void;
  bottomSlot?: ReactNode;
}

const TABS: { id: ActiveTab; label: string }[] = [
  { id: 'spreadsheet', label: 'Jobs.xlsx' },
  { id: 'leaderboard', label: 'Priority Leaderboard' },
  { id: 'profile', label: 'My Profile & Rubric' },
];

export function TopBar({
  activeTab,
  onSelectTab,
  onOpenQuickAdd,
  onOpenBackupKeys,
  hasEnvApiKey,
  enabledBackupKeyCount,
  rankedCount,
  authRequired = false,
  onLogout,
  bottomSlot,
}: TopBarProps) {
  const poolLabel = hasEnvApiKey
    ? enabledBackupKeyCount > 0
      ? `Server .env + ${enabledBackupKeyCount} Backup${enabledBackupKeyCount === 1 ? '' : 's'}`
      : 'Server .env'
    : enabledBackupKeyCount > 0
      ? `${enabledBackupKeyCount} Backup${enabledBackupKeyCount === 1 ? '' : 's'}`
      : '0 Keys';

  return (
    <header className="sticky top-0 z-30 bg-[#090D14]/95 backdrop-blur-sm border-b border-slate-800/80">
      <div className="max-w-[1600px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single text element wordmark */}
        <button
          type="button"
          onClick={() => onSelectTab('spreadsheet')}
          className="text-base sm:text-lg font-semibold tracking-tight text-slate-100 hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Upwork Fit Engine
        </button>

        {/* Zone 2: Clean single-line navigation tabs */}
        <nav
          aria-label="Primary workspace views"
          role="tablist"
          className="hidden md:flex items-center gap-7 h-full"
        >
          {TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => onSelectTab(tab.id)}
                className={`relative h-full inline-flex items-center gap-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isActive
                    ? 'text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <span>{tab.label}</span>
                {tab.id === 'leaderboard' && rankedCount > 0 && (
                  <span className="font-mono text-xs tabular-nums text-emerald-400">
                    {rankedCount}
                  </span>
                )}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute bottom-0 left-0 right-0 h-[2px] bg-emerald-400"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Backup API Keys manager + primary Quick Add action */}
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onOpenBackupKeys}
            className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#0F1520] hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <KeyRound className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
            <span>Backup API Keys</span>
            <span
              className={`hidden sm:inline-flex items-center px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                enabledBackupKeyCount > 0
                  ? 'text-emerald-300 bg-emerald-950/70 border-emerald-800/70'
                  : 'text-slate-400 bg-slate-900 border-slate-800'
              }`}
            >
              {poolLabel}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenQuickAdd}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>Quick Add Job</span>
          </button>

          {authRequired && onLogout && (
            <button
              type="button"
              onClick={onLogout}
              aria-label="Lock workspace and log out"
              title="Lock workspace and log out"
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-400 hover:text-rose-200 bg-[#0F1520] hover:bg-rose-950/50 border border-slate-700/80 hover:border-rose-800/70 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Lock</span>
            </button>
          )}
        </div>
      </div>

      {/* Compact mobile view switcher */}
      <nav
        aria-label="Mobile workspace views"
        role="tablist"
        className="flex md:hidden items-center border-t border-slate-800/70 px-2 overflow-x-auto"
      >
        {TABS.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onSelectTab(tab.id)}
              className={`relative px-3 py-2.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                isActive ? 'text-emerald-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {tab.label}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 left-3 right-3 h-[2px] bg-emerald-400"
                />
              )}
            </button>
          );
        })}
      </nav>

      {bottomSlot}
    </header>
  );
}
