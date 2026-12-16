import type {
  GlennBotJobsLoadResponse,
  GlennBotSyncResponse,
  JobAnalysis,
  JobRow,
  JobStatus,
  PriorityRankedItem,
  PriorityRankingResult,
} from '../src/types/jobs.ts';
import {
  clampScore,
  formatUnfamiliarToolsCell,
  normalizeJobIdentity,
  normalizePriorityTier,
  normalizeVerdict,
  pruneRankingForDeletedJobs,
  sanitizeExternalUrl,
} from '../src/utils/jobLogic.ts';

export const DEFAULT_GLENNBOT_BASE_URL = 'https://glennbot.2.29.196.54.sslip.io';
export const DEFAULT_GLENNBOT_WORKBOOK = 'Jobs.xlsx';

export const SHEET_JOBS = 'Sheet1';
export const SHEET_RANKING = 'Priority Ranking';
export const SHEET_SYNC_META = '_SyncMeta';

export const SYNC_META_CHUNK_SIZE = 30_000;
const EXCEL_SAFE_CELL_MAX = 32_000;
const FETCH_TIMEOUT_MS = 25_000;

export const SHEET1_HEADERS = [
  'Job Title',
  'Job Description',
  'Job URL',
  'Budget',
  'Client Notes',
  'Verdict',
  'Overall Score',
  'Tech Fit',
  'Win Prob',
  'Connects ROI',
  'Scope Clarity',
  'Status',
  'Priority Rank',
  'Priority Tier',
  'Executive Summary',
  'Tailored Proposal',
  'Row ID',
  'Familiarity Score',
  'Unfamiliar Tools',
] as const;

export const RANKING_HEADERS = [
  'Rank',
  'Tier',
  'Job Title',
  'Job URL',
  'Overall Score',
  'Head-to-Head Rationale',
  'Connects Action',
  'Key Leverage Point',
  'Status',
] as const;

export interface GlennBotSheetSummary {
  name: string;
  headers_row_1?: string[] | Record<string, string>;
  cells?: Record<string, unknown>;
  rows?: Array<Record<string, unknown> | unknown[]>;
}

export interface GlennBotWorkbook {
  workbook_id?: string;
  file_id?: string;
  gdrive_file_id?: string;
  title?: string;
  sheet_summaries?: GlennBotSheetSummary[];
}

export interface GlennBotListResponse {
  status?: string;
  count?: number;
  workbooks?: GlennBotWorkbook[];
}

export interface GlennBotEnvConfig {
  baseUrl: string;
  apiKey: string;
  workbook: string;
  configured: boolean;
}

interface SyncMetaPayload {
  version: 1;
  syncedAt: string;
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
}

export function resolveGlennBotConfig(
  env: Record<string, string | undefined> = process.env
): GlennBotEnvConfig {
  const rawBase = (env.GLENNBOT_API_BASE_URL || DEFAULT_GLENNBOT_BASE_URL).trim();
  let baseUrl = DEFAULT_GLENNBOT_BASE_URL;
  try {
    const parsed = new URL(rawBase);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      baseUrl = parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    baseUrl = DEFAULT_GLENNBOT_BASE_URL;
  }

  const apiKey = (env.GLENNBOT_API_KEY || '').trim();
  const workbook = (env.GLENNBOT_JOBS_WORKBOOK || DEFAULT_GLENNBOT_WORKBOOK).trim() || DEFAULT_GLENNBOT_WORKBOOK;

  return {
    baseUrl,
    apiKey,
    workbook,
    configured: Boolean(apiKey && apiKey !== 'MY_GLENNBOT_API_KEY'),
  };
}

export function sanitizeGlennBotError(message: string): string {
  return message.replace(/gb_live_[A-Za-z0-9._-]+/g, 'gb_live_••••[redacted]');
}

export function colIndexToLetter(index: number): string {
  let n = index + 1;
  let result = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

export function colLetterToIndex(letters: string): number {
  let col = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i++) {
    col = col * 26 + (upper.charCodeAt(i) - 64);
  }
  return col - 1;
}

export function parseCellCoord(coord: string): { row: number; col: number } | null {
  const match = coord.trim().toUpperCase().match(/^([A-Z]+)(\d+)$/);
  if (!match) return null;
  const row = Number(match[2]);
  if (!Number.isFinite(row) || row < 1) return null;
  return { row, col: colLetterToIndex(match[1]) };
}

function cellValueToString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return '';
}

function clampCellText(text: string): string {
  if (text.length <= EXCEL_SAFE_CELL_MAX) return text;
  return `${text.slice(0, EXCEL_SAFE_CELL_MAX - 1)}…`;
}

