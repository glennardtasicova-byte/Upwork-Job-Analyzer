import * as XLSX from 'xlsx';
import type { JobRow, JobStatus, PriorityRankingResult } from '../types/jobs';
import { formatUnfamiliarToolsCell, generateJobId } from './jobLogic';

function pickField(row: Record<string, unknown>, candidates: string[]): string {
  const normalizedEntries = Object.entries(row).map(([k, v]) => [
    k.trim().toLowerCase().replace(/[^a-z0-9]/g, ''),
    v,
  ] as const);

  for (const candidate of candidates) {
    const key = candidate.toLowerCase().replace(/[^a-z0-9]/g, '');
    const exact = normalizedEntries.find(([k]) => k === key);
    if (exact && exact[1] !== undefined && exact[1] !== null) {
      return String(exact[1]).trim();
    }
  }

  for (const candidate of candidates) {
    const key = candidate.toLowerCase().replace(/[^a-z0-9]/g, '');
    const partial = normalizedEntries.find(([k]) => k.includes(key));
    if (partial && partial[1] !== undefined && partial[1] !== null) {
      return String(partial[1]).trim();
    }
  }

  return '';
}

function parseStatus(raw: string): JobStatus {
  const lower = raw.trim().toLowerCase();
  if (lower.includes('won') || lower.includes('hired')) return 'Won';
  if (lower.includes('interview')) return 'Interviewing';
  if (lower.includes('viewed')) return 'Viewed';
  if (lower.includes('ghost')) return 'Ghosted';
  if (lower.includes('applied')) return 'Applied';
  if (lower.includes('skip')) return 'Skipped';
  if (lower.includes('analyzed')) return 'Analyzed';
  return 'Pending';
}

/**
 * Parses an imported .xlsx / .xls / .csv buffer into JobRow entries.
 */
export function parseImportedWorkbook(buffer: ArrayBuffer): JobRow[] {
  const workbook = XLSX.read(buffer, { type: 'array' });
  const sheetName =
    workbook.SheetNames.find((name) => name.toLowerCase().includes('job')) ??
    workbook.SheetNames[0];

  if (!sheetName) return [];

  const worksheet = workbook.Sheets[sheetName];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(worksheet, { defval: '' });

  const imported: JobRow[] = [];
  for (const row of rows) {
    const title = pickField(row, ['Job Title', 'Title', 'Position', 'Job']);
    const description = pickField(row, [
      'Job Description / Requirements',
      'Job Description',
      'Description',
      'Requirements',
      'Details',
      'Executive Summary',
    ]);
    const url = pickField(row, ['Job URL', 'URL', 'Link', 'Upwork URL']);
    const budget = pickField(row, ['Budget / Rate', 'Budget', 'Rate', 'Hourly Rate', 'Price']);
    const clientNotes = pickField(row, ['Client Notes', 'Notes', 'Client', 'Client Info']);
    const statusRaw = pickField(row, ['Status']);

    if (!title && !description) continue;

    const status = parseStatus(statusRaw);
    imported.push({
      id: generateJobId(),
      title: title || 'Untitled Upwork Job',
      description: description || 'No description provided in imported sheet.',
      url,
      budget,
      clientNotes,
      // Imported rows without full AI audit payload default back to Pending unless Applied/Skipped
      status: status === 'Analyzed' ? 'Pending' : status,
      createdAt: new Date().toISOString(),
    });
  }

  return imported;
}

/**
 * Builds the official two-sheet Jobs.xlsx workbook:
 * - Sheet 1: "Job Analyses"
 * - Sheet 2: "Priority Ranking"
 */
