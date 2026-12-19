import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_STREAM_STALL_MS,
  JobAnalysisCancelledError,
  StreamStallError,
  buildAnalyzeJobSystemInstruction,
  buildRankJobDigest,
  buildRankJobsSystemInstruction,
  buildRankingSystemInstruction,
  consumeAnalysisStream,
  formatGeminiError,
  isAbortLikeError,
  openAndConsumeAnalysisStream,
} from './geminiService.ts';
import { DEFAULT_PROFILE } from '../src/data/defaultProfile.ts';
import type { JobRow } from '../src/types/jobs.ts';

test('buildAnalyzeJobSystemInstruction preserves Rules 1-5 and includes new 0-review Upwork calibration Rules 6-8', () => {
  const instruction = buildAnalyzeJobSystemInstruction(DEFAULT_PROFILE);

  // Existing Rules 1-5 intact
  assert.match(instruction, /1\. STRICT TOOL AUDIT RULE:/);
  assert.match(instruction, /REAL SOFTWARE vs\. NATIVE LLM CAPABILITIES/);
  assert.match(instruction, /2\. HONEST FAMILIARITY PENALTY:/);
  assert.match(instruction, /3\. ZERO-FAKE-IT PROPOSAL RULE & STRICT TRUTHFUL TENURE RULE/);
  assert.match(instruction, /4\. REALISTIC CONNECTS BOOSTING RULE:/);
  assert.match(instruction, /5\. PLAIN-ENGLISH \/ TAGLISH JOB TRANSLATOR & 30-MIN CRASH COURSE:/);

  // New Rule 6: Generic / AI-Template High-Rate Trap Rule
  assert.match(instruction, /6\. GENERIC \/ AI-TEMPLATE HIGH-RATE TRAP RULE \(CRITICAL\):/);
  assert.match(instruction, /Cap subScores\.winProbability at <= 45/);
  assert.match(instruction, /Cap subScores\.scopeClarity at <= 65/);
  assert.match(instruction, /Cap overallScore at <= 74 \(max verdict: "BORDERLINE — CONSIDER", never "STRONG FIT — APPLY"\)/);
  assert.match(instruction, /Generic \/ Template High-Competition Trap/);

  // New Rule 7: Compound Multi-API & Deadline Crunch Rule
  assert.match(instruction, /7\. COMPOUND MULTI-API & DEADLINE CRUNCH RULE:/);
  assert.match(instruction, /3 or more unfamiliar third-party APIs\/platforms simultaneously/);
  assert.match(instruction, /Cap subScores\.winProbability at <= 68 and overallScore at <= 80/);

  // New Rule 8: 0-Review First-Win Catalyst Rule
  assert.match(instruction, /8\. 0-REVIEW FIRST-WIN CATALYST RULE:/);
  assert.match(instruction, />=85% familiarityScore/);
  assert.match(instruction, />=1,000 characters/);
  assert.match(instruction, /win probability \(82–92\)/);
  assert.match(instruction, /connectsROI \(85–95\)/);

  // New Rule 9: 60-Second Loom Video Pitch Script Rule
  assert.match(instruction, /9\. 60-SECOND LOOM VIDEO PITCH SCRIPT RULE:/);
  assert.match(instruction, /90–120 words/);
  assert.match(instruction, /Hook -> Live Portfolio Proof -> Next Step/);
  assert.match(instruction, /return an empty string "" for loomScript/);
});

