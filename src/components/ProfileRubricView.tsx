import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TextareaHTMLAttributes } from 'react';
import {
  AlertCircle,
  Check,
  Cloud,
  ExternalLink,
  Loader2,
  Plus,
  RotateCcw,
  Save,
  Trash2,
  Undo2,
} from 'lucide-react';
import type { CandidateProfile, PortfolioSystem, ServerModelConfig } from '../types/jobs';
import {
  DEFAULT_PROFILE,
  UPWORK_STAGE_PRESETS,
  type UpworkStagePreset,
} from '../data/defaultProfile';
import { sanitizeExternalUrl } from '../utils/jobLogic';

export interface SaveProfileResult {
  syncedToServer: boolean;
  updatedAt?: string;
  error?: string;
}

interface ProfileRubricViewProps {
  profile: CandidateProfile;
  modelConfig: ServerModelConfig;
  profileLastSyncedAt: string | null;
  onSaveProfile: (updated: CandidateProfile) => Promise<SaveProfileResult>;
}

interface AutoTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  value: string;
  minRows: number;
}

/**
 * Auto-expanding textarea that grows cleanly to fit full multi-line production details
 * without clipping text, while preserving a generous minimum row floor.
 */
function AutoTextarea({ value, minRows, className = '', ...rest }: AutoTextareaProps) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  const resizeToFit = () => {
    const el = ref.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  useLayoutEffect(() => {
    resizeToFit();
  }, [value, minRows]);

  useEffect(() => {
    window.addEventListener('resize', resizeToFit);
    return () => window.removeEventListener('resize', resizeToFit);
  }, []);

  return (
    <textarea
      ref={ref}
      rows={minRows}
      value={value}
      className={`${className} overflow-hidden resize-y leading-relaxed`}
      {...rest}
    />
  );
}

