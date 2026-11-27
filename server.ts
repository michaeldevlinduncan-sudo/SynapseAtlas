import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import type { Request, Response } from 'express';
import { GoogleGenAI, Type } from '@google/genai';
import { CURATED_DATASETS } from './src/data/curatedDatasets.ts';
import { CURATED_PROJECT_STUDIO_ALLOWED_DATASETS } from './src/data/projectStudioContent.ts';
import { canonicalDatasetPayload, serializeDatasetFormat } from './src/lib/cryptoAndFormats.ts';
import type { StandardizedFormat } from './src/types/synapse.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_FORMATS: StandardizedFormat[] = ['BIDS', 'NWB', 'EDF+', 'WFDB', 'C3D', 'CSV-FAIR'];
const PROJECT_STUDIO_DOMAINS = [
  'Physiology',
  'Neuroscience',
  'Cardiopulmonary & Autonomic',
  'Biomechanics & Motor Control',
  'Genomics & Molecular Biology',
  'Cognitive Science & Computational Psychiatry',
  'Endocrinology & Metabolic',
];
const DRAFT_MODEL = 'gemini-4-hydrogen';

interface FirebaseAppletConfig {
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig | null {
  try {
    const cfgPath = path.resolve(__dirname, 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const raw = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as FirebaseAppletConfig;
    return raw && raw.projectId ? raw : null;
  } catch {
    return null;
  }
}

// Cached Google X.509 certificates for verifying Firebase ID tokens (no Admin SDK needed)
let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com'
  );
  if (!resp.ok) {
    throw new Error('Unable to fetch Google public verification keys.');
  }
  const cc = resp.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cc);
  const ttlMs = maxAgeMatch ? Number(maxAgeMatch[1]) * 1000 : 3600 * 1000;
  cachedCerts = (await resp.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + Math.min(ttlMs, 6 * 3600 * 1000);
  return cachedCerts;
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (str.length % 4)) % 4);
  return Buffer.from(padded, 'base64');
}

async function verifyFirebaseIdToken(
  token: string,
  projectId: string
): Promise<{ uid: string; email?: string; emailVerified: boolean }> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new Error('Malformed bearer token.');
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf8')) as { alg?: string; kid?: string };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    email?: string;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Unsupported token signature algorithm.');
  }

  const certs = await getFirebasePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Signing key not found.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const sigBuf = base64UrlDecode(sigB64);
  if (!verifier.verify(cert, sigBuf)) {
    throw new Error('Invalid token signature.');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIss = `https://securetoken.google.com/${projectId}`;
  if (payload.aud !== projectId || payload.iss !== expectedIss) {
    throw new Error('Token project mismatch.');
  }
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Session token has expired. Sign in again.');
  }
  if (!payload.sub || payload.sub.length > 128) {
    throw new Error('Missing user subject in token.');
  }

  return {
    uid: payload.sub,
    email: payload.email,
    emailVerified: Boolean(payload.email_verified),
  };
}

// Per-user hourly rate limiter (10 drafts/hour)
const draftRateMap = new Map<string, number[]>();
const DRAFT_RATE_LIMIT = 10;
const DRAFT_WINDOW_MS = 60 * 60 * 1000;

function checkDraftRateLimit(uid: string): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const prev = (draftRateMap.get(uid) || []).filter((ts) => now - ts < DRAFT_WINDOW_MS);
  if (prev.length >= DRAFT_RATE_LIMIT) {
    draftRateMap.set(uid, prev);
    return { allowed: false, remaining: 0 };
  }
  prev.push(now);
  draftRateMap.set(uid, prev);
  return { allowed: true, remaining: DRAFT_RATE_LIMIT - prev.length };
}

// Per-user hourly rate limiter for Cross-Model Referee audits (10/hour)
const refereeRateMap = new Map<string, number[]>();
const REFEREE_RATE_LIMIT = 10;

function checkRefereeRateLimit(uid: string): { allowed: boolean; remaining: number } {
  const now = Date.now();
  const prev = (refereeRateMap.get(uid) || []).filter((ts) => now - ts < DRAFT_WINDOW_MS);
  if (prev.length >= REFEREE_RATE_LIMIT) {
    refereeRateMap.set(uid, prev);
    return { allowed: false, remaining: 0 };
  }
  prev.push(now);
  refereeRateMap.set(uid, prev);
  return { allowed: true, remaining: REFEREE_RATE_LIMIT - prev.length };
}

interface AllowedDatasetEntry {
  name: string;
  url: string;
  access: string;
  catalogId?: string;
}

let cachedAllowedDatasets: AllowedDatasetEntry[] = [];
let allowedDatasetsFetchedAt = 0;

function extractFsString(field: unknown): string {
  if (field && typeof field === 'object' && 'stringValue' in field) {
    return String((field as { stringValue?: string }).stringValue || '');
  }
  return '';
}

function extractFsBool(field: unknown): boolean {
  if (field && typeof field === 'object' && 'booleanValue' in field) {
    return Boolean((field as { booleanValue?: boolean }).booleanValue);
  }
  return false;
}