test('buildAnalyzeJobSystemInstruction enforces Rules A-D (Greenfield/Legacy, Prototype vs Lowball, IE Multiplier, Delivery Confidence)', () => {
  const instruction = buildAnalyzeJobSystemInstruction(DEFAULT_PROFILE);

  // Rule A: Greenfield Build vs. Legacy Codebase Audit Rule
  assert.match(instruction, /RULE A — GREENFIELD BUILD vs\. LEGACY CODEBASE AUDIT RULE:/);
  assert.match(instruction, /Legacy Codebase Audit & High-Competition Risk/);
  assert.match(instruction, /Cap subScores\.winProbability <= 50 and overallScore <= 76/);
  assert.match(instruction, /max verdict: "BORDERLINE — CONSIDER", max priority tier: P2 or P3, NEVER recommend boosting Connects/);

  // Rule B: Focused Small Prototype vs. Vague Lowball Kitchen-Sink Trap
  assert.match(instruction, /RULE B — FOCUSED SMALL PROTOTYPE vs\. VAGUE LOWBALL KITCHEN-SINK TRAP:/);
  assert.match(instruction, /Focused Small Projects \(\$50–\$300\)/);
  assert.match(instruction, /Lowball Placeholder Budget \/ Unbounded Kitchen-Sink Scope/);
  assert.match(instruction, /Cap subScores\.connectsROI <= 30 and overallScore <= 55 -> issue "SKIP — DO NOT APPLY"/);

  // Rule C: Industrial Engineering & Operations Process Multiplier
  assert.match(instruction, /RULE C — INDUSTRIAL ENGINEERING & OPERATIONS PROCESS MULTIPLIER:/);
  assert.match(instruction, /boost subScores\.winProbability \(\+5 to \+10\)/);
  assert.match(instruction, /Key Leverage Point/);
  assert.match(instruction, /11-year Epson Industrial Engineering/);

  // Rule D: Delivery Confidence Reality Check (For AI-Assisted Builders)
  assert.match(instruction, /RULE D — DELIVERY CONFIDENCE REALITY CHECK \(FOR AI-ASSISTED BUILDERS\):/);
  assert.match(instruction, /deliver 100% of Phase 1 cleanly/);
  assert.match(instruction, /Standard Connects \(Zero Boost\)/);
  assert.match(instruction, /\$1,000\+/);
  assert.match(instruction, />=85%/);
  assert.match(instruction, /Never suggest boosting on legacy codebase audits or vague posts/);
});

test('buildRankJobsSystemInstruction and buildRankingSystemInstruction include all Head-to-Head Calibration Rules and Rules A-D', () => {
  assert.equal(buildRankingSystemInstruction, buildRankJobsSystemInstruction);
  const instruction = buildRankingSystemInstruction(DEFAULT_PROFILE);

  assert.match(instruction, /TOOL FAMILIARITY & CONNECTS BOOSTING RULES FOR RANKING:/);
  assert.match(instruction, /0-REVIEW FIRST-WIN PRIORITY:/);
  assert.match(instruction, /GENERIC HIGH-RATE POST CAP:/);
  assert.match(instruction, /COMPOUND MULTI-API \+ DEADLINE CRUNCH CAP:/);
  assert.match(instruction, /CONNECTS CONSERVATION:/);
  assert.match(instruction, /"P1 — APPLY FIRST \(Must Bid\)"/);
  assert.match(instruction, /"P2 — STRONG BACKUP"/);
  assert.match(instruction, /"P3 — OPTIONAL \(Only if Extra Connects\)"/);

  // Rules A-D in ranking instruction
  assert.match(instruction, /RULE A — GREENFIELD BUILD vs\. LEGACY CODEBASE AUDIT RULE:/);
  assert.match(instruction, /Legacy Codebase Audit & High-Competition Risk/);
  assert.match(instruction, /NEVER recommend boosting Connects/);

  assert.match(instruction, /RULE B — FOCUSED SMALL PROTOTYPE vs\. VAGUE LOWBALL KITCHEN-SINK TRAP:/);
  assert.match(instruction, /Lowball Placeholder Budget \/ Unbounded Kitchen-Sink Scope/);
  assert.match(instruction, /"DO NOT APPLY \(Save Connects\)"/);

  assert.match(instruction, /RULE C — INDUSTRIAL ENGINEERING & OPERATIONS PROCESS MULTIPLIER:/);
  assert.match(instruction, /keyLeveragePoint/);
  assert.match(instruction, /11-year Epson Industrial Engineering/);

  assert.match(instruction, /RULE D — DELIVERY CONFIDENCE REALITY CHECK \(FOR AI-ASSISTED BUILDERS\):/);
  assert.match(instruction, /deliver 100% of Phase 1 cleanly/);
  assert.match(instruction, /Standard Connects \(Zero Boost\)/);
  assert.match(instruction, />=85%/);
  assert.match(instruction, /Never suggest boosting on legacy codebase audits or vague posts/);
});

