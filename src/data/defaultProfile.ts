import type { CandidateProfile, JobRow, PriorityRankingResult } from '../types/jobs';

export interface UpworkStagePreset {
  id: 'stage-1' | 'stage-2' | 'stage-3';
  label: string;
  shortLabel: string;
  upworkStatus: string;
  targetRate: string;
}

export const UPWORK_STAGE_PRESETS: readonly UpworkStagePreset[] = [
  {
    id: 'stage-1',
    label: 'Stage 1: 0 Reviews (First-Win Focus)',
    shortLabel: 'Stage 1: 0 Reviews',
    upworkStatus:
      'New/upgraded Upwork profile (0 completed Upwork contracts yet — prioritize high win-probability jobs where live interactive proof beats legacy Upwork reviews)',
    targetRate: '$20/hr (flexible for strong fixed-price builds or first 2–3 Upwork reviews)',
  },
  {
    id: 'stage-2',
    label: 'Stage 2: 1–3 Reviews (Momentum)',
    shortLabel: 'Stage 2: 1–3 Reviews',
    upworkStatus:
      'Early momentum Upwork profile (1–3 verified 5-star Upwork reviews — convert live interactive proof + initial platform feedback into higher-leverage $500–$2,500 fixed builds and ongoing hourly retainers)',
    targetRate: '$28–$35/hr (or $500–$2,500 fixed-price automation & AI web app builds)',
  },
  {
    id: 'stage-3',
    label: 'Stage 3: Rising Talent / Top Rated',
    shortLabel: 'Stage 3: Rising Talent / Top Rated',
    upworkStatus:
      'Established Rising Talent / Top Rated Upwork specialist (strong JSS & proven live portfolio — selectively target high-ROI production AI systems, custom React/FastAPI dashboards, and retainer engagements while skipping low-margin commodity tasks)',
    targetRate: '$40–$55/hr (or $1,500+ fixed-price production systems & retainers)',
  },
] as const;