export function ProfileRubricView({
  profile,
  modelConfig,
  profileLastSyncedAt,
  onSaveProfile,
}: ProfileRubricViewProps) {
  const [draft, setDraft] = useState<CandidateProfile>(profile);
  const [isSaving, setIsSaving] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{
    kind: 'server' | 'local';
    message: string;
  } | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(profile),
    [draft, profile]
  );

  function showSaveFeedback(kind: 'server' | 'local', message: string) {
    setSaveFeedback({ kind, message });
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setSaveFeedback(null);
      feedbackTimerRef.current = null;
    }, 4000);
  }

  async function commitProfile(nextProfile: CandidateProfile) {
    if (isSaving) return;
    setIsSaving(true);
    try {
      const result = await onSaveProfile(nextProfile);
      if (result.syncedToServer) {
        showSaveFeedback('server', 'Synced to Server');
      } else {
        showSaveFeedback(
          'local',
          result.error ? `Saved locally (${result.error})` : 'Saved locally'
        );
      }
    } finally {
      setIsSaving(false);
    }
  }

  function handleSave() {
    void commitProfile(draft);
  }

  function handleDiscard() {
    setDraft(profile);
  }

  function handleReset() {
    setDraft(DEFAULT_PROFILE);
    void commitProfile(DEFAULT_PROFILE);
  }

  function applyStagePreset(preset: UpworkStagePreset) {
    setDraft((prev) => ({
      ...prev,
      upworkStatus: preset.upworkStatus,
      targetRate: preset.targetRate,
    }));
  }

  function updateSystem(id: string, field: keyof PortfolioSystem, value: string) {
    setDraft((prev) => ({
      ...prev,
      liveSystems: prev.liveSystems.map((sys) =>
        sys.id === id ? { ...sys, [field]: value } : sys
      ),
    }));
  }

  function addSystem() {
    const nextNum = draft.liveSystems.length + 1;
    const newSys: PortfolioSystem = {
      id: `sys-custom-${Date.now()}`,
      code: `SYS-0${nextNum}`,
      name: 'New Live Automation System',
      summary: '',
      stack: '',
      proofImpact: '',
    };
    setDraft((prev) => ({
      ...prev,
      liveSystems: [...prev.liveSystems, newSys],
    }));
  }

  function removeSystem(id: string) {
    setDraft((prev) => ({
      ...prev,
      liveSystems: prev.liveSystems.filter((sys) => sys.id !== id),
    }));
  }

  const safePortfolioHref = sanitizeExternalUrl(draft.portfolioUrl);

  const syncedTimeLabel = useMemo(() => {
    if (!profileLastSyncedAt) return null;
    const d = new Date(profileLastSyncedAt);
    if (Number.isNaN(d.getTime())) return null;
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }, [profileLastSyncedAt]);

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-6 pb-24 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">
            My Profile &amp; Portfolio Knowledge Base
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Grounded in{' '}
            <span className="font-mono text-emerald-300">{modelConfig.analysisModel}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono text-slate-300">{modelConfig.thinkingLabel}</span>
            <span aria-hidden="true"> — </span>
            every job audit and priority ranking uses this profile and live proof inventory.
          </p>
          {syncedTimeLabel && !saveFeedback && (
            <p className="text-xs text-slate-500 mt-1.5 inline-flex items-center gap-1.5">
              <Cloud className="w-3.5 h-3.5 text-emerald-400/80" aria-hidden="true" />
              <span>Server profile synced at {syncedTimeLabel}</span>
            </p>
          )}
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {saveFeedback && (
            <span
              role="status"
              className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${
                saveFeedback.kind === 'server' ? 'text-emerald-300' : 'text-amber-300'
              }`}
            >
              {saveFeedback.kind === 'server' ? (
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>{saveFeedback.message}</span>
            </span>
          )}
          <button
            type="button"
            onClick={handleReset}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
          >
            {isSaving ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                <span>Syncing...</span>
              </>
            ) : saveFeedback?.kind === 'server' ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Synced to Server</span>
              </>
            ) : (
              <>
                <Save className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Save Profile</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Section 1: Core Identity & Commercial Positioning */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-200">
          01. Candidate Identity &amp; Upwork Positioning
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[#0F1520] border border-slate-800/90 rounded-lg p-5">
          <div>
            <label htmlFor="profile-name" className="block text-xs font-medium text-slate-400 mb-1.5">
              Full Name
            </label>
            <input
              id="profile-name"
              type="text"
              value={draft.name}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label htmlFor="profile-rate" className="block text-xs font-medium text-slate-400 mb-1.5">
              Target Rate &amp; Pricing Flexibility
            </label>
            <input
              id="profile-rate"
              type="text"
              value={draft.targetRate}
              onChange={(e) => setDraft({ ...draft, targetRate: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="profile-headline" className="block text-xs font-medium text-slate-400 mb-1.5">
              Role &amp; Upwork Headline
            </label>
            <input
              id="profile-headline"
              type="text"
              value={draft.headline}
              onChange={(e) => setDraft({ ...draft, headline: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="md:col-span-2 space-y-2.5">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2">
              <label htmlFor="profile-status" className="block text-xs font-medium text-slate-400">
                Current Upwork Status &amp; Win-Probability Context
              </label>

              {/* 1-Click Upwork Career Stage Presets */}
              <div
                role="group"
                aria-label="Upwork career stage presets"
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#090D14] border border-slate-800/90 rounded-md"
              >
                {UPWORK_STAGE_PRESETS.map((preset) => {
                  const isActive =
                    draft.upworkStatus.trim() === preset.upworkStatus.trim();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyStagePreset(preset)}
                      aria-pressed={isActive}
                      className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                        isActive
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800/70 border border-transparent'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <AutoTextarea
              id="profile-status"
              minRows={2}
              value={draft.upworkStatus}
              onChange={(e) => setDraft({ ...draft, upworkStatus: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="profile-background" className="block text-xs font-medium text-slate-400 mb-1.5">
              Engineering &amp; Operations Background
            </label>
            <AutoTextarea
              id="profile-background"
              minRows={3}
              value={draft.engineeringBackground}
              onChange={(e) => setDraft({ ...draft, engineeringBackground: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="profile-stack" className="block text-xs font-medium text-slate-400 mb-1.5">
              Core Tech Stack
            </label>
            <AutoTextarea
              id="profile-stack"
              minRows={6}
              value={draft.coreTechStack}
              onChange={(e) => setDraft({ ...draft, coreTechStack: e.target.value })}
              className="w-full px-3 py-2.5 text-sm font-mono text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>
        </div>
      </section>

      {/* Section 2: Portfolio Compliance & Scoring Rubric */}
      <section className="space-y-4">
        <h2 className="text-sm font-semibold text-slate-200">
          02. Upwork-Safe Portfolio Link &amp; Decision Rubric
        </h2>

        <div className="grid grid-cols-1 gap-4 bg-[#0F1520] border border-slate-800/90 rounded-lg p-5">
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label htmlFor="profile-portfolio" className="text-xs font-medium text-slate-400">
                Upwork-Safe Live Portfolio URL
              </label>
              {safePortfolioHref && (
                <a
                  href={safePortfolioHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
                >
                  <span>Open Live Portfolio</span>
                  <ExternalLink className="w-3 h-3" aria-hidden="true" />
                </a>
              )}
            </div>
            <input
              id="profile-portfolio"
              type="url"
              value={draft.portfolioUrl}
              onChange={(e) => setDraft({ ...draft, portfolioUrl: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label htmlFor="profile-compliance" className="block text-xs font-medium text-slate-400 mb-1.5">
              Strict Upwork Compliance Guardrail
            </label>
            <AutoTextarea
              id="profile-compliance"
              minRows={3}
              value={draft.complianceRule}
              onChange={(e) => setDraft({ ...draft, complianceRule: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label htmlFor="profile-rubric" className="block text-xs font-medium text-slate-400 mb-1.5">
              Custom Connects Protection &amp; Evaluation Rubric
            </label>
            <AutoTextarea
              id="profile-rubric"
              minRows={6}
              value={draft.evaluationRubricNotes}
              onChange={(e) => setDraft({ ...draft, evaluationRubricNotes: e.target.value })}
              className="w-full px-3 py-2.5 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>
        </div>
      </section>

      {/* Section 3: Proven Live Portfolio Systems */}
      <section className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-sm font-semibold text-slate-200">
            03. Proven Live Systems ({draft.liveSystems.length})
          </h2>
          <button
            type="button"
            onClick={addSystem}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-emerald-300 hover:text-emerald-200 bg-emerald-950/50 hover:bg-emerald-950 border border-emerald-800/70 rounded-md transition-colors cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add System</span>
          </button>
        </div>

        <div className="divide-y divide-slate-800/90 bg-[#0F1520] border border-slate-800/90 rounded-lg">
          {draft.liveSystems.map((sys) => (
            <div key={sys.id} className="p-5 space-y-3.5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3 flex-1 min-w-[260px]">
                  <input
                    aria-label={`System code for ${sys.name}`}
                    type="text"
                    value={sys.code}
                    onChange={(e) => updateSystem(sys.id, 'code', e.target.value)}
                    className="w-28 px-2.5 py-1.5 text-xs font-mono font-semibold text-emerald-300 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                  />
                  <input
                    aria-label={`System name for ${sys.code}`}
                    type="text"
                    value={sys.name}
                    onChange={(e) => updateSystem(sys.id, 'name', e.target.value)}
                    className="flex-1 px-3 py-1.5 text-sm font-medium text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => removeSystem(sys.id)}
                  aria-label={`Remove ${sys.code}`}
                  className="p-1.5 text-slate-500 hover:text-rose-400 rounded-md hover:bg-slate-800/80 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-start">
                <div>
                  <label
                    htmlFor={`sys-summary-${sys.id}`}
                    className="block text-xs font-medium text-slate-400 mb-1.5"
                  >
                    Architecture Summary
                  </label>
                  <AutoTextarea
                    id={`sys-summary-${sys.id}`}
                    minRows={4}
                    value={sys.summary}
                    onChange={(e) => updateSystem(sys.id, 'summary', e.target.value)}
                    className="w-full px-3 py-2 text-xs text-slate-200 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                  />
                </div>

                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor={`sys-stack-${sys.id}`}
                      className="block text-xs font-medium text-slate-400 mb-1.5"
                    >
                      Stack
                    </label>
                    <AutoTextarea
                      id={`sys-stack-${sys.id}`}
                      minRows={2}
                      value={sys.stack}
                      onChange={(e) => updateSystem(sys.id, 'stack', e.target.value)}
                      className="w-full px-3 py-2 text-xs font-mono text-slate-200 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`sys-impact-${sys.id}`}
                      className="block text-xs font-medium text-slate-400 mb-1.5"
                    >
                      Measured Impact
                    </label>
                    <AutoTextarea
                      id={`sys-impact-${sys.id}`}
                      minRows={2}
                      value={sys.proofImpact}
                      onChange={(e) => updateSystem(sys.id, 'proofImpact', e.target.value)}
                      className="w-full px-3 py-2 text-xs text-slate-200 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Sticky Unsaved-Changes Action Bar */}
      {isDirty && (
        <div
          role="region"
          aria-label="Unsaved profile changes"
          className="sticky bottom-4 z-30 flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-[#111927]/95 backdrop-blur-md border border-amber-500/40 rounded-lg shadow-2xl"
        >
          <div className="flex items-center gap-2 text-xs font-medium text-amber-200">
            <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <span>Unsaved profile changes</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDiscard}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
            >
              <Undo2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Discard Changes</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              disabled={isSaving}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap cursor-pointer disabled:opacity-60"
            >
              {isSaving ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                  <span>Syncing...</span>
                </>
              ) : (
                <>
                  <Save className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Save Profile</span>
                </>
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