export function sheetSummaryToMatrix(sheet: GlennBotSheetSummary): {
  matrix: string[][];
  occupiedCoords: string[];
  maxRow: number;
} {
  const occupiedCoords: string[] = [];

  if (sheet.cells && typeof sheet.cells === 'object' && !Array.isArray(sheet.cells)) {
    const entries = Object.entries(sheet.cells);
    if (entries.length > 0) {
      let maxRow = 0;
      let maxCol = 0;
      const parsedCells: Array<{ row: number; col: number; value: string }> = [];

      for (const [coord, rawVal] of entries) {
        const parsed = parseCellCoord(coord);
        if (!parsed) continue;
        const strVal = cellValueToString(rawVal);
        occupiedCoords.push(coord.toUpperCase());
        if (strVal !== '') {
          if (parsed.row > maxRow) maxRow = parsed.row;
          if (parsed.col > maxCol) maxCol = parsed.col;
          parsedCells.push({ row: parsed.row, col: parsed.col, value: strVal });
        }
      }

      if (maxRow === 0) {
        return { matrix: [], occupiedCoords, maxRow: 0 };
      }

      const matrix: string[][] = Array.from({ length: maxRow }, () =>
        Array.from({ length: maxCol + 1 }, () => '')
      );

      for (const cell of parsedCells) {
        matrix[cell.row - 1][cell.col] = cell.value;
      }

      return { matrix, occupiedCoords, maxRow };
    }
  }

  if (Array.isArray(sheet.rows) && sheet.rows.length > 0) {
    const firstRow = sheet.rows[0];
    if (Array.isArray(firstRow)) {
      const matrix = (sheet.rows as unknown[][]).map((row) =>
        Array.isArray(row) ? row.map((v) => cellValueToString(v)) : []
      );
      if (Array.isArray(sheet.headers_row_1) && sheet.headers_row_1.length > 0) {
        const firstJoined = matrix[0]?.map((s) => s.trim().toLowerCase()).join('|') ?? '';
        const headerJoined = sheet.headers_row_1
          .map((s) => cellValueToString(s).trim().toLowerCase())
          .join('|');
        if (firstJoined !== headerJoined) {
          matrix.unshift(sheet.headers_row_1.map((h) => cellValueToString(h)));
        }
      }
      return { matrix, occupiedCoords, maxRow: matrix.length };
    }

    if (firstRow && typeof firstRow === 'object') {
      const headers = Array.isArray(sheet.headers_row_1) && sheet.headers_row_1.length > 0
        ? sheet.headers_row_1.map((h) => cellValueToString(h))
        : Object.keys(firstRow as Record<string, unknown>);

      const matrix: string[][] = [headers];
      for (const rawObj of sheet.rows) {
        if (!rawObj || typeof rawObj !== 'object' || Array.isArray(rawObj)) continue;
        const rec = rawObj as Record<string, unknown>;
        matrix.push(headers.map((h) => cellValueToString(rec[h])));
      }
      return { matrix, occupiedCoords, maxRow: matrix.length };
    }
  }

  return { matrix: [], occupiedCoords, maxRow: 0 };
}

export function encodeSyncMetaCells(
  payload: SyncMetaPayload,
  previousOccupiedCoords: string[] = []
): Record<string, string> {
  const json = JSON.stringify(payload);
  const cells: Record<string, string> = {};

  let chunkCount = 0;
  for (let offset = 0; offset < json.length; offset += SYNC_META_CHUNK_SIZE) {
    chunkCount += 1;
    cells[`A${chunkCount}`] = json.slice(offset, offset + SYNC_META_CHUNK_SIZE);
  }
  if (chunkCount === 0) {
    chunkCount = 1;
    cells.A1 = '{}';
  }

  let prevMaxRow = chunkCount;
  for (const coord of previousOccupiedCoords) {
    const upper = coord.toUpperCase();
    const parsed = parseCellCoord(upper);
    if (parsed && parsed.row > prevMaxRow) {
      prevMaxRow = parsed.row;
    }
    if (!(upper in cells)) {
      cells[upper] = '';
    }
  }

  // Always clear a buffer of trailing rows in column A so stale JSON chunks never corrupt parses
  const clearEndRow = Math.max(prevMaxRow, chunkCount) + 5;
  for (let r = chunkCount + 1; r <= clearEndRow; r++) {
    cells[`A${r}`] = '';
  }

  return cells;
}