export const DEFAULT_PROFILE: CandidateProfile = {
  name: 'Glennard Tasico',
  headline: 'AI & n8n Automation Engineer | Python FastAPI, React, APIs & Custom Dashboards',
  targetRate: '$20/hr (flexible for strong fixed-price builds or first 2–3 Upwork reviews)',
  upworkStatus:
    'New/upgraded Upwork profile (0 completed Upwork contracts yet — prioritize high win-probability jobs where live interactive proof beats legacy Upwork reviews)',
  engineeringBackground:
    'BEng Industrial Engineering with 11+ years in manufacturing operations at Epson Precision — mapping real business processes, writing step-by-step work instructions/SOPs in process-flow format, Kaizen, CAPA, capacity forecasting, eliminating bottlenecks, and building Excel VBA macro efficiency tools — now amplified with AI-assisted full-stack systems & automation engineering (n8n, Python FastAPI, PostgreSQL/pgvector, REST APIs, webhooks, and custom dashboards).',
  coreTechStack:
    'Python, FastAPI, SQLAlchemy, Self-Hosted PostgreSQL + pgvector (HNSW Semantic Search), Hybrid RAG (pgvector cosine embeddings + keyword scoring, zero-hallucination knowledge grounding), Vector Databases & Semantic Search (pgvector), SQLite Failover, React, TypeScript, Vite, JavaScript (ES6+), HTML5, Tailwind CSS, Jinja2, Node.js, Express, n8n (Self-Hosted & Webhook Orchestration), Google Gemini API (single server-side GEMINI_API_KEY with automatic fast model failover & structured JSON outputs), Multilingual / Bilingual AI Auto-Detection (English, Arabic, Spanish, French, Tagalog, etc.), REST APIs (/api/v1), Webhooks, APScheduler, ThreadPoolExecutor & Atomic Deduplication Locks, 3-Tier RBAC (Master Admin + Admin PostgreSQL Inspector, Tenant-Isolated Users, Client Sandbox), HMAC-SHA256 Passcode Auth Gate, Scoped API Keys (X-API-Key / Bearer), Google Drive API v3, openpyxl (2-Way Excel Engine with =SUM/=VLOOKUP/=XLOOKUP/=FILTER), Composio OAuth (Gmail, Google Calendar/Meet, MS Outlook/Teams, Zoom, Google Contacts), IMAP/SMTP, PayPal REST API v2, Zernio Social API & Media Cloud (FB, IG, TikTok, YouTube), Live WhatsApp Business Cloud, Facebook Messenger, Instagram DM, TikTok, Telegram, TextBee SMS, Chunked Media Uploads, Linux Ubuntu VPS DevOps (Hetzner, systemd, Caddy, Nginx, SSL/HTTPS)',
  portfolioUrl: 'https://glennard-tasico.2.29.196.54.sslip.io/upwork#interactive-widgets',
  complianceRule:
    'STRICT Upwork compliance: NEVER include personal email, phone number, WhatsApp, Telegram, or any off-platform contact details in any generated proposal. Always direct clients to message via Upwork and inspect the Upwork-safe live portfolio link.',
  evaluationRubricNotes:
    'Be brutally honest and protective of Connects, maximizing Connects ROI, monthly client win rate, and 100% delivery safety for an Industrial Engineer + AI-Assisted Systems & Automation Builder. SWEET SPOT FOR 100% DELIVERY CONFIDENCE & HIGH MONTHLY WIN RATE: Strongly favor Greenfield builds where I control the architecture cleanly — new n8n workflows, AI chatbots/Hybrid RAG, WhatsApp/Email/Calendar/CRM automations, Excel/Google Sheets 2-way sync, focused $50–$500 bounded prototypes that can grow into long-term retainers, and Operations/Admin/Production/Inventory/Supply Chain process automation (where my 11-year Epson Industrial Engineering SOP & process-mapping moat beats pure coders). DELIVERY-RISK BOUNDARIES (PROTECT CONNECTS): Avoid debugging, auditing, or refactoring large unfamiliar legacy codebases written by other developers, avoid whiteboard/live-coding software interviews, and hard-skip vague lowball "do-everything full-stack" kitchen-sink postings ($5–$50 asking for frontend + backend + DB + AI + n8n + Make with no bounded deliverable), 50+ proposal auctions where 0 Upwork history loses by default, or heavy native iOS/Android / Shopify Liquid tasks outside my core Python/FastAPI/React/Node/n8n/Excel/AI automation strength. Reward jobs where my 6 proven live systems (SYS-01..SYS-04, 13-module GlennBot Automations, and FIT-AI Upwork Fit Engine) directly prove production capability. CRITICAL STACK RULE: RAG, Hybrid RAG, Vector DB / pgvector, Semantic Search, Embeddings, and Knowledge-Base AI Chatbot jobs are ALREADY MASTERED (knownTools) from my live Self-Hosted PostgreSQL + pgvector HNSW Hybrid RAG production stack — NEVER flag RAG, pgvector, vector databases, semantic search, or embeddings as unfamiliar "New Tools". Also strongly reward React/TypeScript + Node.js/Express AI dashboards, structured-output LLM workbenches, and internal web tools (proven directly by FIT-AI), self-hosting n8n or Python/Node apps on Linux VPS (Hetzner/DigitalOcean/AWS with Caddy/Nginx/systemd), calendar & meeting booking automations (Google Meet, Outlook/Teams, Zoom), Live WhatsApp Business Cloud / Messenger / IG DM / Telegram / SMS chatbots, Excel/Google Sheets formula & 2-way sync pipelines, internal admin dashboards with 3-Tier RBAC/scoped API keys/Admin PostgreSQL Inspector, cross-platform social analytics/publishing, or webhook deduplication & reliability fixes.',
  liveSystems: [
    {
      id: 'sys-01',
      code: 'SYS-01',
      name: 'AI Content & Omnichannel Social Scheduler',
      summary:
        'FastAPI + Google Gemini API (single server-side GEMINI_API_KEY with automatic fast model failover) + Zernio Social API & Media Cloud + APScheduler publishing pipeline across Facebook, Instagram, TikTok, and YouTube.',
      stack:
        'Python, FastAPI, Google Gemini API (automatic fast model failover), Zernio Social API & Media Cloud, APScheduler, Self-Hosted PostgreSQL',
      proofImpact: '85% faster omnichannel publishing with scheduled background dispatch',
    },
    {
      id: 'sys-02',
      code: 'SYS-02',
      name: '24/7 Omnichannel Inbox & Hybrid RAG AI Auto-Responder',
      summary:
        'n8n + Self-Hosted PostgreSQL + pgvector (HNSW Semantic Search) FIFO queue & Hybrid RAG (pgvector cosine embeddings + keyword scoring, zero-hallucination knowledge grounding) + Google Gemini API with built-in automatic multilingual/bilingual language detection and response (English, Arabic, Spanish, Tagalog, Taglish, etc.) + Google Drive 2-Way Excel (Script.xlsx / Conversations.xlsx) across Live WhatsApp Business Cloud, Facebook Messenger, Instagram DM, TikTok, Telegram, TextBee SMS, and Gmail.',
      stack:
        'n8n, Self-Hosted PostgreSQL + pgvector (HNSW Semantic Search), Hybrid RAG, Google Gemini API (Multilingual/Bilingual AI), Live WhatsApp Business Cloud, Messenger, IG DM, TikTok, Telegram, TextBee SMS, Google Drive API, openpyxl',
      proofImpact:
        'Continuous 24/7 zero-hallucination Hybrid RAG customer triage synced live to Excel workbooks',
    },
    {
      id: 'sys-03',
      code: 'SYS-03',
      name: 'CRM Contact Hub & Automated Batch Email Engine',
      summary:
        'Google Contacts OAuth / Apollo CSV parser + dynamic [[Attribute]] templates + Gmail/Outlook OAuth + n8n batch dispatch.',
      stack: 'FastAPI, Composio OAuth (Gmail/Outlook), Google Contacts, Apollo CSV, n8n',
      proofImpact: 'Zero-manual batch personalization with OAuth deliverability & audit logging',
    },
    {
      id: 'sys-04',
      code: 'SYS-04',
      name: 'PayPal Payment, Auto-Receipt & Live Spreadsheet Sync',
      summary:
        'PayPal REST API v2 webhooks + n8n workflow + instant digital receipts + live Paid Customer.xlsx synchronization.',
      stack: 'PayPal REST API v2, n8n, FastAPI webhooks, Google Drive API, openpyxl',
      proofImpact: 'End-to-end automated payment verification, receipt dispatch, and ledger sync',
    },
    {
      id: 'glennbot',
      code: 'GlennBot',
      name: 'GlennBot Automations — 13-Module Full-Stack Automation SaaS',
      summary:
        'Production 13-module full-stack automation SaaS unifying Create Post Studio (chunked multi-platform video uploads via Zernio Social API & Media Cloud + AI captions), Unified Content + Appointments Calendar (Google Calendar/Meet, Outlook/Teams, Zoom), Self-Hosted PostgreSQL + pgvector Publishing Queue & Hybrid RAG Knowledge Base (HNSW cosine embeddings + keyword scoring for zero-hallucination grounding), Omnichannel Comments Hub, Direct Messages Inbox (Live WhatsApp Business Cloud, Facebook Messenger, Instagram DM, TikTok, Telegram, TextBee SMS with Meta 24h/7-day human handoff), Single-Inbox Isolated Client Email Command Center (Gmail OAuth + IMAP/SMTP), Contacts & Lead CRM (Apollo CSV + Google Contacts), Cross-Platform Social Analytics, Google Drive API Files Vault (Python file_id lookups), Built-in 2-Way Excel Spreadsheet Editor (formulas =SUM/=VLOOKUP/=XLOOKUP/=FILTER + multi-sheet .xlsx sync), Visual Read-Only n8n Workflow Canvas & JSON Exporter, Real-Time Python Runtime Logs, and the Admin-Only PostgreSQL Inspector module—engineered with 3-Tier RBAC (Master Admin + Admin PostgreSQL Inspector, Tenant-Isolated Users, Client Sandbox), scoped gb_live_* Internal REST APIs (/api/v1), Google Gemini API (single server-side GEMINI_API_KEY with automatic fast model failover), ThreadPoolExecutor worker pools, atomic webhook deduplication locks, PostgreSQL-to-SQLite failover, and zero-secret server-side proxies deployed 24/7 on Hetzner Ubuntu VPS.',
      stack:
        'Python, FastAPI, Self-Hosted PostgreSQL + pgvector (HNSW Semantic Search), Hybrid RAG, SQLite Failover, JavaScript, Tailwind CSS, n8n, Google Gemini API (automatic fast model failover), Composio OAuth (Gmail/Calendar/Meet/Outlook/Teams/Zoom), IMAP/SMTP, Google Drive API v3, openpyxl, Zernio Social API & Media Cloud, Live WhatsApp Business Cloud, Messenger, IG DM, TikTok, Telegram, TextBee SMS, 3-Tier RBAC, Admin PostgreSQL Inspector, Scoped API Keys, Hetzner Ubuntu VPS (systemd/Caddy/Nginx)',
      proofImpact:
        'Complete self-hosted SaaS proof covering 13 enterprise modules (including Admin PostgreSQL Inspector), Hybrid RAG pgvector knowledge grounding, 3-Tier RBAC, zero duplicate webhook runs, full Linux VPS DevOps deployment, and live internal REST APIs for n8n/Make/Zapier',
    },
    {
      id: 'upwork-fit-engine',
      code: 'FIT-AI',
      name: 'Upwork Fit Engine — AI Job Audit, Priority Ranker & Proposal Workbench',
      summary:
        'Full-stack React + TypeScript + Node.js/Express AI decision workbench that audits job postings with structured Google Gemini API outputs, runs head-to-head Connects ROI priority ranking, detects duplicate URLs, fails over automatically across a multi-key Gemini pool, protects private workspace access via an HMAC-SHA256 HttpOnly passcode auth gate, and keeps Jobs.xlsx synchronized 2-way via GlennBot Internal REST API.',
      stack:
        'React, TypeScript, Vite, Tailwind CSS, Node.js, Express, Google Gemini API, HMAC-SHA256 Passcode Auth Gate, 2-Way Excel Cloud Sync via REST API, Hetzner VPS',
      proofImpact:
        'Live AI decision workbench proving full-stack React + Node/Express + Gemini structured-output engineering',
    },
  ],
};

