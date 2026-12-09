import type {
  CandidateProfile,
  JobAnalysis,
  JobRow,
  PriorityRankingResult,
  ServerModelConfig,
} from '../types/jobs';

export async function fetchServerModelConfig(): Promise<ServerModelConfig> {
  const response = await fetch('/api/config');
  if (!response.ok) {
    throw new Error(`Failed to fetch model config (${response.status})`);
  }
  return (await response.json()) as ServerModelConfig;
}

export async function requestJobAnalysis(params: {
  job: JobRow;
  profile: CandidateProfile;
}): Promise<JobAnalysis> {
  const response = await fetch('/api/analyze-job', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      job: {
        title: params.job.title,
        description: params.job.description,
        url: params.job.url,
        budget: params.job.budget,
        clientNotes: params.job.clientNotes,
      },
      profile: params.profile,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    analysis?: JobAnalysis;
    error?: string;
  };

  if (!response.ok || !data.analysis) {
    throw new Error(data.error || `Analysis failed with status ${response.status}`);
  }

  return data.analysis;
}

export async function requestPriorityRanking(params: {
  jobs: JobRow[];
  profile: CandidateProfile;
}): Promise<PriorityRankingResult> {
  const response = await fetch('/api/rank-jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jobs: params.jobs,
      profile: params.profile,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    ranking?: PriorityRankingResult;
    error?: string;
  };

  if (!response.ok || !data.ranking) {
    throw new Error(data.error || `Priority ranking failed with status ${response.status}`);
  }

  return data.ranking;
}