export function buildJobsWorkbook(
  jobs: JobRow[],
  ranking: PriorityRankingResult | null
): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();

  // Sheet 1: Job Analyses
  const analysisRows = jobs.map((job) => {
    const a = job.analysis;
    const bidSummary = a
      ? `${a.bidStrategy.suggestedRateOrPrice} | Connects: ${a.bidStrategy.connectsRecommendation}${
          a.bidStrategy.clarifyingQuestions.length > 0
            ? ` | Questions: ${a.bidStrategy.clarifyingQuestions.join(' ; ')}`
            : ''
        }`
      : '';

    return {
      'Job Title': job.title,
      'Job Description / Requirements': job.description,
      'Job URL': job.url,
      'Budget / Rate': job.budget,
      'Client Notes': job.clientNotes,
      Verdict: a?.verdict ?? 'Pending Analysis',
      'Overall Score': a ? a.overallScore : '',
      'Technical Fit': a ? a.subScores.technicalFit : '',
      'Win Probability': a ? a.subScores.winProbability : '',
      'Connects ROI': a ? a.subScores.connectsROI : '',
      'Scope Clarity': a ? a.subScores.scopeClarity : '',
      'Familiarity Score': typeof a?.familiarityScore === 'number' ? a.familiarityScore : '',
      'Unfamiliar Tools': formatUnfamiliarToolsCell(a),
      'Matched Proof': a ? a.matchedProof.join('\n• ') : '',
      'Gaps & Traps': a ? a.gapsAndTraps.join('\n• ') : '',
      'Red Flags': a ? a.redFlags.join('\n• ') : '',
      'Bid Strategy': bidSummary,
      'Tailored Proposal': a?.tailoredProposal ?? '',
      'Loom Script': a?.loomScript ?? '',
      Status: job.status,
    };
  });

  const sheet1 = XLSX.utils.json_to_sheet(
    analysisRows.length > 0
      ? analysisRows
      : [
          {
            'Job Title': '',
            'Job Description / Requirements': '',
            'Job URL': '',
            'Budget / Rate': '',
            'Client Notes': '',
            Verdict: '',
            'Overall Score': '',
            'Technical Fit': '',
            'Win Probability': '',
            'Connects ROI': '',
            'Scope Clarity': '',
            'Familiarity Score': '',
            'Unfamiliar Tools': '',
            'Matched Proof': '',
            'Gaps & Traps': '',
            'Red Flags': '',
            'Bid Strategy': '',
            'Tailored Proposal': '',
            'Loom Script': '',
            Status: '',
          },
        ]
  );

  sheet1['!cols'] = [
    { wch: 36 }, // Job Title
    { wch: 48 }, // Description
    { wch: 34 }, // Job URL
    { wch: 20 }, // Budget
    { wch: 28 }, // Client Notes
    { wch: 24 }, // Verdict
    { wch: 13 }, // Overall Score
    { wch: 13 }, // Technical Fit
    { wch: 15 }, // Win Probability
    { wch: 13 }, // Connects ROI
    { wch: 13 }, // Scope Clarity
    { wch: 16 }, // Familiarity Score
    { wch: 34 }, // Unfamiliar Tools
    { wch: 42 }, // Matched Proof
    { wch: 40 }, // Gaps & Traps
    { wch: 36 }, // Red Flags
    { wch: 42 }, // Bid Strategy
    { wch: 56 }, // Tailored Proposal
    { wch: 48 }, // Loom Script
    { wch: 14 }, // Status
  ];

  XLSX.utils.book_append_sheet(wb, sheet1, 'Job Analyses');

  // Sheet 2: Priority Ranking
  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const rankedRows =
    ranking && ranking.rankedJobs.length > 0
      ? ranking.rankedJobs
          .filter((item) => jobMap.has(item.jobId))
          .map((item) => {
            const job = jobMap.get(item.jobId)!;
            return {
              'Priority Rank': `#${item.rank}`,
              'Priority Tier': item.tier,
              'Job Title': job.title,
              'Job URL': job.url,
              'Overall Score': job.analysis?.overallScore ?? '',
              'Why This Rank': item.headToHeadRationale,
              'Connects Action': item.connectsAction,
              Status: job.status,
            };
          })
      : jobs
          .filter((j) => Boolean(j.analysis))
          .sort((a, b) => (b.analysis?.overallScore ?? 0) - (a.analysis?.overallScore ?? 0))
          .map((job, idx) => ({
            'Priority Rank': `#${idx + 1}`,
            'Priority Tier':
              job.analysis?.verdict === 'STRONG FIT — APPLY'
                ? 'P1 — APPLY FIRST (Must Bid)'
                : job.analysis?.verdict === 'BORDERLINE — CONSIDER'
                  ? 'P2 — STRONG BACKUP'
                  : 'DO NOT APPLY (Save Connects)',
            'Job Title': job.title,
            'Job URL': job.url,
            'Overall Score': job.analysis?.overallScore ?? '',
            'Why This Rank': job.analysis?.executiveSummary ?? '',
            'Connects Action': job.analysis?.bidStrategy.connectsRecommendation ?? '',
            Status: job.status,
          }));

  const sheet2 = XLSX.utils.json_to_sheet(
    rankedRows.length > 0
      ? rankedRows
      : [
          {
            'Priority Rank': '',
            'Priority Tier': '',
            'Job Title': '',
            'Job URL': '',
            'Overall Score': '',
            'Why This Rank': 'Run "Generate Final Priority Ranking" to populate head-to-head rankings.',
            'Connects Action': '',
            Status: '',
          },
        ]
  );

  sheet2['!cols'] = [
    { wch: 14 }, // Priority Rank
    { wch: 34 }, // Priority Tier
    { wch: 38 }, // Job Title
    { wch: 34 }, // Job URL
    { wch: 14 }, // Overall Score
    { wch: 56 }, // Why This Rank
    { wch: 36 }, // Connects Action
    { wch: 14 }, // Status
  ];

  XLSX.utils.book_append_sheet(wb, sheet2, 'Priority Ranking');

  return wb;
}

export function exportJobsToXlsx(
  jobs: JobRow[],
  ranking: PriorityRankingResult | null,
  filename = 'Jobs.xlsx'
): void {
  const wb = buildJobsWorkbook(jobs, ranking);
  XLSX.writeFile(wb, filename);
}
