import { useEffect, useState } from 'react';
import {
  AlertOctagon,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Layers,
  Sparkles,
} from 'lucide-react';
import type { JobAnalysis } from '../types/jobs';

const PREP_CHECKLIST_STORAGE_KEY = 'upwork_fit_prep_checklist_v1';

function loadCheckedMap(): Record<string, number[]> {
  try {
    const raw = localStorage.getItem(PREP_CHECKLIST_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return parsed as Record<string, number[]>;
  } catch {
    return {};
  }
}

function saveCheckedMap(map: Record<string, number[]>): void {
  try {
    localStorage.setItem(PREP_CHECKLIST_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

function getFamiliarityTone(score: number): string {
  if (score >= 75) return 'text-emerald-300';
  if (score >= 50) return 'text-amber-300';
  return 'text-rose-300';
}

interface ToolFamiliaritySectionProps {
  jobId: string;
  analysis: JobAnalysis;
}

export function ToolFamiliaritySection({ jobId, analysis }: ToolFamiliaritySectionProps) {
  const [guideOpen, setGuideOpen] = useState(true);
  const [checkedIndices, setCheckedIndices] = useState<number[]>([]);

  useEffect(() => {
    const all = loadCheckedMap();
    const saved = Array.isArray(all[jobId]) ? all[jobId] : [];
    setCheckedIndices(saved);
  }, [jobId]);

  const familiarity = analysis.toolFamiliarity;
  const guide = analysis.plainEnglishGuide;
  const hasFamiliarityScore = typeof analysis.familiarityScore === 'number';

  if (!familiarity && !guide && !hasFamiliarityScore) {
    return (
      <section
        data-testid="legacy-audit-hint"
        className="px-4 py-3 bg-[#0F1520] border border-slate-800 rounded-lg text-xs text-slate-400"
      >
        This saved audit predates the Tool Familiarity &amp; 30-Min Crash Course engine. Click{' '}
        <span className="text-slate-200 font-medium">Re-Analyze</span> above to audit unfamiliar
        third-party platforms and generate the plain-English prep guide.
      </section>
    );
  }

  const knownTools = familiarity?.knownTools ?? [];
  const easyTools = familiarity?.easyToLearnTools ?? [];
  const steepTools = familiarity?.steepOrRiskyUnknowns ?? [];
  const checklist = guide?.preInterviewPrepChecklist ?? [];
  const glossary = guide?.unfamiliarToolGlossary ?? [];
  const completedCount = checkedIndices.filter((i) => i >= 0 && i < checklist.length).length;

  function toggleChecklistStep(index: number) {
    setCheckedIndices((prev) => {
      const next = prev.includes(index)
        ? prev.filter((item) => item !== index)
        : [...prev, index].sort((a, b) => a - b);
      const all = loadCheckedMap();
      all[jobId] = next;
      saveCheckedMap(all);
      return next;
    });
  }

  return (
    <div className="space-y-5">
      {/* Tool Familiarity & Learning Curve */}
      {(familiarity || hasFamiliarityScore) && (
        <section
          data-testid="tool-familiarity-card"
          className="bg-[#0F1520] border border-slate-800 rounded-lg overflow-hidden"
        >
          <div className="px-5 py-3.5 border-b border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-slate-100">
                Tool Familiarity &amp; Learning Curve
              </h3>
            </div>
            {hasFamiliarityScore && (
              <div className="flex items-center gap-2 text-xs">
                <span className="text-slate-400">Stack Familiarity:</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${getFamiliarityTone(
                    analysis.familiarityScore!
                  )}`}
                >
                  {analysis.familiarityScore}%
                </span>
              </div>
            )}
          </div>

          <div className="p-5 space-y-5">
            {/* Already Mastered */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-emerald-300 inline-flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" aria-hidden="true" />
                  <span>Already Mastered ({knownTools.length})</span>
                </span>
              </div>
              {knownTools.length === 0 ? (
                <p className="text-xs text-slate-400">
                  No direct core stack tools explicitly detected in this posting.
                </p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {knownTools.map((tool, idx) => (
                    <span
                      key={`${tool}-${idx}`}
                      className="px-2.5 py-1 text-xs font-mono text-emerald-200 bg-emerald-950/60 border border-emerald-800/70 rounded"
                    >
                      {tool}
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Unfamiliar — Easy API / n8n Node */}
            {easyTools.length > 0 && (
              <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                <div className="text-xs font-semibold text-amber-300 inline-flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  <span>Unfamiliar — Easy API / n8n Node ({easyTools.length})</span>
                </div>
                <div className="space-y-2.5">
                  {easyTools.map((item, idx) => (
                    <div
                      key={`${item.tool}-${idx}`}
                      className="p-3.5 bg-[#090D14] border border-amber-800/40 rounded-md space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-amber-200">{item.tool}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-amber-300/90">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>Prep: {item.prepHours}</span>
                        </span>
                      </div>
                      {item.analogy && (
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <span className="text-slate-400 font-medium">GlennBot Analogy:</span>{' '}
                          {item.analogy}
                        </p>
                      )}
                      {item.howItConnects && (
                        <p className="text-xs text-slate-300 leading-relaxed">
                          <span className="text-slate-400 font-medium">How It Connects:</span>{' '}
                          {item.howItConnects}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* High-Risk / Steep Unknowns */}
            {steepTools.length > 0 && (
              <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                <div className="text-xs font-semibold text-rose-300 inline-flex items-center gap-1.5">
                  <AlertOctagon className="w-3.5 h-3.5 text-rose-400" aria-hidden="true" />
                  <span>High-Risk / Steep Unknowns ({steepTools.length})</span>
                </div>
                <div className="space-y-2.5">
                  {steepTools.map((item, idx) => (
                    <div
                      key={`${item.tool}-${idx}`}
                      className="p-3.5 bg-rose-950/25 border border-rose-800/50 rounded-md space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-rose-200">{item.tool}</span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-rose-300">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>Ramp: {item.prepHours}</span>
                        </span>
                      </div>
                      {item.whyHard && (
                        <p className="text-xs text-rose-100/90 leading-relaxed">{item.whyHard}</p>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {easyTools.length === 0 && steepTools.length === 0 && (
              <div className="pt-3 border-t border-slate-800/80 text-xs text-emerald-300/90">
                Zero unfamiliar third-party platforms detected — 100% aligned with your hands-on stack.
              </div>
            )}
          </div>
        </section>
      )}

      {/* Plain-English Job Translator & 30-Min Crash Course */}
      {guide && (
        <section
          data-testid="plain-english-guide-card"
          className="bg-[#0F1520] border border-slate-800 rounded-lg overflow-hidden"
        >
          <button
            type="button"
            aria-expanded={guideOpen}
            onClick={() => setGuideOpen((prev) => !prev)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-slate-800/40 transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="w-4 h-4 text-emerald-400 shrink-0" aria-hidden="true" />
              <span className="text-sm font-semibold text-slate-100">
                Plain-English Job Translator &amp; 30-Min Crash Course
              </span>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {checklist.length > 0 && (
                <span
                  data-testid="prep-checklist-progress"
                  className="text-xs font-mono tabular-nums text-slate-400"
                >
                  {completedCount}/{checklist.length} prepped
                </span>
              )}
              {guideOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-400" aria-hidden="true" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" aria-hidden="true" />
              )}
            </div>
          </button>

          {guideOpen && (
            <div className="px-5 pb-5 pt-4 border-t border-slate-800/90 space-y-5">
              {/* 1. Ano Ba Talaga ang Pinapagawa? */}
              {guide.whatClientActuallyWants && (
                <div className="space-y-1.5">
                  <h4 className="text-xs font-semibold text-emerald-300">
                    1. Ano Ba Talaga ang Pinapagawa? (Zero-Jargon Summary)
                  </h4>
                  <p className="text-sm text-slate-200 leading-relaxed whitespace-pre-wrap">
                    {guide.whatClientActuallyWants}
                  </p>
                </div>
              )}

              {/* 2. Unfamiliar Tool & Jargon Glossary */}
              {glossary.length > 0 && (
                <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                  <h4 className="text-xs font-semibold text-cyan-300">
                    2. Unfamiliar Tool &amp; Jargon Glossary
                  </h4>
                  <dl className="divide-y divide-slate-800/70">
                    {glossary.map((entry, idx) => (
                      <div
                        key={`${entry.term}-${idx}`}
                        className="py-2 first:pt-0 last:pb-0 grid grid-cols-1 sm:grid-cols-12 gap-1 sm:gap-3 text-xs"
                      >
                        <dt className="sm:col-span-4 font-mono font-medium text-slate-100">
                          {entry.term}
                        </dt>
                        <dd className="sm:col-span-8 text-slate-300 leading-relaxed">
                          {entry.simpleMeaning}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {/* 3. 30-Min Pre-Interview Hands-On Checklist */}
              {checklist.length > 0 && (
                <div className="pt-4 border-t border-slate-800/80 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <h4 className="text-xs font-semibold text-amber-300">
                      3. 30-Min Pre-Interview Hands-On Checklist
                    </h4>
                    <span className="text-[11px] font-mono tabular-nums text-slate-400">
                      {completedCount} of {checklist.length} done
                    </span>
                  </div>
                  <ul className="space-y-2">
                    {checklist.map((step, idx) => {
                      const isDone = checkedIndices.includes(idx);
                      return (
                        <li key={idx}>
                          <label className="flex items-start gap-2.5 p-2.5 rounded-md bg-[#090D14] border border-slate-800/90 hover:border-slate-700 transition-colors cursor-pointer">
                            <input
                              type="checkbox"
                              checked={isDone}
                              onChange={() => toggleChecklistStep(idx)}
                              className="obsidian-checkbox mt-0.5 shrink-0 cursor-pointer"
                            />
                            <span
                              className={`text-xs leading-relaxed ${
                                isDone ? 'line-through text-slate-500' : 'text-slate-200'
                              }`}
                            >
                              {step}
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