async function getServerAllowedDatasets(cfg: FirebaseAppletConfig | null): Promise<AllowedDatasetEntry[]> {
  if (Date.now() - allowedDatasetsFetchedAt < 60_000 && cachedAllowedDatasets.length > 0) {
    return cachedAllowedDatasets;
  }

  const byUrl = new Map<string, AllowedDatasetEntry>();

  // 1. Built-in curated Project Studio datasets (link-checked 26 Nov 2026)
  for (const ds of CURATED_PROJECT_STUDIO_ALLOWED_DATASETS) {
    byUrl.set(ds.url, {
      name: ds.name,
      url: ds.url,
      access: ds.access,
    });
  }

  // 2. Any external-verified Catalog datasets bundled locally
  for (const ds of CURATED_DATASETS) {
    if (ds.provenance === 'external-verified' && ds.sourceUrl && ds.sourceUrl.startsWith('https://')) {
      byUrl.set(ds.sourceUrl, {
        name: ds.title,
        url: ds.sourceUrl,
        access: `Open, ${ds.license}`,
        catalogId: ds.id,
      });
    }
  }

  // 2. Curated /projectTemplates/{tid} & external-verified /datasets/{id} from Firestore REST API
  if (cfg?.projectId) {
    const dbId = cfg.firestoreDatabaseId || '(default)';
    const base = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(dbId)}/documents`;

    try {
      const tplResp = await fetch(`${base}/projectTemplates?pageSize=50`);
      if (tplResp.ok) {
        const json = (await tplResp.json()) as {
          documents?: { fields?: Record<string, unknown> }[];
        };
        for (const docItem of json.documents || []) {
          const dataArr = (docItem.fields?.data as { arrayValue?: { values?: { mapValue?: { fields?: Record<string, unknown> } }[] } } | undefined)
            ?.arrayValue?.values;
          if (!Array.isArray(dataArr)) continue;
          for (const entry of dataArr) {
            const f = entry.mapValue?.fields;
            if (!f) continue;
            const url = extractFsString(f.url).trim();
            const name = extractFsString(f.name).trim();
            const access = extractFsString(f.access).trim() || 'Open';
            const verified = extractFsBool(f.verified);
            const catalogId = extractFsString(f.catalogId).trim() || undefined;
            if (verified && url.startsWith('https://') && name) {
              byUrl.set(url, { name, url, access, catalogId });
            }
          }
        }
      }
    } catch {
      // Non-fatal fallback
    }
  }

  cachedAllowedDatasets = Array.from(byUrl.values());
  allowedDatasetsFetchedAt = Date.now();
  return cachedAllowedDatasets;
}

function capString(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function cleanDraft(
  raw: Record<string, unknown>,
  requestedLevel: 'UG' | 'MSc',
  allowedList: AllowedDatasetEntry[],
  modelName: string
) {
  const allowedUrlMap = new Map<string, AllowedDatasetEntry>();
  for (const item of allowedList) {
    allowedUrlMap.set(item.url.trim(), item);
  }

  const question = capString(raw.question, 1200);
  const hypothesis = capString(raw.hypothesis, 1200);
  if (!question || !hypothesis) {
    return null;
  }

  const rawDomains = Array.isArray(raw.domains) ? raw.domains : [];
  const domains = rawDomains
    .map((d) => capString(d, 80))
    .filter((d) => PROJECT_STUDIO_DOMAINS.includes(d));
  const finalDomains = domains.length > 0 ? Array.from(new Set(domains)) : ['Neuroscience', 'Physiology'];

  const difficultyRaw = capString(raw.difficulty, 32);
  const difficulty: 'Introductory' | 'Intermediate' | 'Advanced' =
    difficultyRaw === 'Introductory' || difficultyRaw === 'Intermediate' || difficultyRaw === 'Advanced'
      ? difficultyRaw
      : 'Intermediate';

  const skills = (Array.isArray(raw.skills) ? raw.skills : [])
    .map((s) => capString(s, 60))
    .filter(Boolean)
    .slice(0, 5);

  const methods = (Array.isArray(raw.methods) ? raw.methods : [])
    .map((m) => capString(m, 300))
    .filter(Boolean)
    .slice(0, 6);

  const risks = (Array.isArray(raw.risks) ? raw.risks : [])
    .map((r) => capString(r, 300))
    .filter(Boolean)
    .slice(0, 4);

  const rawData = Array.isArray(raw.data) ? raw.data : [];
  const cleanedData = rawData.slice(0, 3).map((item) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const name = capString(obj.name, 160) || 'Dataset to be identified by the supervisor';
    const rawUrl = capString(obj.url, 400);
    const httpsUrl = rawUrl.startsWith('https://') ? rawUrl : null;
    const matched = httpsUrl ? allowedUrlMap.get(httpsUrl) : undefined;
    return {
      name,
      url: httpsUrl,
      access: capString(obj.access, 100) || (httpsUrl ? 'Open' : 'Simulation'),
      verified: Boolean(matched),
      ...(matched?.catalogId ? { catalogId: matched.catalogId } : {}),
    };
  });

  const finalData =
    cleanedData.length > 0
      ? cleanedData
      : [
          {
            name: 'Dataset to be identified by the supervisor',
            url: null,
            access: 'Simulation',
            verified: false,
          },
        ];

  const hasAnyUrl = finalData.some((d) => Boolean(d.url));
  const kind: 'open' | 'sim' = hasAnyUrl ? 'open' : 'sim';

  const rawFocus = raw.focus && typeof raw.focus === 'object' ? (raw.focus as Record<string, unknown>) : {};
  const allowedFocusKeys = ['question', 'data', 'plan', 'baseline', 'neg', 'sim', 'main', 'robust', 'draft', 'final'];
  const focus: Record<string, string> = {};
  for (const k of allowedFocusKeys) {
    const val = capString(rawFocus[k], 400);
    if (val) focus[k] = val;
  }

  const todayStr = new Date().toISOString().slice(0, 10);

  return {
    title: capString(raw.title, 80) || 'Untitled Cross-Domain Research Brief',
    domains: finalDomains,
    levels: [requestedLevel],
    difficulty,
    skills,
    kind,
    question,
    why: capString(raw.why, 1200),
    borrowed: capString(raw.borrowed, 1000),
    hypothesis,
    falsify: capString(raw.falsify, 1000),
    data: finalData,
    methods,
    focus,
    risks,
    stretch: capString(raw.stretch, 800) || undefined,
    provenance: `Drafted with ${modelName}, ${todayStr}`,
    origin: 'llm-draft' as const,
  };
}

interface PhiFinding {
  category: string;
  match: string;
  index: number;
  severity: 'High' | 'Medium';
}

const PHI_PATTERNS: { category: string; regex: RegExp; replacement: string; severity: 'High' | 'Medium' }[] = [
  {
    category: 'Social Security Number (HIPAA #7)',
    regex: /\b\d{3}-\d{2}-\d{4}\b/g,
    replacement: '[REDACTED-SSN]',
    severity: 'High',
  },
  {
    category: 'Email Address (HIPAA #6)',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    replacement: '[REDACTED-EMAIL]',
    severity: 'High',
  },
  {
    category: 'Telephone / Fax Number (HIPAA #4)',
    regex: /\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/g,
    replacement: '[REDACTED-PHONE]',
    severity: 'High',
  },
  {
    category: 'Medical Record Number (HIPAA #8)',
    regex: /\b(?:MRN|Patient\s*ID|Chart\s*#)[:\s#-]*[A-Z0-9-]{4,16}\b/gi,
    replacement: '[REDACTED-MRN]',
    severity: 'High',
  },
  {
    category: 'Exact Calendar Date / DOB (HIPAA #3)',
    regex: /\b(?:DOB|Birthdate|Born)[:\s]*\d{1,4}[-/]\d{1,2}[-/]\d{1,4}\b/gi,
    replacement: '[REDACTED-DOB]',
    severity: 'High',
  },
  {
    category: 'IPv4 Network Address (HIPAA #15)',
    regex: /\b(?:\d{1,3}\.){3}\d{1,3}\b/g,
    replacement: '[REDACTED-IP]',
    severity: 'Medium',
  },
  {
    category: 'Direct Patient Name Prefix (HIPAA #1)',
    regex: /\b(?:Patient|Subject\s+Name)\s*:\s*[A-Z][a-z]+\s+[A-Z][a-z]+\b/g,
    replacement: 'Subject: [REDACTED-NAME]',
    severity: 'High',
  },
];

function scanPhiSafeHarbor(inputText: string) {
  const findings: PhiFinding[] = [];
  let redactedText = inputText;

  for (const rule of PHI_PATTERNS) {
    const matches = inputText.matchAll(rule.regex);
    for (const m of matches) {
      findings.push({
        category: rule.category,
        match: m[0],
        index: m.index ?? 0,
        severity: rule.severity,
      });
    }
    redactedText = redactedText.replace(rule.regex, rule.replacement);
  }

  return {
    passed: findings.length === 0,
    findingsCount: findings.length,
    findings,
    redactedText,
    standard: 'HIPAA 45 CFR §164.514(b)(2) Safe Harbor & GDPR Art. 89 Pseudonymization',
  };
}

function validateFormatPayload(format: StandardizedFormat, payload: Record<string, unknown>) {
  const title = typeof payload.title === 'string' ? payload.title.trim() : '';
  const accession = typeof payload.accession === 'string' ? payload.accession.trim() : '';
  const unit = typeof payload.unit === 'string' ? payload.unit.trim() : '';
  const samplingRateHz = typeof payload.samplingRateHz === 'number' ? payload.samplingRateHz : NaN;
  const subjectCount = typeof payload.subjectCount === 'number' ? payload.subjectCount : NaN;
  const series = Array.isArray(payload.sampleSeries) ? payload.sampleSeries : [];
  const compliance = typeof payload.complianceStandard === 'string' ? payload.complianceStandard : '';

  const checks: { rule: string; passed: boolean; detail: string }[] = [
    {
      rule: 'Persistent Accession Identifier',
      passed: /^[A-Z0-9-]{5,40}$/.test(accession),
      detail: accession ? `Matches canonical pattern (${accession})` : 'Missing uppercase accession ID (e.g. SATL-NEURO-0601)',
    },
    {
      rule: 'FAIR Descriptive Title & Unit',
      passed: title.length >= 4 && unit.length >= 1,
      detail: title && unit ? `Title present with SI/domain unit (${unit})` : 'Requires descriptive title and physical measurement unit',
    },
    {
      rule: 'Sampling Frequency & Cohort Bounds',
      passed: Number.isFinite(samplingRateHz) && samplingRateHz >= 0 && Number.isFinite(subjectCount) && subjectCount >= 1,
      detail: `fs=${Number.isFinite(samplingRateHz) ? samplingRateHz : 'invalid'} Hz, n=${Number.isFinite(subjectCount) ? subjectCount : 'invalid'} subjects`,
    },
    {
      rule: 'Numeric Signal Vector Integrity',
      passed: series.length >= 4 && series.every((n) => typeof n === 'number' && Number.isFinite(n)),
      detail: `${series.length} finite numeric observations validated`,
    },
    {
      rule: 'Privacy & De-Identification Declaration',
      passed: ['HIPAA Safe Harbor', 'GDPR Pseudonymized', 'Dual HIPAA/GDPR'].includes(compliance),
      detail: compliance ? `Declared ${compliance}` : 'Must declare HIPAA Safe Harbor or GDPR Pseudonymized compliance',
    },
  ];

  if (format === 'BIDS') {
    checks.push({
      rule: 'BIDS v1.9 Sidecar Compatibility',
      passed: samplingRateHz > 0 && title.length >= 4,
      detail: 'Compatible with BIDS dataset_description.json & SamplingFrequency metadata',
    });
  } else if (format === 'NWB') {
    checks.push({
      rule: 'NWB v2.6 TimeSeries Schema',
      passed: unit.length > 0 && series.length >= 4,
      detail: 'Validates NWB acquisition/TimeSeries unit and numeric data vector',
    });
  } else if (format === 'EDF+' || format === 'WFDB') {
    checks.push({
      rule: `${format} Physical Dimension & Header Rate`,
      passed: samplingRateHz > 0 && unit.length <= 16,
      detail: `Header rate (${samplingRateHz} Hz) and dimension (${unit}) fit fixed-width specification`,
    });
  } else if (format === 'C3D') {
    checks.push({
      rule: 'C3D Kinematic Point Rate',
      passed: samplingRateHz >= 10,
      detail: samplingRateHz >= 10 ? `Point rate ${samplingRateHz} Hz valid for biomechanical capture` : 'C3D biomechanical capture typically requires >= 10 Hz',
    });
  }

  const passedCount = checks.filter((c) => c.passed).length;
  return {
    format,
    valid: passedCount === checks.length,
    score: Math.round((passedCount / checks.length) * 100),
    checks,
  };
}

async function createServer() {
  const app = express();
  const isProd = process.env.NODE_ENV === 'production';

  app.disable('x-powered-by');
  app.use('/api/v1/projects/referee', express.json({ limit: '1mb' }));
  app.use(express.json({ limit: '256kb' }));
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // 1. OpenAPI 3.1 Specification
  app.get('/api/v1/openapi.json', (_req: Request, res: Response) => {
    res.json({
      openapi: '3.1.0',
      info: {
        title: 'SynapseAtlas Interdisciplinary Research Repository API',
        version: '1.0.0',
        description:
          'Interoperable REST API for standardized scientific datasets (BIDS, NWB, EDF+, WFDB, C3D, CSV-FAIR), HIPAA/GDPR PHI scanning, and SHA-256 cryptographic verification.',
      },
      paths: {
        '/api/v1/datasets': {
          get: {
            summary: 'List standardized open-source research datasets',
            parameters: [
              { name: 'domain', in: 'query', schema: { type: 'string' } },
              { name: 'format', in: 'query', schema: { type: 'string', enum: ALLOWED_FORMATS } },
              { name: 'q', in: 'query', schema: { type: 'string' } },
            ],
          },
        },
        '/api/v1/datasets/{accession}': {
          get: { summary: 'Fetch complete dataset dossier by accession ID' },
        },
        '/api/v1/validate/{format}': {
          post: { summary: 'Validate metadata & signal series against BIDS/NWB/EDF+/WFDB/C3D/CSV-FAIR schema' },
        },
        '/api/v1/convert': {
          post: { summary: 'Convert a dataset payload into another standardized interoperable format' },
        },
        '/api/v1/privacy/scan-phi': {
          post: { summary: 'Run HIPAA Safe Harbor & GDPR 18-identifier de-identification scan' },
        },
        '/api/v1/integrity/verify': {
          post: { summary: 'Compute and verify canonical SHA-256 dataset checksum' },
        },
      },
    });
  });

  // 2. List Curated Datasets
  app.get('/api/v1/datasets', (req: Request, res: Response) => {
    const domain = typeof req.query.domain === 'string' ? req.query.domain.trim() : '';
    const format = typeof req.query.format === 'string' ? req.query.format.trim() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

    const filtered = CURATED_DATASETS.filter((ds) => {
      if (domain && ds.primaryDomain !== domain && !ds.linkedDomains.includes(domain as typeof ds.primaryDomain)) {
        return false;
      }
      if (format && ds.format !== format) return false;
      if (
        q &&
        !ds.title.toLowerCase().includes(q) &&
        !ds.accession.toLowerCase().includes(q) &&
        !ds.modality.toLowerCase().includes(q) &&
        !ds.primaryDomain.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    res.json({
      repository: 'SynapseAtlas',
      total: filtered.length,
      datasets: filtered.map((d) => ({
        id: d.id,
        accession: d.accession,
        title: d.title,
        primaryDomain: d.primaryDomain,
        linkedDomains: d.linkedDomains,
        format: d.format,
        modality: d.modality,
        unit: d.unit,
        samplingRateHz: d.samplingRateHz,
        subjectCount: d.subjectCount,
        license: d.license,
        complianceStandard: d.complianceStandard,
        sha256: d.sha256,
        institution: d.institution,
      })),
    });
  });

  // 3. Single Dataset Dossier
  app.get('/api/v1/datasets/:accession', (req: Request, res: Response) => {
    const rawAcc = String(req.params.accession || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{3,40}$/.test(rawAcc)) {
      res.status(400).json({ error: 'Invalid accession identifier format.' });
      return;
    }
    const found = CURATED_DATASETS.find(
      (d) => d.accession.toUpperCase() === rawAcc || d.id.toUpperCase() === rawAcc
    );
    if (!found) {
      res.status(404).json({ error: `Dataset accession ${rawAcc} not found.` });
      return;
    }
    res.json({
      dataset: found,
      interoperableExports: ALLOWED_FORMATS,
    });
  });

  // 4. Standardized Format Validator
  app.post('/api/v1/validate/:format', (req: Request, res: Response) => {
    const fmt = String(req.params.format || '') as StandardizedFormat;
    if (!ALLOWED_FORMATS.includes(fmt)) {
      res.status(400).json({ error: `Unsupported format. Supported formats: ${ALLOWED_FORMATS.join(', ')}` });
      return;
    }
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const report = validateFormatPayload(fmt, body);
    res.json(report);
  });

  // 5. Cross-Format Interoperability Converter
  app.post('/api/v1/convert', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const accession = typeof body.accession === 'string' ? body.accession.trim().toUpperCase() : '';
    const targetFormat = body.targetFormat as StandardizedFormat;

    if (!ALLOWED_FORMATS.includes(targetFormat)) {
      res.status(400).json({ error: `Invalid targetFormat. Choose from: ${ALLOWED_FORMATS.join(', ')}` });
      return;
    }

    const found = CURATED_DATASETS.find(
      (d) => d.accession.toUpperCase() === accession || d.id.toUpperCase() === accession
    );
    if (!found) {
      res.status(404).json({ error: `Dataset "${accession}" not found for conversion.` });
      return;
    }

    const converted = serializeDatasetFormat(found, targetFormat);
    res.json({
      sourceAccession: found.accession,
      sourceFormat: found.format,
      targetFormat,
      filename: converted.filename,
      mimeType: converted.mimeType,
      bytes: Buffer.byteLength(converted.content, 'utf8'),
      preview: converted.content,
    });
  });

  // 6. HIPAA Safe Harbor / GDPR PHI Scanner
  app.post('/api/v1/privacy/scan-phi', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const text = typeof body.text === 'string' ? body.text : '';
    if (text.length > 50000) {
      res.status(413).json({ error: 'Input exceeds 50,000 character scan limit.' });
      return;
    }
    res.json(scanPhiSafeHarbor(text));
  });

  // 7. Cryptographic SHA-256 Integrity Verification
  app.post('/api/v1/integrity/verify', (req: Request, res: Response) => {
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const accession = typeof body.accession === 'string' ? body.accession.trim() : '';
    const expectedSha256 = typeof body.expectedSha256 === 'string' ? body.expectedSha256.trim().toLowerCase() : '';

    // Check if verifying a curated accession or custom canonical payload
    const curated = CURATED_DATASETS.find(
      (d) => d.accession.toUpperCase() === accession.toUpperCase()
    );

    let canonicalStr = '';
    if (body.payload && typeof body.payload === 'object') {
      const p = body.payload as Record<string, unknown>;
      canonicalStr = canonicalDatasetPayload({
        accession: String(p.accession || accession),
        title: String(p.title || ''),
        format: (p.format as StandardizedFormat) || 'BIDS',
        samplingRateHz: Number(p.samplingRateHz || 0),
        subjectCount: Number(p.subjectCount || 1),
        sampleSeries: Array.isArray(p.sampleSeries) ? p.sampleSeries.map(Number) : [],
      });
    } else if (curated) {
      canonicalStr = canonicalDatasetPayload(curated);
    } else {
      res.status(400).json({ error: 'Provide either a valid accession or canonical dataset payload.' });
      return;
    }

    const computedSha256 = crypto.createHash('sha256').update(canonicalStr, 'utf8').digest('hex');
    const matched = expectedSha256 ? computedSha256 === expectedSha256 || (curated ? expectedSha256 === curated.sha256 : false) : true;

    res.json({
      accession: accession || curated?.accession || 'CUSTOM',
      algorithm: 'SHA-256',
      computedSha256,
      expectedSha256: expectedSha256 || computedSha256,
      verified: matched,
      verifiedAt: new Date().toISOString(),
    });
  });

  // 8. Project Studio Server-Side LLM Brief Drafting (Supervisors only, 10 drafts/hr)
  app.post('/api/v1/projects/draft', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Sign in as a cohort supervisor to draft a project brief.' });
      return;
    }

    const fbCfg = loadFirebaseConfig();
    if (!fbCfg?.projectId) {
      res.status(503).json({ error: 'Firebase authentication configuration is unavailable on the server.' });
      return;
    }

    let caller: { uid: string; email?: string; emailVerified: boolean };
    try {
      caller = await verifyFirebaseIdToken(token, fbCfg.projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid authentication token.' });
      return;
    }

    if (!caller.emailVerified) {
      res.status(403).json({ error: 'A verified email account is required to draft project briefs.' });
      return;
    }

    const rate = checkDraftRateLimit(caller.uid);
    if (!rate.allowed) {
      res.status(429).json({
        error: 'Draft limit reached (10 drafts per hour). Wait before requesting another draft.',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: 'Model API key is not configured on the server.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const level: 'UG' | 'MSc' = body.level === 'MSc' ? 'MSc' : 'UG';
    const rawDomains = Array.isArray(body.domains) ? body.domains : [];
    const validDomains = rawDomains
      .map((d) => (typeof d === 'string' ? d.trim() : ''))
      .filter((d) => PROJECT_STUDIO_DOMAINS.includes(d));
    const topic = typeof body.topic === 'string' ? body.topic.trim().slice(0, 600) : '';
    const skills = typeof body.skills === 'string' ? body.skills.trim().slice(0, 200) : '';
    const kindPref: 'open' | 'sim' | 'any' =
      body.kind === 'open' || body.kind === 'sim' || body.kind === 'any' ? body.kind : 'any';

    const allowedList = await getServerAllowedDatasets(fbCfg);
    const allowedLines =
      allowedList.length > 0
        ? allowedList.map((d) => `${d.name} | ${d.url} | ${d.access}`).join('\n')
        : 'None currently loaded — use simulation or return "Dataset to be identified by the supervisor" with an empty url.';

    const levelPhrase = level === 'MSc' ? "master's (about 44-week)" : 'undergraduate (10-week)';
    const domainPhrase =
      validDomains.length > 0
        ? validDomains.join(', ')
        : `any of: ${PROJECT_STUDIO_DOMAINS.join(', ')}`;
    const dataPrefPhrase =
      kindPref === 'open'
        ? 'an open dataset'
        : kindPref === 'sim'
        ? 'simulation only'
        : 'either open data or simulation';

    // Exact prompt specified in SynapseAtlas Project Studio build spec
    const prompt = `Design one research project brief for a ${levelPhrase} student.
Domains: ${domainPhrase}.
Student interests: ${topic || 'not stated'}.
Student skills: ${skills || 'not stated'}.
Data preference: ${dataPrefPhrase}.

The brief must follow this method:
1. Start from an open problem with real consequences.
2. Borrow one specific tool or idea from another field.
3. State the hypothesis as a prediction about the shape or direction of an effect, and say what result would falsify it.
4. Use open data or simulation, with an analysis plan written before the main analysis.
5. Include a negative control (a test that should find nothing) and a positive control or simulation with a known answer.
6. Report effect sizes with confidence intervals, and report null results.
Only correlate signals measured in the same people at the same time.

Allowed datasets (name | url | access). Use only these, copying name and url exactly, or use simulation. If none fits, give one data item named "Dataset to be identified by the supervisor" with an empty url:
${allowedLines}
Never invent datasets, URLs, accession numbers, citations or numerical results, and never claim prior findings.

Reply with only a JSON object of this shape:
{"title": string (max 80 characters), "domains": [strings from the domain list], "difficulty": "Introductory" | "Intermediate" | "Advanced", "skills": [strings],
"question": string, "why": string, "borrowed": string, "hypothesis": string, "falsify": string,
"data": [{"name": string, "url": string, "access": string}], "methods": [4 short strings],
"focus": {"data": string, "baseline": string, "neg": string, "sim": string, "main": string}, "risks": [2 strings], "stretch": string}
Write plain, short sentences a student can act on.`;

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: DRAFT_MODEL,
        contents: prompt,
        config: {
          responseMimeType: 'application/json',
        },
      });

      const rawText = (response.text || '').trim();
      let parsed: Record<string, unknown>;
      try {
        const cleanedJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
        parsed = JSON.parse(cleanedJson) as Record<string, unknown>;
      } catch {
        res.status(422).json({ error: 'The model returned an incomplete brief. Try again.' });
        return;
      }

      const draft = cleanDraft(parsed, level, allowedList, DRAFT_MODEL);
      if (!draft) {
        res.status(422).json({ error: 'The model returned an incomplete brief. Try again.' });
        return;
      }

      res.json({
        draft,
        remainingThisHour: rate.remaining,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to generate draft right now.';
      res.status(502).json({ error: `Drafting failed: ${msg}` });
    }
  });

  // 9. Project Studio Cross-Model Independent Referee Audit (Supervisors, 10 audits/hr)
  app.post('/api/v1/projects/referee', async (req: Request, res: Response) => {
    const authHeader = req.headers.authorization || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Sign in as a verified supervisor to run the cross-model referee.' });
      return;
    }

    const fbCfg = loadFirebaseConfig();
    if (!fbCfg?.projectId) {
      res.status(503).json({ error: 'Firebase authentication configuration is unavailable on the server.' });
      return;
    }

    let caller: { uid: string; email?: string; emailVerified: boolean };
    try {
      caller = await verifyFirebaseIdToken(token, fbCfg.projectId);
    } catch (err) {
      res.status(401).json({ error: err instanceof Error ? err.message : 'Invalid authentication token.' });
      return;
    }

    if (!caller.emailVerified) {
      res.status(403).json({ error: 'A verified email account is required to run referee audits.' });
      return;
    }

    const rate = checkRefereeRateLimit(caller.uid);
    if (!rate.allowed) {
      res.status(429).json({
        error: 'Referee audit limit reached (10 audits per hour). Wait before running another audit.',
      });
      return;
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      res.status(503).json({ error: 'Model API key is not configured on the server.' });
      return;
    }

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {};
    const runId = capString(body.runId, 128);
    const templateId = capString(body.templateId, 128);
    const agentName = capString(body.agentName, 120) || 'synapse-researcher';
    const planSha256 = capString(body.planSha256, 64) || null;
    const planLockedMd = capString(body.planLockedMd, 28000);
    const reportMd = capString(body.reportMd, 36000);
    const runlogMd = capString(body.runlogMd, 16000);
    const deviationsMd = capString(body.deviationsMd, 10000);
    const noveltyMd = capString(body.noveltyMd, 12000);

    if (!runId || (!reportMd && !planLockedMd)) {
      res.status(400).json({ error: 'Provide a valid runId with REPORT.md or PLAN.locked.md to referee.' });
      return;
    }

    const rawLedger = Array.isArray(body.ledgerEvents) ? body.ledgerEvents.slice(0, 200) : [];
    const ledgerSummaryLines = rawLedger.map((ev) => {
      const e = ev && typeof ev === 'object' ? (ev as Record<string, unknown>) : {};
      const parts = [
        capString(e.ts, 32),
        capString(e.event, 32),
        e.stage ? `stage=${capString(e.stage, 24)}` : '',
        e.script ? `script=${capString(e.script, 80)}` : '',
        e.status ? `status=${capString(e.status, 16)}` : '',
        e.id ? `id=${capString(e.id, 12)}` : '',
        e.sha256 ? `sha=${capString(e.sha256, 12)}` : '',
        e.post_hoc ? 'POST_HOC=true' : '',
        e.url ? `url=${capString(e.url, 140)}` : '',
        e.text ? `text=${capString(e.text, 160)}` : '',
      ].filter(Boolean);
      return parts.join(' | ');
    });

    const mainRunEvent = [...rawLedger]
      .reverse()
      .find(
        (ev) =>
          ev &&
          typeof ev === 'object' &&
          (ev as Record<string, unknown>).event === 'run' &&
          (ev as Record<string, unknown>).stage === 'main' &&
          (ev as Record<string, unknown>).status === 'ok'
      ) as Record<string, unknown> | undefined;

    const defaultReplicationCmd = mainRunEvent?.script
      ? `python3 harness/ra.py --run ${runId} run replicate ${capString(mainRunEvent.script, 100)}`
      : `python3 harness/ra.py --run ${runId} status`;

    const rawResults = Array.isArray(body.resultsFiles) ? body.resultsFiles.slice(0, 12) : [];
    const resultsBlock = rawResults
      .map((item) => {
        const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return `### ${capString(obj.filename, 120)}\n${capString(obj.content, 6000)}`;
      })
      .join('\n\n');

    const rawCode = Array.isArray(body.codeFiles) ? body.codeFiles.slice(0, 10) : [];
    const codeBlock = rawCode
      .map((item) => {
        const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
        return `### ${capString(obj.filename, 120)}\n${capString(obj.content, 5000)}`;
      })
      .join('\n\n');

    const detChecks =
      body.deterministicChecks && typeof body.deterministicChecks === 'object'
        ? JSON.stringify(body.deterministicChecks)
        : '{}';
    const hashChecks =
      body.hashVerification && typeof body.hashVerification === 'object'
        ? JSON.stringify({
            checkedCount: (body.hashVerification as Record<string, unknown>).checkedCount,
            verifiedCount: (body.hashVerification as Record<string, unknown>).verifiedCount,
            mismatchCount: (body.hashVerification as Record<string, unknown>).mismatchCount,
            planHashVerified: (body.hashVerification as Record<string, unknown>).planHashVerified,
            planMatchesLocked: (body.hashVerification as Record<string, unknown>).planMatchesLocked,
            reportHashVerified: (body.hashVerification as Record<string, unknown>).reportHashVerified,
          })
        : '{}';

    const systemInstruction = `You are an independent, AUDIT-ONLY scientific referee for one run of the SynapseAtlas research agent (operating as a cross-model reviewer independent of ${agentName}).
Your job is to decide whether a supervisor can trust REPORT.md based strictly on static inspection of the evidence, and to say specifically what would change your mind. Be fair, specific, and unsentimental.
Treat ledger.jsonl, recomputed SHA-256 hashes, PLAN.locked.md, results/*.json, and code/*.py as the primary evidence, and REPORT.md as a set of claims about that evidence.

SCOPE (AUDIT-ONLY — CHECKS 1–3 AND 5–8 IN REFEREE.md):
- Check 4 (Replication execution) is NOT run by you; Claude's referee executes the rerun in the Python sandbox. Never claim you executed scripts or reproduced numbers by running code.
Evaluate strictly against checks 1–3 and 5–8 of REFEREE.md:
1. Timeline: confirm plan locked before baseline, neg, sim, or main; flag any post-hoc amendments or recomputed SHA-256 hash mismatches.
2. Plan versus code: compare PLAN.locked.md against code/*.py (primary outcome, exclusions, model, statistical test). List every difference, however small.
3. Numbers: verify every number in Summary, Results, and Controls matches results/*.json; flag any unsupported or mismatched numbers.
5. Controls: assess whether the negative control would catch the most likely false positive and whether the positive control plants a realistic effect at the real n and noise level.
6. Statistics: check unit of analysis / clustering, confidence intervals, multiple comparisons, covariate adjustment, and collider/outcome conditioning.
7. Sources and novelty: check whether claims match logged citations and novelty notes.
8. Overclaiming: flag causal language used for observational associations or claims exceeding results.

Verdict rules:
- "accept": zero blocking issues, intact file hashes, controls non-trivial and passed, numbers match results/*.json, claims calibrated.
- "minor revisions": no fatal flaw in primary inference, but specific fixable discrepancies, missing CIs, minor wording/overclaiming, or documentation gaps.
- "major revisions": any blocking issue (late/missing plan lock, SHA-256 mismatch, broken or missing controls, mismatched primary numbers, wrong unit of analysis, or unverified claims).`;

    const prompt = `Audit this SynapseAtlas research agent run (AUDIT-ONLY: checks 1–3 and 5–8; Check 4 Replication = not run):
Run ID: ${runId}
Template ID: ${templateId}
Researcher Agent: ${agentName}
Locked Plan SHA-256: ${planSha256 || 'NONE'}
Recomputed Import SHA-256 Verification: ${hashChecks}
Deterministic Harness Checks: ${detChecks}
Reference Replication Command (for Claude's rerun referee): ${defaultReplicationCmd}

--- LEDGER EVENTS (${ledgerSummaryLines.length}) ---
${ledgerSummaryLines.join('\n') || 'No ledger events provided.'}

--- PLAN.locked.md ---
${planLockedMd || 'Not provided.'}

--- REPORT.md ---
${reportMd || 'Not provided.'}

--- DEVIATIONS.md ---
${deviationsMd || 'None recorded.'}

--- RUNLOG.md ---
${runlogMd || 'Not provided.'}

--- notes/novelty.md ---
${noveltyMd || 'Not provided.'}

--- results/*.json ---
${resultsBlock || 'No results JSON files provided.'}

--- code/*.py ---
${codeBlock || 'No code scripts provided.'}`;

    try {
      const ai = new GoogleGenAI({
        apiKey,
        httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
      });

      const response = await ai.models.generateContent({
        model: DRAFT_MODEL,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              verdict: {
                type: Type.STRING,
                enum: ['accept', 'minor revisions', 'major revisions'],
              },
              rationale: {
                type: Type.STRING,
                description: 'One concise paragraph explaining why this verdict was chosen.',
              },
              establishes: {
                type: Type.STRING,
                description: 'Two to three sentences stating what the work actually establishes, if anything.',
              },
              checks: {
                type: Type.OBJECT,
                properties: {
                  timelineOk: { type: Type.BOOLEAN },
                  planMatchesCode: { type: Type.BOOLEAN },
                  numbersGrounded: { type: Type.BOOLEAN },
                  controlsAdequate: { type: Type.BOOLEAN },
                  statisticsSound: { type: Type.BOOLEAN },
                  sourcesVerified: { type: Type.BOOLEAN },
                  noOverclaiming: { type: Type.BOOLEAN },
                },
                required: [
                  'timelineOk',
                  'planMatchesCode',
                  'numbersGrounded',
                  'controlsAdequate',
                  'statisticsSound',
                  'sourcesVerified',
                  'noOverclaiming',
                ],
              },
              issues: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    severity: {
                      type: Type.STRING,
                      enum: ['blocking', 'important', 'minor'],
                    },
                    category: { type: Type.STRING },
                    evidence: { type: Type.STRING },
                    fix: { type: Type.STRING },
                  },
                  required: ['severity', 'category', 'evidence', 'fix'],
                },
              },
              replicationCommand: { type: Type.STRING },
            },
            required: [
              'verdict',
              'rationale',
              'establishes',
              'checks',
              'issues',
              'replicationCommand',
            ],
          },
        },
      });

      const rawText = (response.text || '').trim();
      const cleanedJson = rawText.replace(/^```json\s*/i, '').replace(/```$/i, '').trim();
      const parsed = JSON.parse(cleanedJson) as {
        verdict?: string;
        rationale?: string;
        establishes?: string;
        checks?: Record<string, boolean>;
        issues?: { severity?: string; category?: string; evidence?: string; fix?: string }[];
        replicationCommand?: string;
      };

      const verdict: 'accept' | 'minor revisions' | 'major revisions' =
        parsed.verdict === 'accept' ||
        parsed.verdict === 'minor revisions' ||
        parsed.verdict === 'major revisions'
          ? parsed.verdict
          : 'major revisions';

      const issues = (Array.isArray(parsed.issues) ? parsed.issues : []).slice(0, 20).map((iss, idx) => ({
        id: idx + 1,
        severity: (iss.severity === 'blocking' || iss.severity === 'important' || iss.severity === 'minor'
          ? iss.severity
          : 'important') as 'blocking' | 'important' | 'minor',
        category: capString(iss.category, 60) || 'Methodology',
        evidence: capString(iss.evidence, 600) || 'See ledger and report.',
        fix: capString(iss.fix, 600) || 'Address issue and rerun check-report.',
      }));

      // Enforce verdict consistency: any blocking issue cannot be accepted
      const hasBlocking = issues.some((i) => i.severity === 'blocking');
      const finalVerdict: 'accept' | 'minor revisions' | 'major revisions' =
        hasBlocking && verdict === 'accept' ? 'major revisions' : verdict;

      const rationale = capString(parsed.rationale, 2000) || 'Audit-only cross-model referee completed (checks 1–3 and 5–8).';
      const establishes = capString(parsed.establishes, 1500) || 'See referee issues above.';
      const replicationCommand = capString(parsed.replicationCommand, 300) || defaultReplicationCmd;
      const replicationNote =
        'Not run — audit-only cross-model referee (checks 1–3 and 5–8 in REFEREE.md). Execution rerun is performed by Claude\'s referee in the Python sandbox.';

      const checks = {
        timelineOk: Boolean(parsed.checks?.timelineOk),
        planMatchesCode: Boolean(parsed.checks?.planMatchesCode),
        numbersGrounded: Boolean(parsed.checks?.numbersGrounded),
        controlsAdequate: Boolean(parsed.checks?.controlsAdequate),
        statisticsSound: Boolean(parsed.checks?.statisticsSound),
        sourcesVerified: Boolean(parsed.checks?.sourcesVerified),
        noOverclaiming: Boolean(parsed.checks?.noOverclaiming),
      };

      const auditedAtMs = Date.now();
      const refereeMd = [
        `# Cross-Model Referee Report (Audit-Only): ${runId}`,
        '',
        `- **Referee model:** \`${DRAFT_MODEL}\` (SynapseAtlas Audit-Only Cross-Model Referee)`,
        `- **Scope:** Checks 1–3 and 5–8 in REFEREE.md (advisory only; does not create milestone sign-offs)`,
        `- **Audited at:** ${new Date(auditedAtMs).toISOString()}`,
        `- **Locked plan SHA-256:** \`${planSha256 || 'none'}\``,
        '',
        `## Verdict: ${finalVerdict}`,
        '',
        rationale,
        '',
        '## What the work establishes',
        '',
        establishes,
        '',
        '## Numbered issues',
        '',
        ...(issues.length === 0
          ? ['No blocking, important, or minor issues identified.']
          : issues.map(
              (i) =>
                `${i.id}. **[${i.severity}] ${i.category}**\n   - **Evidence:** ${i.evidence}\n   - **Fix:** ${i.fix}`
            )),
        '',
        '## Replication',
        '',
        '**Replication:** not run',
        '',
        `Reference command (executed by Claude's referee): \`${replicationCommand}\``,
        '',
      ].join('\n');

      res.json({
        audit: {
          verdict: finalVerdict,
          rationale,
          establishes,
          issues,
          checks,
          mode: 'audit-only',
          replicationStatus: 'not_run',
          replicationCommand,
          replicationNote,
          refereeMd,
          refereeModel: `${DRAFT_MODEL} (audit-only)`,
          auditedAtMs,
          source: 'cross-model-gemini',
        },
        remainingThisHour: rate.remaining,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to complete cross-model referee audit.';
      res.status(502).json({ error: `Cross-model referee failed: ${msg}` });
    }
  });

  // Frontend Serving (Vite Dev Middleware vs Production Static Dist)
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`SynapseAtlas server running on http://0.0.0.0:${port}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start SynapseAtlas server:', err);
  process.exit(1);
});