test('buildRankJobDigest includes Description Length, Easy/Steep tool counts, and 350-char normalized Description Excerpt', () => {
  const longDescription = `  Line 1: Build an n8n + Gmail + Excel workflow.\n\nLine 2: ${'A'.repeat(420)}  `;
  const jobs: JobRow[] = [
    {
      id: 'job-1',
      title: 'n8n Multi-API Lead Pipeline',
      url: 'https://www.upwork.com/jobs/~012345',
      budget: '$1,200 Fixed',
      clientNotes: 'Payment verified, $15k spent',
      description: longDescription,
      status: 'Analyzed',
      createdAt: '2026-12-12T00:00:00Z',
      analysis: {
        verdict: 'STRONG FIT — APPLY',
        overallScore: 84,
        familiarityScore: 65,
        subScores: {
          technicalFit: 86,
          winProbability: 68,
          connectsROI: 82,
          scopeClarity: 90,
        },
        toolFamiliarity: {
          knownTools: ['n8n', 'Python FastAPI', 'Google Gemini API'],
          easyToLearnTools: [
            { tool: 'Apollo', analogy: 'Contacts API', prepHours: '1.5 hrs', howItConnects: 'REST' },
            { tool: 'Mailchimp', analogy: 'Email module', prepHours: '1 hr', howItConnects: 'n8n node' },
            { tool: 'Monday.com', analogy: 'CRM board', prepHours: '2 hrs', howItConnects: 'GraphQL' },
          ],
          steepOrRiskyUnknowns: [
            { tool: 'Odoo Enterprise', whyHard: 'Proprietary ERP schema', prepHours: '12 hrs' },
          ],
        },
        executiveSummary: 'Solid build with 3 easy APIs and 1 steep ERP.',
        matchedProof: ['GlennBot'],
        gapsAndTraps: ['Tight deadline'],
        redFlags: ['Multi-API crunch'],
        implementationBlueprint: ['Step 1'],
        bidStrategy: {
          suggestedRateOrPrice: '$1,200',
          connectsRecommendation: 'Apply Standard',
          clarifyingQuestions: ['Sandbox available?'],
        },
        tailoredProposal: 'Sample proposal.',
        analyzedAt: '2026-12-12T00:00:00Z',
        modelUsed: 'gemini-3.5-flash',
      },
    },
    {
      id: 'job-2',
      title: 'Legacy Analyzed Job Without Tool Audit',
      url: '',
      budget: '$150 Fixed',
      clientNotes: '',
      description: 'Short spec',
      status: 'Analyzed',
      createdAt: '2026-12-12T00:00:00Z',
      analysis: {
        verdict: 'STRONG FIT — APPLY',
        overallScore: 91,
        subScores: {
          technicalFit: 92,
          winProbability: 88,
          connectsROI: 90,
          scopeClarity: 85,
        },
        executiveSummary: 'Legacy summary.',
        matchedProof: ['SYS-02'],
        gapsAndTraps: [],
        redFlags: [],
        implementationBlueprint: ['Step 1'],
        bidStrategy: {
          suggestedRateOrPrice: '$150',
          connectsRecommendation: 'Apply Standard',
          clarifyingQuestions: [],
        },
        tailoredProposal: 'Sample proposal.',
        analyzedAt: '2026-12-12T00:00:00Z',
        modelUsed: 'gemini-3.5-flash',
      },
    },
  ];

  const digest = buildRankJobDigest(jobs);

  assert.match(digest, new RegExp(`Description Length: ${longDescription.trim().length} chars`));
  assert.match(digest, /Easy New Tools Count: 3 \| Steep Unknowns Count: 1/);
  assert.match(digest, /Description Excerpt: Line 1: Build an n8n \+ Gmail \+ Excel workflow\. Line 2: A+/);

  // Verify the first job's excerpt is strictly <= 350 chars and has no newlines
  const excerptMatch = digest.match(/Description Excerpt: ([^\n]+)/);
  assert.ok(excerptMatch);
  assert.equal(excerptMatch[1].length, 350);

  // Verify legacy job without toolFamiliarity defaults cleanly to 0 | 0
  assert.match(digest, /Description Length: 10 chars/);
  assert.match(digest, /Easy New Tools Count: 0 \| Steep Unknowns Count: 0/);
  assert.match(digest, /Description Excerpt: Short spec/);
});