export function decodeSyncMetaSheet(sheet: GlennBotSheetSummary): {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
} | null {
  const { matrix } = sheetSummaryToMatrix(sheet);
  if (matrix.length === 0) return null;

  const chunks: string[] = [];
  for (const row of matrix) {
    const cellA = row[0] ?? '';
    if (!cellA) break;
    chunks.push(cellA);
  }

  if (chunks.length === 0) return null;
  const combined = chunks.join('');

  try {
    const parsed = JSON.parse(combined) as Partial<SyncMetaPayload>;
    if (!parsed || !Array.isArray(parsed.jobs)) return null;

    const cleanJobs: JobRow[] = [];
    for (const raw of parsed.jobs) {
      if (!raw || typeof raw !== 'object') continue;
      if (typeof raw.title !== 'string' || !raw.title.trim()) continue;
      const safeUrl = sanitizeExternalUrl(raw.url) || '';
      cleanJobs.push({
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id : makeStableJobId(raw.title, safeUrl),
        title: raw.title.trim(),
        description: typeof raw.description === 'string' ? raw.description : '',
        url: safeUrl,
        budget: typeof raw.budget === 'string' ? raw.budget : '',
        clientNotes: typeof raw.clientNotes === 'string' ? raw.clientNotes : '',
        status: normalizeStatus(raw.status, Boolean(raw.analysis)),
        createdAt: typeof raw.createdAt === 'string' && raw.createdAt ? raw.createdAt : new Date().toISOString(),
        analysis: raw.analysis,
        errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : undefined,
      });
    }

    const validIds = new Set(cleanJobs.map((j) => j.id));
    let cleanRanking: PriorityRankingResult | null = null;
    if (parsed.ranking && typeof parsed.ranking === 'object' && Array.isArray(parsed.ranking.rankedJobs)) {
      const deletedIds = new Set(
        parsed.ranking.rankedJobs.map((r) => r.jobId).filter((id) => !validIds.has(id))
      );
      cleanRanking =
        deletedIds.size > 0
          ? pruneRankingForDeletedJobs(parsed.ranking, deletedIds)
          : parsed.ranking.rankedJobs.length > 0
            ? parsed.ranking
            : null;
    }

    return { jobs: cleanJobs, ranking: cleanRanking };
  } catch {
    return null;
  }
}

const FUNNEL_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  'Applied',
  'Viewed',
  'Interviewing',
  'Won',
  'Ghosted',
  'Skipped',
]);

function parseExplicitStatus(raw: unknown): JobStatus | undefined {
  if (typeof raw !== 'string') return undefined;
  const lower = raw.trim().toLowerCase();
  if (!lower) return undefined;
  if (lower === 'applied') return 'Applied';
  if (lower === 'viewed') return 'Viewed';
  if (lower === 'interviewing' || lower === 'interview') return 'Interviewing';
  if (lower === 'won' || lower === 'hired') return 'Won';
  if (lower === 'ghosted' || lower === 'no response') return 'Ghosted';
  if (lower === 'skipped' || lower === 'skip') return 'Skipped';
  if (lower === 'analyzed') return 'Analyzed';
  if (lower === 'pending') return 'Pending';
  return undefined;
}

function normalizeStatus(raw: unknown, hasAnalysis: boolean): JobStatus {
  const parsed = parseExplicitStatus(raw);
  if (parsed) return parsed;
  return hasAnalysis ? 'Analyzed' : 'Pending';
}

function hasCompletedAnalysis(analysis?: JobAnalysis): boolean {
  return Boolean(analysis?.verdict) && Boolean(analysis?.analyzedAt);
}

function healMetaJobStatus(job: JobRow): JobRow {
  if (
    (job.status === 'Pending' || job.status === 'Analyzing...') &&
    hasCompletedAnalysis(job.analysis)
  ) {
    return { ...job, status: 'Analyzed' };
  }
  return job;
}

interface ParsedPlainJobRow {
  job: JobRow;
  hasExplicitStatusCell: boolean;
  explicitStatus?: JobStatus;
}

function resolveMergedJobStatus(
  plainRow: ParsedPlainJobRow,
  matchedMeta: JobRow,
  mergedAnalysis?: JobAnalysis
): JobStatus {
  // 1. Honor explicit funnel statuses edited directly in Sheet1
  if (
    plainRow.hasExplicitStatusCell &&
    plainRow.explicitStatus &&
    FUNNEL_STATUSES.has(plainRow.explicitStatus)
  ) {
    return plainRow.explicitStatus;
  }

  // 2. Preserve existing funnel status or Analyzed status from lossless _SyncMeta
  if (FUNNEL_STATUSES.has(matchedMeta.status) || matchedMeta.status === 'Analyzed') {
    return matchedMeta.status;
  }

  // 3. Honor explicit Analyzed status from Sheet1
  if (plainRow.hasExplicitStatusCell && plainRow.explicitStatus === 'Analyzed') {
    return 'Analyzed';
  }

  // 4. Auto-heal rows that already have a completed analysis object but were stuck in Pending
  //    from an earlier sync bug so users never re-burn Gemini API quota on reload.
  if (hasCompletedAnalysis(mergedAnalysis)) {
    return 'Analyzed';
  }

  // 5. Fallback for genuinely unanalyzed rows
  if (plainRow.hasExplicitStatusCell && plainRow.explicitStatus) {
    return plainRow.explicitStatus;
  }
  return matchedMeta.status || 'Pending';
}

