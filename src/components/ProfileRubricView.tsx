import { useState, useEffect } from 'react';
import { Check, ExternalLink, Plus, RotateCcw, Save, Trash2 } from 'lucide-react';
import type { CandidateProfile, PortfolioSystem } from '../types/jobs';
import { DEFAULT_PROFILE } from '../data/defaultProfile';
import { sanitizeExternalUrl } from '../utils/jobLogic';

interface ProfileRubricViewProps {
  profile: CandidateProfile;
  onSaveProfile: (updated: CandidateProfile) => void;
}

export function ProfileRubricView({ profile, onSaveProfile }: ProfileRubricViewProps) {
  const [draft, setDraft] = useState<CandidateProfile>(profile);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDraft(profile);
  }, [profile]);

  function handleSave() {
    onSaveProfile(draft);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  }

  function handleReset() {
    setDraft(DEFAULT_PROFILE);
    onSaveProfile(DEFAULT_PROFILE);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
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

  return (
    <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-6 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
        <div>
          <h1 className="text-xl font-semibold text-slate-100">
            My Profile &amp; Portfolio Knowledge Base
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Every Gemini Max-Thinking audit and priority ranking is grounded strictly in this
            profile and live proof inventory.
          </p>
        </div>
        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-300 hover:text-slate-100 bg-slate-800/70 hover:bg-slate-800 border border-slate-700/70 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Reset Defaults</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-slate-950 bg-emerald-400 hover:bg-emerald-300 rounded-md transition-colors whitespace-nowrap cursor-pointer"
          >
            {savedNotice ? (
              <>
                <Check className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Saved</span>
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

          <div className="md:col-span-2">
            <label htmlFor="profile-status" className="block text-xs font-medium text-slate-400 mb-1.5">
              Current Upwork Status &amp; Win-Probability Context
            </label>
            <textarea
              id="profile-status"
              rows={2}
              value={draft.upworkStatus}
              onChange={(e) => setDraft({ ...draft, upworkStatus: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="profile-background" className="block text-xs font-medium text-slate-400 mb-1.5">
              Engineering &amp; Operations Background
            </label>
            <textarea
              id="profile-background"
              rows={2}
              value={draft.engineeringBackground}
              onChange={(e) => setDraft({ ...draft, engineeringBackground: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div className="md:col-span-2">
            <label htmlFor="profile-stack" className="block text-xs font-medium text-slate-400 mb-1.5">
              Core Tech Stack
            </label>
            <textarea
              id="profile-stack"
              rows={3}
              value={draft.coreTechStack}
              onChange={(e) => setDraft({ ...draft, coreTechStack: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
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
            <textarea
              id="profile-compliance"
              rows={2}
              value={draft.complianceRule}
              onChange={(e) => setDraft({ ...draft, complianceRule: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
            />
          </div>

          <div>
            <label htmlFor="profile-rubric" className="block text-xs font-medium text-slate-400 mb-1.5">
              Custom Connects Protection &amp; Evaluation Rubric
            </label>
            <textarea
              id="profile-rubric"
              rows={3}
              value={draft.evaluationRubricNotes}
              onChange={(e) => setDraft({ ...draft, evaluationRubricNotes: e.target.value })}
              className="w-full px-3 py-2 text-sm text-slate-100 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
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
            <div key={sys.id} className="p-5 space-y-3">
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

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Architecture Summary</label>
                  <textarea
                    rows={2}
                    value={sys.summary}
                    onChange={(e) => updateSystem(sys.id, 'summary', e.target.value)}
                    className="w-full px-3 py-1.5 text-xs text-slate-200 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                  />
                </div>
                <div className="space-y-2">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Stack</label>
                    <input
                      type="text"
                      value={sys.stack}
                      onChange={(e) => updateSystem(sys.id, 'stack', e.target.value)}
                      className="w-full px-3 py-1.5 text-xs font-mono text-slate-200 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Measured Impact</label>
                    <input
                      type="text"
                      value={sys.proofImpact}
                      onChange={(e) => updateSystem(sys.id, 'proofImpact', e.target.value)}
                      className="w-full px-3 py-1.5 text-xs text-slate-200 bg-[#090D14] border border-slate-700/80 rounded-md focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
