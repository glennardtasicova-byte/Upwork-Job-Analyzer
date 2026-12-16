import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAnalyzeJobSystemInstruction,
  buildRankJobDigest,
  buildRankJobsSystemInstruction,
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

test('buildRankJobsSystemInstruction includes all 4 Head-to-Head 0-Review Calibration Rules', () => {
  const instruction = buildRankJobsSystemInstruction(DEFAULT_PROFILE);

  assert.match(instruction, /TOOL FAMILIARITY & CONNECTS BOOSTING RULES FOR RANKING:/);
  assert.match(instruction, /0-REVIEW FIRST-WIN PRIORITY:/);
  assert.match(instruction, /GENERIC HIGH-RATE POST CAP:/);
  assert.match(instruction, /COMPOUND MULTI-API \+ DEADLINE CRUNCH CAP:/);
  assert.match(instruction, /CONNECTS CONSERVATION:/);
  assert.match(instruction, /"P1 — APPLY FIRST \(Must Bid\)"/);
  assert.match(instruction, /"P2 — STRONG BACKUP"/);
  assert.match(instruction, /"P3 — OPTIONAL \(Only if Extra Connects\)"/);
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