test('consumeAnalysisStream separates thought chunks from JSON output, emits live thinking->writing heartbeats, and honors manual AbortSignal cancellation', async () => {
  const progressEvents: Array<{
    phase: 'thinking' | 'writing';
    chunksReceived: number;
    charsReceived: number;
    lastHeartbeatAt: string;
  }> = [];

  async function* fakeGeminiStream() {
    yield {
      candidates: [{ content: { parts: [{ text: 'Analyzing candidate stack...', thought: true }] } }],
    };
    yield {
      candidates: [{ content: { parts: [{ text: 'Checking Rule A-D constraints...', thought: true }] } }],
    };
    yield {
      candidates: [{ content: { parts: [{ text: '{"verdict":"STRONG FIT — APPLY",' }] } }],
    };
    yield {
      candidates: [{ content: { parts: [{ text: '"overallScore":92}' }] } }],
    };
  }

  let tick = 0;
  const result = await consumeAnalysisStream(fakeGeminiStream(), {
    onProgress: (info) => progressEvents.push(info),
    now: () => `2026-12-18T21:00:0${tick++}.000Z`,
  });

  // Thought text must NEVER leak into final JSON output
  assert.deepEqual(JSON.parse(result.fullText), {
    verdict: 'STRONG FIT — APPLY',
    overallScore: 92,
  });
  assert.equal(result.chunksReceived, 4);
  assert.equal(result.lastPhase, 'writing');
  assert.equal(progressEvents.length, 4);
  assert.equal(progressEvents[0].phase, 'thinking');
  assert.equal(progressEvents[1].phase, 'thinking');
  assert.equal(progressEvents[2].phase, 'writing');
  assert.equal(progressEvents[3].phase, 'writing');
  assert.equal(progressEvents[3].chunksReceived, 4);
  assert.ok(progressEvents[3].charsReceived > result.fullText.length);

  // Manual AbortSignal stops streaming cleanly with JobAnalysisCancelledError (499)
  const controller = new AbortController();
  async function* slowStream() {
    yield {
      candidates: [{ content: { parts: [{ text: 'Thinking step 1', thought: true }] } }],
    };
    controller.abort();
    yield {
      candidates: [{ content: { parts: [{ text: 'Should not process', thought: true }] } }],
    };
  }

  await assert.rejects(
    async () => {
      await consumeAnalysisStream(slowStream(), { abortSignal: controller.signal });
    },
    (err: unknown) => {
      assert.ok(err instanceof JobAnalysisCancelledError);
      assert.equal(err.statusCode, 499);
      const formatted = formatGeminiError(err);
      assert.equal(formatted.status, 499);
      return true;
    }
  );
});

test('openAndConsumeAnalysisStream enforces 90s default inactivity stall watchdog while allowing slow-but-active streams to run indefinitely past stallMs', async () => {
  assert.equal(DEFAULT_STREAM_STALL_MS, 90_000);

  // 1. Frozen initial stream handle (never resolves) -> aborts attempt and throws StreamStallError (distinct from user AbortError)
  let attemptSignalAborted = false;
  await assert.rejects(
    async () => {
      await openAndConsumeAnalysisStream(
        (attemptSignal) => {
          attemptSignal.addEventListener('abort', () => {
            attemptSignalAborted = true;
          });
          return new Promise<never>(() => {});
        },
        { stallTimeoutMs: 40 }
      );
    },
    (err: unknown) => {
      assert.ok(err instanceof StreamStallError);
      assert.equal(err.statusCode, 504);
      assert.equal(isAbortLikeError(err), false);
      const formatted = formatGeminiError(err);
      assert.equal(formatted.status, 504);
      assert.match(formatted.message, /stream stalled/i);
      return true;
    }
  );
  assert.equal(attemptSignalAborted, true);

  // 2. Frozen mid-stream (emits 1 thought chunk then stalls silently > stallTimeoutMs) -> throws StreamStallError
  await assert.rejects(
    async () => {
      async function* stalledMidStream() {
        yield {
          candidates: [{ content: { parts: [{ text: 'Thinking...', thought: true }] } }],
        };
        await new Promise<never>(() => {});
      }
      await openAndConsumeAnalysisStream(async () => stalledMidStream(), { stallTimeoutMs: 40 });
    },
    (err: unknown) => err instanceof StreamStallError && err.statusCode === 504
  );

  // 3. Slow-but-active stream emitting chunks every 25ms for ~150ms total (> 3x stallTimeoutMs=55ms) NEVER aborts
  const startedAt = Date.now();
  async function* slowActiveStream() {
    const chunks = [
      { candidates: [{ content: { parts: [{ text: 'Thought 1 ', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: 'Thought 2 ', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: 'Thought 3 ', thought: true }] } }] },
      { candidates: [{ content: { parts: [{ text: '{"verdict":"STRONG FIT — APPLY",' }] } }] },
      { candidates: [{ content: { parts: [{ text: '"overallScore":94}' }] } }] },
    ];
    for (const chunk of chunks) {
      await new Promise((r) => setTimeout(r, 25));
      yield chunk;
    }
  }

  const res = await openAndConsumeAnalysisStream(async () => slowActiveStream(), {
    stallTimeoutMs: 55,
  });
  const totalElapsed = Date.now() - startedAt;
  assert.ok(
    totalElapsed > 100,
    `Expected total stream duration (${totalElapsed}ms) to exceed stallTimeoutMs (55ms)`
  );
  assert.equal(res.chunksReceived, 5);
  assert.deepEqual(JSON.parse(res.fullText), {
    verdict: 'STRONG FIT — APPLY',
    overallScore: 94,
  });
});