export const INITIAL_SEED_JOBS: JobRow[] = [
  {
    id: 'job-seed-1',
    title: 'n8n + FastAPI AI Inbox Auto-Responder with Live Google Drive Excel Sync',
    description:
      'We run a growing e-commerce brand getting 200+ daily inquiries across Instagram DMs, Facebook Messenger, and Gmail. We need an automation engineer to build a reliable queue-based AI responder using n8n + Gemini or OpenAI that reads our FAQ script from an Excel sheet in Google Drive and writes back every resolved conversation + lead status to a live tracking workbook. Bonus if you can include a lightweight dashboard to pause/resume auto-replies and inspect logs. Looking to start this week.',
    url: 'https://www.upwork.com/jobs/~01n8nfastapiinboxsync',
    budget: '$650 Fixed-Price (or $20–$30/hr)',
    clientNotes: 'Payment Verified · United States · $14k spent · 4.9★ · 5–10 proposals · Posted 35 mins ago',
    status: 'Analyzed',
    createdAt: '2026-12-09T07:15:00.000Z',
    analysis: {
      verdict: 'STRONG FIT — APPLY',
      overallScore: 94,
      subScores: {
        technicalFit: 98,
        winProbability: 89,
        connectsROI: 95,
        scopeClarity: 92,
      },
      executiveSummary:
        'This posting is a near 1:1 blueprint of your live SYS-02 architecture and GlennBot 2-Way Excel Editor. Because only 5–10 proposals are submitted and the job went live 35 minutes ago, linking directly to your working interactive omnichannel responder will neutralize your 0-contract Upwork history immediately. Budget is realistic for a clean V1 build and positions you for a fast, high-impact first 5-star review.',
      matchedProof: [
        'SYS-02 (24/7 Omnichannel Inbox & Hybrid RAG AI Auto-Responder) already implements n8n + Self-Hosted PostgreSQL + pgvector FIFO queue + Gemini AI + 2-Way Google Drive Excel (Script.xlsx / Conversations.xlsx) across FB, IG, and Gmail.',
        'GlennBot Automations provides the exact pause/resume toggle, real-time log viewer, and built-in 2-Way Excel editor they listed as a bonus.',
        '11+ years Epson operational discipline translates directly to queue reliability, retry handling, and zero dropped messages.',
      ],
      gapsAndTraps: [
        'Meta (Instagram/Facebook) webhook app review and token expiry can delay go-live if the client does not already have a Meta Business App configured.',
        'Concurrent Excel edits while n8n writes back to Google Drive can corrupt rows unless serialized via a FIFO queue and explicit openpyxl lock/version check.',
      ],
      redFlags: [
        'No major client red flags (Payment Verified, $14k history, 4.9★). Confirm during discovery whether the $650 fixed budget covers Meta App Review assistance or only webhook integration.',
      ],
      implementationBlueprint: [
        '1. Stand up webhook ingestion endpoints (n8n + FastAPI) for IG, FB Messenger, and Gmail OAuth, pushing payloads into a Self-Hosted PostgreSQL + pgvector FIFO queue to prevent race conditions.',
        '2. Build a scheduled/triggered worker reading Script.xlsx via Google Drive API + openpyxl (cached with checksum) and querying Gemini API with strict brand guardrails.',
        '3. Dispatch replies back to the originating channel and append structured transcripts + lead tags to Conversations.xlsx.',
        '4. Expose a compact FastAPI + Tailwind control panel with master pause/resume toggle, per-thread human handoff, and live execution logs.',
      ],
      bidStrategy: {
        suggestedRateOrPrice: '$600–$650 fixed-price (split into 2 milestones: Queue+Excel Engine $350, Channels+Dashboard $300) or $20/hr.',
        connectsRecommendation: 'APPLY IMMEDIATELY — Worth a modest boost (+4 to +6 Connects) only if needed to hold Top 4 while proposals remain under 10.',
        clarifyingQuestions: [
          'Do you already have a verified Meta Developer App connected to your IG/FB pages, or should we budget setup time for webhook permissions?',
          'How frequently does your team edit the FAQ Excel workbook during business hours (so we tune cache refresh and write-lock timing)?',
          'Which messages should always escalate to a human agent rather than auto-replying (e.g., refund requests or order changes)?',
        ],
      },
      tailoredProposal:
        'Hi — your workflow matches a production system I already built and run live.\n\nSpecifically, my SYS-02 Omnichannel Inbox uses n8n, a Self-Hosted PostgreSQL + pgvector FIFO queue, Gemini AI, and a 2-way Google Drive Excel engine (reading Script.xlsx and writing back to Conversations.xlsx) across Instagram, Facebook, and Gmail. The FIFO queue prevents dropped messages or Excel overwrite conflicts when volume spikes, and my GlennBot dashboard already includes a pause/resume switch and real-time logs.\n\nYou can test the live interactive widgets right here: https://glennard-tasico.2.29.196.54.sslip.io/upwork#interactive-widgets\n\nFor your build, I would structure two clean milestones: (1) FIFO queue + Gemini guardrails + 2-way Google Drive Excel sync, and (2) IG/FB/Gmail channel routing + pause/resume log panel. I spent 11+ years in industrial engineering and operations leadership at Epson Precision, so I build workflows with error retries and audit trails—not fragile prototypes.\n\nQuick question: do you already have Meta webhook permissions active for your IG/FB pages, or would you like me to guide that setup first? Happy to walk through the architecture here on Upwork.',
      analyzedAt: '2026-12-09T07:22:00.000Z',
      modelUsed: 'gemini-2.5-pro',
    },
  },
  {
    id: 'job-seed-2',
    title: 'Automate PayPal Invoice Webhooks to Instant PDF/HTML Receipts & Live Excel Ledger',
    description:
      'We process 80–150 PayPal transactions weekly for our training workshops and currently copy-paste every paid transaction into our master Excel spreadsheet and email receipts manually. Looking for someone to connect PayPal API webhooks to automatically verify completed payments, email a clean branded receipt via Gmail, and update our live Paid Customers Excel workbook in Google Drive. Clean documentation required so our ops manager can maintain it.',
    url: 'https://www.upwork.com/jobs/~02paypalwebhookexcelsync',
    budget: '$350 Fixed-Price',
    clientNotes: 'Payment Verified · Australia · $6.2k spent · 5.0★ · Less than 5 proposals · Posted 2 hours ago',
    status: 'Analyzed',
    createdAt: '2026-12-09T07:30:00.000Z',
    analysis: {
      verdict: 'STRONG FIT — APPLY',
      overallScore: 90,
      subScores: {
        technicalFit: 97,
        winProbability: 92,
        connectsROI: 88,
        scopeClarity: 94,
      },
      executiveSummary:
        'Textbook quick-win first Upwork contract. This maps 100% onto your live SYS-04 system, competition is under 5 proposals, and the scope is tightly bounded enough to deliver in 3–4 days for a guaranteed 5-star review. While $350 is modest compared to larger retainers, the Win Probability and speed-to-review ROI make it one of your highest-leverage bids right now.',
      matchedProof: [
        'SYS-04 (PayPal Payment, Auto-Receipt & Live Spreadsheet Sync) already integrates PayPal REST API v2 webhooks, n8n orchestration, instant digital receipts, and live Paid Customer.xlsx updates.',
        'Composio Gmail OAuth integration from SYS-03 handles reliable branded receipt delivery without SMTP credential fragility.',
      ],
      gapsAndTraps: [
        'PayPal webhook signature verification and idempotency keys are essential so retried PayPal webhooks never send duplicate receipts or double-post rows in Excel.',
        'Refunds or partial payments should be clarified upfront so they do not creep into the $350 fixed scope.',
      ],
      redFlags: [
        'None. Verified Australian client with 5.0★ rating and realistic budget for a focused single-pipeline automation.',
      ],
      implementationBlueprint: [
        '1. Configure PayPal REST API v2 webhook listener (FastAPI/n8n) with cryptographic signature verification and transaction ID deduplication.',
        '2. On PAYMENT.CAPTURE.COMPLETED, map buyer metadata, workshop SKU, fees, and net amount into a normalized payload.',
        '3. Trigger branded HTML/PDF receipt dispatch via Gmail OAuth and append/update the row in Paid Customer.xlsx via Google Drive API + openpyxl.',
        '4. Deliver an ops runbook covering webhook health checks, failed-event alerts, and manual replay.',
      ],
      bidStrategy: {
        suggestedRateOrPrice: '$350 fixed-price (exact client budget — fast close for first 5-star review).',
        connectsRecommendation: 'APPLY — Standard bid (no need to over-boost with <5 proposals).',
        clarifyingQuestions: [
          'Do you use standard PayPal Checkout / Invoicing or PayPal Subscriptions (so we subscribe to the exact webhook events)?',
          'Should refunds or partial payments also update the Paid Customers workbook, or only completed payments for V1?',
        ],
      },
      tailoredProposal:
        'Hi — I have already built this exact PayPal-to-Excel pipeline in production.\n\nMy SYS-04 system connects PayPal REST API v2 webhooks to n8n and Python (openpyxl + Google Drive API) to verify completed payments, send instant branded receipts, and sync rows directly into a live Paid Customer.xlsx workbook—with deduplication checks so PayPal webhook retries never trigger duplicate receipts or double entries.\n\nYou can inspect the live interactive demo here: https://glennard-tasico.2.29.196.54.sslip.io/upwork#interactive-widgets\n\nFor your training workshops, I will:\n- Verify PayPal webhook signatures and log every transaction ID for idempotency\n- Send clean branded receipts through Gmail OAuth\n- Append each verified transaction to your master Google Drive Excel sheet without breaking existing formatting\n- Include a clear plain-English ops guide for your manager\n\nWith 11+ years in industrial process automation and reporting, I build clean, auditable workflows you can hand off with confidence. Are these standard PayPal Invoices or Checkout payments? Let me know here on Upwork and I can start right away.',
      analyzedAt: '2026-12-09T07:35:00.000Z',
      modelUsed: 'gemini-2.5-pro',
    },
  },
  {
    id: 'job-seed-3',
    title: 'Build Full Enterprise ERP + Mobile iOS/Android App + AI Chatbot in 2 Weeks',
    description:
      'Need a rockstar full-stack developer to build a complete multi-warehouse ERP system with native iOS and Android barcode scanning apps, QuickBooks two-way sync, custom AI forecasting agent, Stripe subscriptions, and white-label client portals. Must be ready for beta launch in 14 days. Send your lowest fixed quote. Agencies welcome.',
    url: 'https://www.upwork.com/jobs/~03erpiosandroidtwoweeks',
    budget: '$400 Fixed-Price',
    clientNotes: 'Payment Unverified · $0 spent · 50+ proposals · 22 Connects required · Posted 1 day ago',
    status: 'Analyzed',
    createdAt: '2026-12-09T07:45:00.000Z',
    analysis: {
      verdict: 'SKIP — DO NOT APPLY',
      overallScore: 14,
      subScores: {
        technicalFit: 35,
        winProbability: 8,
        connectsROI: 5,
        scopeClarity: 12,
      },
      executiveSummary:
        'Hard skip—this is a classic Connects burner. The client wants a $40k–$80k enterprise ERP plus native iOS/Android mobile apps delivered in 14 days for $400, with an unverified payment method and 50+ existing proposals. Spending 22 Connects here has virtually zero return and carries severe dispute risk.',
      matchedProof: [
        'Backend FastAPI/PostgreSQL and industrial ERP/capacity forecasting experience partially overlap, but native iOS/Android mobile apps are outside your core automation stack.',
      ],
      gapsAndTraps: [
        'Native iOS/Android barcode apps + App Store deployment + QuickBooks 2-way sync cannot be engineered responsibly in 14 days by any solo engineer.',
        'Budget is roughly 1% of realistic engineering effort, guaranteeing scope conflict or abandonment.',
      ],
      redFlags: [
        'Payment Method Unverified and $0 total Upwork spend.',
        '50+ proposals already submitted at 22 Connects cost—terrible Connects ROI.',
        'Unrealistic 14-day timeline for multi-platform ERP + mobile + AI.',
        '"Send your lowest fixed quote" signals pure price-shopping rather than engineering quality.',
      ],
      implementationBlueprint: [
        'Do not architect or bid unless client splits project into a paid $1,500+ Phase 1 discovery/MVP web backend without mobile apps.',
      ],
      bidStrategy: {
        suggestedRateOrPrice: 'Do not bid ($400 budget is unviable; realistic V1 web-only ERP MVP starts at $5,000+).',
        connectsRecommendation: 'SKIP — Save all 22 Connects immediately.',
        clarifyingQuestions: [
          'Not recommended to spend Connects asking questions on an unverified $0-spend listing.',
        ],
      },
      tailoredProposal:
        'Skipped — Do not apply to this listing. Save your 22 Connects for verified buyers with realistic scope and clear automation deliverables.',
      analyzedAt: '2026-12-09T07:49:00.000Z',
      modelUsed: 'gemini-2.5-pro',
    },
  },
  {
    id: 'job-seed-4',
    title: 'Python FastAPI + Apollo CSV Outreach Engine with Dynamic Email Templates & Gmail OAuth',
    description:
      'We export B2B prospect lists from Apollo as CSV files every Monday and want an internal web tool (Python FastAPI preferred) where our sales ops lead can upload the CSV, map columns to dynamic template placeholders like {{FirstName}} and {{Company}}, preview personalized emails, and dispatch throttled batches through our connected Gmail and Outlook accounts using n8n. Needs basic send status logging and bounce tracking.',
    url: 'https://www.upwork.com/jobs/~04apollocsvbatchgmail',
    budget: '$20–$30/hr · Est. 30–40 hrs',
    clientNotes: 'Payment Verified · United Kingdom · $28k spent · 4.95★ · 5–10 proposals · Posted 1 hour ago',
    status: 'Pending',
    createdAt: '2026-12-09T08:05:00.000Z',
  },
];