function makeStableJobId(title: string, url: string, idx = 0): string {
  const base = `${url || title}|${idx}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 36);
  return `gb-${base || 'job'}-${Date.now().toString(36)}-${idx}`;
}

interface ColumnMap {
  title: number;
  description: number;
  url: number;
  budget: number;
  clientNotes: number;
  status: number;
  verdict: number;
  overallScore: number;
  techFit: number;
  winProb: number;
  connectsROI: number;
  scopeClarity: number;
  executiveSummary: number;
  tailoredProposal: number;
  rowId: number;
  familiarityScore: number;
}

function detectHeaderColumnMap(headerRow: string[]): ColumnMap | null {
  const norm = headerRow.map((cell) => cell.trim().toLowerCase().replace(/\s+/g, ' '));

  const findCol = (patterns: RegExp[]): number => {
    for (const pat of patterns) {
      const idx = norm.findIndex((h) => pat.test(h));
      if (idx !== -1) return idx;
    }
    return -1;
  };

  const map: ColumnMap = {
    title: findCol([/^job\s*title$/, /^title$/, /^role$/, /^position$/, /^job\s*name$/, /^name$/]),
    description: findCol([
      /^job\s*description/,
      /^description/,
      /^requirements?$/,
      /^job\s*details?$/,
      /^details?$/,
      /^posting$/,
    ]),
    url: findCol([/^job\s*url$/, /^upwork\s*url$/, /^url$/, /^link$/, /^upwork\s*link$/]),
    budget: findCol([/^budget/, /^rate$/, /^price$/, /^pay$/]),
    clientNotes: findCol([/^client\s*notes?$/, /^client\s*info$/, /^notes?$/, /^client$/]),
    status: findCol([/^status$/]),
    verdict: findCol([/^verdict$/, /^fit\s*verdict$/]),
    overallScore: findCol([/^overall\s*score$/, /^overall$/, /^score$/]),
    techFit: findCol([/^tech(?:nical)?\s*fit$/]),
    winProb: findCol([/^win\s*prob(?:ability)?$/]),
    connectsROI: findCol([/^connects?\s*roi$/]),
    scopeClarity: findCol([/^scope\s*clarity$/]),
    executiveSummary: findCol([/^executive\s*summary$/, /^summary$/]),
    tailoredProposal: findCol([/^tailored\s*proposal$/, /^proposal$/]),
    rowId: findCol([/^row\s*id$/, /^job\s*id$/, /^id$/]),
    familiarityScore: findCol([/^familiarity(?:\s*score)?$/, /^stack\s*familiarity$/]),
  };

  const matchedHeaderCount = Object.values(map).filter((v) => v !== -1).length;
  if (matchedHeaderCount === 0) {
    return null;
  }
  return map;
}

function parsePlainJobsSheetWithMeta(sheet: GlennBotSheetSummary): ParsedPlainJobRow[] {
  const { matrix } = sheetSummaryToMatrix(sheet);
  if (matrix.length === 0) return [];

  const detectedMap = detectHeaderColumnMap(matrix[0]);
  const startRow = detectedMap ? 1 : 0;
  const cols: ColumnMap = detectedMap ?? {
    title: 0,
    description: 1,
    url: 2,
    budget: 3,
    clientNotes: 4,
    status: -1,
    verdict: -1,
    overallScore: -1,
    techFit: -1,
    winProb: -1,
    connectsROI: -1,
    scopeClarity: -1,
    executiveSummary: -1,
    tailoredProposal: -1,
    rowId: -1,
    familiarityScore: -1,
  };

  const rows: ParsedPlainJobRow[] = [];

  for (let r = startRow; r < matrix.length; r++) {
    const row = matrix[r];
    const read = (idx: number): string => (idx >= 0 && idx < row.length ? row[idx].trim() : '');

    const title = read(cols.title);
    const description = read(cols.description);
    const rawUrl = read(cols.url);

    // Skip completely empty rows
    if (!title && !description && !rawUrl) continue;

    const safeUrl = sanitizeExternalUrl(rawUrl) || '';
    const finalTitle = title || (description ? description.slice(0, 80) : safeUrl || `Job Row ${r + 1}`);
    const budget = read(cols.budget);
    const clientNotes = read(cols.clientNotes);
    const rowId = read(cols.rowId) || makeStableJobId(finalTitle, safeUrl, r);

    const verdictStr = read(cols.verdict);
    const scoreStr = read(cols.overallScore);
    const famStr = read(cols.familiarityScore);
    const execSummary = read(cols.executiveSummary);
    const proposal = read(cols.tailoredProposal);

    let analysis: JobAnalysis | undefined;
    if (verdictStr || scoreStr) {
      const score = clampScore(scoreStr);
      const parsedFam = famStr ? clampScore(famStr.replace(/%$/, '')) : undefined;
      analysis = {
        verdict: normalizeVerdict(verdictStr),
        overallScore: score,
        subScores: {
          technicalFit: clampScore(read(cols.techFit) || score),
          winProbability: clampScore(read(cols.winProb) || score),
          connectsROI: clampScore(read(cols.connectsROI) || score),
          scopeClarity: clampScore(read(cols.scopeClarity) || score),
        },
        ...(parsedFam !== undefined ? { familiarityScore: parsedFam } : {}),
        executiveSummary: execSummary || 'Loaded from GlennBot Jobs.xlsx.',
        matchedProof: [],
        gapsAndTraps: [],
        redFlags: [],
        implementationBlueprint: [],
        bidStrategy: {
          suggestedRateOrPrice: budget || 'Confirm scope before quoting',
          connectsRecommendation: 'Review audit details',
          clarifyingQuestions: [],
        },
        tailoredProposal: proposal,
        analyzedAt: new Date().toISOString(),
        modelUsed: 'gemini-2.5-pro',
      };
    }

    const rawStatusCell = read(cols.status);
    const explicitStatus = parseExplicitStatus(rawStatusCell);
    const hasExplicitStatusCell = rawStatusCell.length > 0 && explicitStatus !== undefined;

    rows.push({
      hasExplicitStatusCell,
      explicitStatus,
      job: {
        id: rowId,
        title: finalTitle,
        description,
        url: safeUrl,
        budget,
        clientNotes,
        status: normalizeStatus(rawStatusCell, Boolean(analysis)),
        createdAt: new Date().toISOString(),
        analysis,
      },
    });
  }

  return rows;
}

export function parsePlainJobsSheet(sheet: GlennBotSheetSummary): JobRow[] {
  return parsePlainJobsSheetWithMeta(sheet).map((entry) => entry.job);
}

function parsePriorityRankingSheet(
  sheet: GlennBotSheetSummary,
  jobs: JobRow[]
): PriorityRankingResult | null {
  const { matrix } = sheetSummaryToMatrix(sheet);
  if (matrix.length < 2) return null;

  const headers = matrix[0].map((h) => h.trim().toLowerCase());
  const colRank = headers.findIndex((h) => h === 'rank' || h === '#');
  const colTier = headers.findIndex((h) => h.includes('tier'));
  const colTitle = headers.findIndex((h) => h.includes('title'));
  const colUrl = headers.findIndex((h) => h.includes('url') || h.includes('link'));
  const colRationale = headers.findIndex((h) => h.includes('rationale'));
  const colAction = headers.findIndex((h) => h.includes('action'));
  const colLeverage = headers.findIndex((h) => h.includes('leverage'));

  if (colTitle === -1 && colUrl === -1) return null;

  const byUrl = new Map<string, JobRow>();
  const byTitle = new Map<string, JobRow>();
  for (const job of jobs) {
    const id = normalizeJobIdentity(job);
    if (id.urlKey) byUrl.set(id.urlKey, job);
    if (id.titleKey) byTitle.set(id.titleKey, job);
  }

  const rankedJobs: PriorityRankedItem[] = [];
  const seenIds = new Set<string>();

  for (let r = 1; r < matrix.length; r++) {
    const row = matrix[r];
    const read = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');
    const title = read(colTitle);
    const url = read(colUrl);
    if (!title && !url) continue;

    const identity = normalizeJobIdentity({ title, url });
    const matchedJob =
      (identity.urlKey ? byUrl.get(identity.urlKey) : undefined) ??
      (identity.titleKey ? byTitle.get(identity.titleKey) : undefined);

    if (!matchedJob || seenIds.has(matchedJob.id)) continue;
    seenIds.add(matchedJob.id);

    const parsedRank = Number(read(colRank));
    rankedJobs.push({
      jobId: matchedJob.id,
      rank: Number.isFinite(parsedRank) && parsedRank > 0 ? Math.round(parsedRank) : rankedJobs.length + 1,
      tier: normalizePriorityTier(read(colTier)),
      headToHeadRationale: read(colRationale) || 'Synced from GlennBot Priority Ranking sheet.',
      connectsAction: read(colAction) || 'Review before applying',
      keyLeveragePoint: read(colLeverage) || 'Portfolio alignment',
    });
  }

  if (rankedJobs.length === 0) return null;

  rankedJobs.sort((a, b) => a.rank - b.rank);
  const renumbered = rankedJobs.map((item, idx) => ({ ...item, rank: idx + 1 }));
  const recommendedCount = renumbered.filter(
    (i) => i.tier === 'P1 — APPLY FIRST (Must Bid)' || i.tier === 'P2 — STRONG BACKUP'
  ).length;

  return {
    generatedAt: new Date().toISOString(),
    modelUsed: 'gemini-2.5-pro',
    connectsAllocationPlan: {
      recommendedApplyCount: recommendedCount,
      totalEvaluated: renumbered.length,
      estimatedConnectsStrategy: `Loaded ${renumbered.length} ranked jobs from GlennBot Jobs.xlsx.`,
      executiveOverview: 'Restored from Priority Ranking sheet in GlennBot Automations.',
    },
    rankedJobs: renumbered,
  };
}

/**
 * Intelligently parses a GlennBot Jobs.xlsx workbook in priority order:
 * 1. Restores lossless JobRow[] & PriorityRankingResult from _SyncMeta / _UpworkSyncState when available.
 * 2. Reads human-readable rows from Sheet1 / Job Analyses / first sheet (including raw rows pasted directly in GlennBot).
 * 3. Smoothly merges & deduplicates so manual edits and new rows from GlennBot appear immediately without losing rich AI audits.
 */
export function parseGlennBotWorkbook(workbook: GlennBotWorkbook): {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
} {
  const sheets = Array.isArray(workbook.sheet_summaries) ? workbook.sheet_summaries : [];
  if (sheets.length === 0) {
    return { jobs: [], ranking: null };
  }

  const findSheetByNames = (names: string[]): GlennBotSheetSummary | undefined => {
    const lowerSet = new Set(names.map((n) => n.toLowerCase()));
    return sheets.find((s) => lowerSet.has((s.name || '').trim().toLowerCase()));
  };

  // 1. Lossless JSON state (_SyncMeta or _UpworkSyncState)
  const metaSheet = findSheetByNames([SHEET_SYNC_META, '_UpworkSyncState']);
  const metaState = metaSheet ? decodeSyncMetaSheet(metaSheet) : null;

  // 2. Human-readable job sheets (Sheet1, Job Analyses, Jobs, or first non-meta/non-ranking sheet)
  const candidatePlainSheets: GlennBotSheetSummary[] = [];
  const namedJobsSheet = findSheetByNames(['Job Analyses', SHEET_JOBS, 'Jobs']);
  if (namedJobsSheet) {
    candidatePlainSheets.push(namedJobsSheet);
  }
  const firstDataSheet = sheets.find((s) => {
    const lower = (s.name || '').trim().toLowerCase();
    return (
      lower !== SHEET_SYNC_META.toLowerCase() &&
      lower !== '_upworksyncstate' &&
      lower !== SHEET_RANKING.toLowerCase()
    );
  });
  if (firstDataSheet && !candidatePlainSheets.includes(firstDataSheet)) {
    candidatePlainSheets.push(firstDataSheet);
  }

  const plainRows: ParsedPlainJobRow[] = [];
  for (const sheet of candidatePlainSheets) {
    plainRows.push(...parsePlainJobsSheetWithMeta(sheet));
  }

  // 3. Reconcile & merge deduplicated jobs
  let mergedJobs: JobRow[] = [];

  if (metaState && metaState.jobs.length > 0) {
    const metaById = new Map<string, JobRow>();
    const metaByUrl = new Map<string, JobRow>();
    const metaByTitle = new Map<string, JobRow>();

    for (const mj of metaState.jobs) {
      metaById.set(mj.id, mj);
      const id = normalizeJobIdentity(mj);
      if (id.urlKey) metaByUrl.set(id.urlKey, mj);
      if (id.titleKey) metaByTitle.set(id.titleKey, mj);
    }

    const usedMetaIds = new Set<string>();
    const seenUrls = new Set<string>();
    const seenTitles = new Set<string>();

    const registerSeen = (job: JobRow) => {
      const id = normalizeJobIdentity(job);
      if (id.urlKey) seenUrls.add(id.urlKey);
      if (id.titleKey) seenTitles.add(id.titleKey);
    };

    const isAlreadySeen = (job: JobRow): boolean => {
      const id = normalizeJobIdentity(job);
      if (id.urlKey && seenUrls.has(id.urlKey)) return true;
      if (!id.urlKey && id.titleKey && seenTitles.has(id.titleKey)) return true;
      return false;
    };

    if (plainRows.length > 0) {
      // Preserve order of Sheet1 so manual additions/edits in GlennBot reflect smoothly
      for (const plainEntry of plainRows) {
        const prow = plainEntry.job;
        const pid = normalizeJobIdentity(prow);
        const matchedMeta =
          metaById.get(prow.id) ??
          (pid.urlKey ? metaByUrl.get(pid.urlKey) : undefined) ??
          (pid.titleKey ? metaByTitle.get(pid.titleKey) : undefined);

        if (matchedMeta) {
          if (usedMetaIds.has(matchedMeta.id)) continue;
          usedMetaIds.add(matchedMeta.id);
          const mergedAnalysis = matchedMeta.analysis ?? prow.analysis;
          const merged: JobRow = {
            ...matchedMeta,
            title: prow.title || matchedMeta.title,
            description: prow.description || matchedMeta.description,
            url: prow.url || matchedMeta.url,
            budget: prow.budget || matchedMeta.budget,
            clientNotes: prow.clientNotes || matchedMeta.clientNotes,
            analysis: mergedAnalysis,
            status: resolveMergedJobStatus(plainEntry, matchedMeta, mergedAnalysis),
          };
          registerSeen(merged);
          mergedJobs.push(merged);
        } else {
          // Brand new row manually pasted directly inside GlennBot's Spreadsheet editor!
          if (isAlreadySeen(prow)) continue;
          registerSeen(prow);
          mergedJobs.push(prow);
        }
      }

      // Append any remaining meta jobs if Sheet1 was partially populated (e.g. different tab edited)
      for (const mj of metaState.jobs) {
        if (usedMetaIds.has(mj.id)) continue;
        if (isAlreadySeen(mj)) continue;
        const healed = healMetaJobStatus(mj);
        registerSeen(healed);
        mergedJobs.push(healed);
      }
    } else {
      mergedJobs = metaState.jobs.map(healMetaJobStatus);
    }
  } else {
    // No _SyncMeta yet — deduplicate plain rows from Sheet1 / Job Analyses
    const seenUrls = new Set<string>();
    const seenTitles = new Set<string>();
    for (const plainEntry of plainRows) {
      const prow = plainEntry.job;
      const id = normalizeJobIdentity(prow);
      const dup = id.urlKey
        ? seenUrls.has(id.urlKey)
        : Boolean(id.titleKey && seenTitles.has(id.titleKey));
      if (dup) continue;
      if (id.urlKey) seenUrls.add(id.urlKey);
      if (id.titleKey) seenTitles.add(id.titleKey);
      mergedJobs.push(prow);
    }
  }

  // 4. Priority ranking: prefer lossless _SyncMeta ranking, else parse Priority Ranking sheet
  let ranking: PriorityRankingResult | null = metaState?.ranking ?? null;
  if (!ranking) {
    const rankingSheet = findSheetByNames([SHEET_RANKING]);
    if (rankingSheet) {
      ranking = parsePriorityRankingSheet(rankingSheet, mergedJobs);
    }
  }

  if (ranking) {
    const validIds = new Set(mergedJobs.map((j) => j.id));
    const missing = new Set(
      ranking.rankedJobs.map((r) => r.jobId).filter((id) => !validIds.has(id))
    );
    if (missing.size > 0) {
      ranking = pruneRankingForDeletedJobs(ranking, missing);
    }
  }

  return { jobs: mergedJobs, ranking };
}

function buildMatrixCellsWithClearing(
  rows: string[][],
  colCount: number,
  previousSheet?: GlennBotSheetSummary
): Record<string, string> {
  const cells: Record<string, string> = {};

  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let c = 0; c < colCount; c++) {
      const coord = `${colIndexToLetter(c)}${r + 1}`;
      cells[coord] = clampCellText(row[c] ?? '');
    }
  }

  const prev = previousSheet ? sheetSummaryToMatrix(previousSheet) : { occupiedCoords: [], maxRow: 0 };

  // Explicitly clear EVERY previously occupied coordinate that is no longer written
  for (const coord of prev.occupiedCoords) {
    const upper = coord.toUpperCase();
    if (!(upper in cells)) {
      cells[upper] = '';
    }
  }

  // Also clear rows up to max(prev.maxRow, rows.length) + 5 across all columns so deleted rows truly disappear
  const clearEndRow = Math.max(prev.maxRow, rows.length) + 5;
  for (let r = rows.length + 1; r <= clearEndRow; r++) {
    for (let c = 0; c < colCount; c++) {
      const coord = `${colIndexToLetter(c)}${r}`;
      if (!(coord in cells)) {
        cells[coord] = '';
      }
    }
  }

  return cells;
}

export function buildSyncSheetPayloads(params: {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
  syncedAt: string;
  existingWorkbook?: GlennBotWorkbook | null;
}): Array<{ sheet_name: string; cells: Record<string, string> }> {
  const { jobs, ranking, syncedAt, existingWorkbook } = params;
  const existingSheets = existingWorkbook?.sheet_summaries ?? [];
  const findExisting = (name: string) =>
    existingSheets.find((s) => (s.name || '').trim().toLowerCase() === name.toLowerCase());

  const rankByJobId = new Map((ranking?.rankedJobs ?? []).map((r) => [r.jobId, r]));

  // 1. Sheet1 — human-readable full Jobs.xlsx table
  const sheet1Rows: string[][] = [
    [...SHEET1_HEADERS],
    ...jobs.map((job) => {
      const a = job.analysis;
      const r = rankByJobId.get(job.id);
      return [
        job.title,
        job.description,
        job.url,
        job.budget,
        job.clientNotes,
        a?.verdict ?? '',
        a ? String(a.overallScore) : '',
        a ? String(a.subScores.technicalFit) : '',
        a ? String(a.subScores.winProbability) : '',
        a ? String(a.subScores.connectsROI) : '',
        a ? String(a.subScores.scopeClarity) : '',
        job.status,
        r ? String(r.rank) : '',
        r?.tier ?? '',
        a?.executiveSummary ?? '',
        a?.tailoredProposal ?? '',
        job.id,
        typeof a?.familiarityScore === 'number' ? String(a.familiarityScore) : '',
        formatUnfamiliarToolsCell(a),
      ];
    }),
  ];

  // 2. Priority Ranking sheet
  const jobMap = new Map(jobs.map((j) => [j.id, j]));
  const sortedRanked = [...(ranking?.rankedJobs ?? [])]
    .filter((item) => jobMap.has(item.jobId))
    .sort((a, b) => a.rank - b.rank);

  const rankingRows: string[][] = [
    [...RANKING_HEADERS],
    ...sortedRanked.map((item) => {
      const job = jobMap.get(item.jobId)!;
      return [
        String(item.rank),
        item.tier,
        job.title,
        job.url,
        job.analysis ? String(job.analysis.overallScore) : '',
        item.headToHeadRationale,
        item.connectsAction,
        item.keyLeveragePoint,
        job.status,
      ];
    }),
  ];

  // 3. _SyncMeta — lossless chunked JSON snapshot
  const existingMeta = findExisting(SHEET_SYNC_META);
  const existingMetaOccupied = existingMeta ? sheetSummaryToMatrix(existingMeta).occupiedCoords : [];
  const syncMetaCells = encodeSyncMetaCells(
    {
      version: 1,
      syncedAt,
      jobs,
      ranking,
    },
    existingMetaOccupied
  );

  return [
    {
      sheet_name: SHEET_JOBS,
      cells: buildMatrixCellsWithClearing(sheet1Rows, SHEET1_HEADERS.length, findExisting(SHEET_JOBS)),
    },
    {
      sheet_name: SHEET_RANKING,
      cells: buildMatrixCellsWithClearing(
        rankingRows,
        RANKING_HEADERS.length,
        findExisting(SHEET_RANKING)
      ),
    },
    {
      sheet_name: SHEET_SYNC_META,
      cells: syncMetaCells,
    },
  ];
}

async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGlennBotWorkbookFromApi(
  config: GlennBotEnvConfig,
  syncGdrive: boolean
): Promise<GlennBotWorkbook | null> {
  const url = `${config.baseUrl}/api/v1/spreadsheets?workbook_id=${encodeURIComponent(
    config.workbook
  )}&sync_gdrive=${syncGdrive ? 'true' : 'false'}`;

  const response = await fetchWithTimeout(url, {
    method: 'GET',
    headers: {
      'X-API-Key': config.apiKey,
      Accept: 'application/json',
    },
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(
      sanitizeGlennBotError(
        `GlennBot API returned HTTP ${response.status}${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`
      )
    );
  }

  const data = (await response.json()) as GlennBotListResponse;
  const workbooks = Array.isArray(data.workbooks) ? data.workbooks : [];
  if (workbooks.length === 0) {
    return null;
  }

  // Prefer exact filename/id match when multiple workbooks are returned
  const targetLower = config.workbook.toLowerCase();
  const exact = workbooks.find(
    (wb) =>
      wb.title?.toLowerCase() === targetLower ||
      wb.workbook_id?.toLowerCase() === targetLower ||
      wb.file_id?.toLowerCase() === targetLower
  );

  return exact ?? workbooks[0];
}

export async function loadJobsFromGlennBot(
  options?: { syncGdrive?: boolean; env?: Record<string, string | undefined> }
): Promise<GlennBotJobsLoadResponse> {
  const config = resolveGlennBotConfig(options?.env ?? process.env);
  if (!config.configured) {
    return {
      connected: false,
      jobs: [],
      ranking: null,
      message: 'GLENNBOT_API_KEY not configured on server.',
    };
  }

  const syncGdrive = options?.syncGdrive !== false;
  const workbook = await fetchGlennBotWorkbookFromApi(config, syncGdrive);
  const syncedAt = new Date().toISOString();

  if (!workbook) {
    return {
      connected: true,
      workbookTitle: config.workbook,
      jobs: [],
      ranking: null,
      syncedAt,
      message: `Workbook "${config.workbook}" is empty or not created yet in GlennBot Files Vault.`,
    };
  }

  const { jobs, ranking } = parseGlennBotWorkbook(workbook);
  return {
    connected: true,
    workbookTitle: workbook.title || config.workbook,
    fileId: workbook.file_id || workbook.workbook_id || workbook.gdrive_file_id,
    jobs,
    ranking,
    syncedAt,
  };
}

export async function syncJobsToGlennBot(params: {
  jobs: JobRow[];
  ranking: PriorityRankingResult | null;
  env?: Record<string, string | undefined>;
}): Promise<GlennBotSyncResponse> {
  const config = resolveGlennBotConfig(params.env ?? process.env);
  if (!config.configured) {
    return {
      ok: false,
      message: 'GLENNBOT_API_KEY not configured on server.',
    };
  }

  const syncedAt = new Date().toISOString();

  // Fetch current workbook metadata so we know all occupied coordinates to clear deleted rows
  let existingWorkbook: GlennBotWorkbook | null = null;
  try {
    existingWorkbook = await fetchGlennBotWorkbookFromApi(config, false);
  } catch {
    // Proceed with default clearing buffer if pre-read fails transiently
    existingWorkbook = null;
  }

  const sheetPayloads = buildSyncSheetPayloads({
    jobs: params.jobs,
    ranking: params.ranking,
    syncedAt,
    existingWorkbook,
  });

  const targetTitle = existingWorkbook?.title || config.workbook;
  const updateUrl = `${config.baseUrl}/api/v1/spreadsheets/update-cells`;

  for (const sheetPayload of sheetPayloads) {
    const response = await fetchWithTimeout(updateUrl, {
      method: 'POST',
      headers: {
        'X-API-Key': config.apiKey,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        title: targetTitle,
        sheet_name: sheetPayload.sheet_name,
        cells: sheetPayload.cells,
      }),
    });

    if (!response.ok) {
      const bodyText = await response.text().catch(() => '');
      throw new Error(
        sanitizeGlennBotError(
          `Failed updating "${sheetPayload.sheet_name}" in GlennBot (HTTP ${response.status})${
            bodyText ? `: ${bodyText.slice(0, 180)}` : ''
          }`
        )
      );
    }
  }

  return {
    ok: true,
    syncedAt,
    jobCount: params.jobs.length,
  };
}