export const INITIAL_SEED_RANKING: PriorityRankingResult = {
  generatedAt: '2026-12-09T07:55:00.000Z',
  modelUsed: 'gemini-2.5-pro',
  connectsAllocationPlan: {
    recommendedApplyCount: 2,
    totalEvaluated: 3,
    estimatedConnectsStrategy:
      'Spend Connects ONLY on #1 and #2 today (approx. 24–30 Connects total). Skip #3 to save 22 Connects. Analyze your pending Apollo CSV job next—it strongly resembles SYS-03 and may enter P1.',
    executiveOverview:
      'Both P1 opportunities align directly with live interactive systems in your portfolio (SYS-02 and SYS-04) and have low early proposal counts from verified buyers. Applying to #1 and #2 gives you the highest probability of converting your live proof into your first 1–2 Upwork 5-star reviews.',
  },
  rankedJobs: [
    {
      jobId: 'job-seed-1',
      rank: 1,
      tier: 'P1 — APPLY FIRST (Must Bid)',
      headToHeadRationale:
        'Outranks #2 on total contract value ($650 vs. $350), ongoing retainer potential, and exact showcase leverage across both SYS-02 and GlennBot. Posted only 35 minutes ago with 5–10 proposals, making immediate submission with your live widget URL the single highest-ROI move.',
      connectsAction: 'Apply Immediately (optional +4 Connects boost if needed for Top 4)',
      keyLeveragePoint: 'Direct live match to SYS-02 FIFO Queue + 2-Way Google Drive Excel + GlennBot Logs',
    },
    {
      jobId: 'job-seed-2',
      rank: 2,
      tier: 'P1 — APPLY FIRST (Must Bid)',
      headToHeadRationale:
        'Slightly lower dollar value than #1, but highest Win Probability (92/100) due to <5 proposals, verified 5.0★ client, and 100% scope match to SYS-04. Ideal rapid 3–4 day delivery to lock in your first verified Upwork 5-star review.',
      connectsAction: 'Apply Right After #1 (Standard Connects, no boost required)',
      keyLeveragePoint: '100% turnkey proof via SYS-04 PayPal REST API v2 + Paid Customer.xlsx sync',
    },
    {
      jobId: 'job-seed-3',
      rank: 3,
      tier: 'DO NOT APPLY (Save Connects)',
      headToHeadRationale:
        'Unverified $0-spend client requesting a $50k+ multi-platform ERP & mobile suite for $400 in 14 days with 50+ proposals already submitted. Guaranteed Connects waste.',
      connectsAction: 'Skip — Save 22 Connects',
      keyLeveragePoint: 'Zero leverage; protect Connects bankroll',
    },
  ],
};
