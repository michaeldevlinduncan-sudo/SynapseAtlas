import {
  BOARD_STATUS_ORDER,
  MILESTONE_SKELETON,
  PROJECT_STUDIO_DOMAINS,
  RIGOUR_ITEMS,
  type Brief,
  type CheckIn,
  type DerivedProjectStatus,
  type Level,
  type MilestoneKey,
  type ProjectMilestone,
  type RigourEntry,
  type RigourKey,
  type StudentProject,
  type SynapseAtlasStudentProjectExportV01,
} from '../types/projectStudio';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export function todayIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function parseLocalDate(yyyyMmDd: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(yyyyMmDd.trim());
  if (!match) return new Date();
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
}

export function startOfLocalDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
}

/**
 * Current week: floor((today - startDate) / 7 days) + 1, or 0 before start.
 */
export function computeCurrentWeek(startDate: string, now = new Date()): number {
  const start = parseLocalDate(startDate);
  const today = startOfLocalDay(now);
  const diffDays = Math.floor((today.getTime() - start.getTime()) / MS_PER_DAY);
  if (diffDays < 0) return 0;
  return Math.floor(diffDays / 7) + 1;
}

/**
 * Milestone due date: startDate + (week * 7 - 1) days.
 */
export function computeMilestoneDueDate(startDate: string, week: number): Date {
  const start = parseLocalDate(startDate);
  const offsetDays = Math.max(0, week * 7 - 1);
  return new Date(start.getTime() + offsetDays * MS_PER_DAY);
}

export function formatShortDayMonth(date: Date): string {
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
}

export function formatIsoShortDate(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function countOverdueMilestones(project: StudentProject, now = new Date()): number {
  if (project.status === 'completed' || project.status === 'archived') return 0;
  const today = startOfLocalDay(now);
  let overdue = 0;
  for (const m of project.milestones) {
    const done = Boolean(project.progress?.[m.key]?.done);
    if (done) continue;
    const due = computeMilestoneDueDate(project.startDate, m.week);
    if (due.getTime() < today.getTime()) {
      overdue++;
    }
  }
  return overdue;
}

/**
 * Exact derived status precedence (first match wins):
 * 1. status is completed -> Completed
 * 2. status is paused -> Paused
 * 3. Today is before startDate -> Not started
 * 4. Latest check-in has blocked true -> Blocked
 * 5. A milestone not done is past its due date, OR > 10 days since last check-in (or start if none) -> Needs attention
 * 6. Otherwise -> On track
 */
export function computeProjectStatus(
  project: StudentProject,
  latestCheckIn: CheckIn | null,
  now = new Date()
): DerivedProjectStatus {
  if (project.status === 'completed') return 'Completed';
  if (project.status === 'paused') return 'Paused';

  const start = parseLocalDate(project.startDate);
  const today = startOfLocalDay(now);
  if (today.getTime() < start.getTime()) return 'Not started';

  if (latestCheckIn?.blocked === true) return 'Blocked';

  const overdueCount = countOverdueMilestones(project, now);
  if (overdueCount > 0) return 'Needs attention';

  const referenceMs = latestCheckIn ? latestCheckIn.createdAtMs : start.getTime();
  const daysSinceActivity = (now.getTime() - referenceMs) / MS_PER_DAY;
  if (daysSinceActivity > 10) return 'Needs attention';

  return 'On track';
}

export function getNextMilestoneSummary(
  project: StudentProject,
  now = new Date()
): { text: string; overdueCount: number } {
  const overdueCount = countOverdueMilestones(project, now);
  if (overdueCount > 0) {
    return { text: `${overdueCount} overdue`, overdueCount };
  }
  const nextPending = project.milestones.find((m) => !project.progress?.[m.key]?.done);
  if (!nextPending) {
    return { text: 'All milestones done', overdueCount: 0 };
  }
  const due = computeMilestoneDueDate(project.startDate, nextPending.week);
  return { text: `due ${formatShortDayMonth(due)}`, overdueCount: 0 };
}

export function sortProjectsByDerivedStatus<T extends { derivedStatus: DerivedProjectStatus; project: StudentProject }>(
  rows: T[]
): T[] {
  return [...rows].sort((a, b) => {
    const orderDiff = BOARD_STATUS_ORDER[a.derivedStatus] - BOARD_STATUS_ORDER[b.derivedStatus];
    if (orderDiff !== 0) return orderDiff;
    return a.project.title.localeCompare(b.project.title);
  });
}

export function buildMilestonesForBrief(brief: Brief, level: Level): ProjectMilestone[] {
  return MILESTONE_SKELETON.map((step) => ({
    key: step.key,
    title: step.title,
    week: level === 'MSc' ? step.weekMSc : step.weekUG,
    focus: brief.focus?.[step.key]?.trim() || step.defaultFocus,
  }));
}

export function buildInitialRigour(): Record<RigourKey, RigourEntry> {
  const out = {} as Record<RigourKey, RigourEntry>;
  for (const item of RIGOUR_ITEMS) {
    out[item.key] = { state: 'todo', evidence: '' };
  }
  return out;
}

export function briefMarkdown(brief: Brief, level: Level): string {
  const milestones = buildMilestonesForBrief(brief, level);
  const headerMeta = [level, brief.domains.join(', '), brief.difficulty || 'Intermediate'].join(' · ');

  const lines: string[] = [
    `# ${brief.title}`,
    '',
    headerMeta,
    '',
    '## 1. Question',
    brief.question,
    '',
    '## 2. Why it matters',
    brief.why || 'Not specified.',
    '',
    '## 3. Idea borrowed from another field',
    brief.borrowed || 'Not specified.',
    '',
    '## 4. Hypothesis and what would prove it wrong',
    `- **Hypothesis:** ${brief.hypothesis}`,
    `- **Falsification:** ${brief.falsify || 'Not specified.'}`,
    '',
    '## 5. Data',
    ...brief.data.map((d) => {
      const linkText = d.url ? `${d.url}` : 'No URL (simulation or supervisor-identified)';
      const flag = d.url && !d.verified ? ' [Unverified link]' : '';
      return `- ${d.name} (${d.access}) — ${linkText}${flag}`;
    }),
    '',
    '## 6. Methods',
    ...brief.methods.map((m, i) => `${i + 1}. ${m}`),
    '',
    `## 7. Milestones (${level})`,
    ...milestones.map((m) => `- Week ${m.week}: ${m.title}. ${m.focus}`),
    '',
    '## 8. Risks',
    ...brief.risks.map((r) => `- ${r}`),
    '',
  ];

  if (brief.stretch) {
    lines.push('## 9. Extension', brief.stretch, '');
  }
  if (brief.lesson || brief.provenance) {
    lines.push('## 10. Lesson from pilot work & provenance');
    if (brief.lesson) lines.push(brief.lesson);
    if (brief.provenance) lines.push(`Provenance: ${brief.provenance}`);
    lines.push('');
  }

  lines.push(
    '## Rigour checklist',
    ...RIGOUR_ITEMS.map((item) => `- [ ] ${item.title} (${item.key})`)
  );

  return lines.join('\n');
}

export function briefToSynapseAtlasJson(brief: Brief, level: Level): SynapseAtlasStudentProjectExportV01 {
  const milestones = buildMilestonesForBrief(brief, level);
  return {
    schema: 'synapseatlas.student-project/0.1',
    source: 'SynapseAtlas Project Studio',
    title: brief.title,
    level,
    domains: brief.domains,
    question: brief.question,
    why: brief.why,
    hypothesis: brief.hypothesis,
    falsification: brief.falsify,
    borrowedIdea: brief.borrowed,
    skills: brief.skills,
    difficulty: brief.difficulty,
    kind: brief.kind,
    methods: brief.methods,
    risks: brief.risks,
    stretch: brief.stretch,
    datasets: brief.data.map((d) => ({
      name: d.name,
      url: d.url,
      access: d.access,
      linkVerified: Boolean(d.verified),
    })),
    milestones: milestones.map((m) => ({
      key: m.key,
      title: m.title,
      week: m.week,
      focus: m.focus,
    })),
    rigourChecklist: RIGOUR_ITEMS.map((r) => r.key),
  };
}

/**
 * Import a synapseatlas.student-project/0.1 JSON brief into a cohort library.
 * Always sets origin: "supervisor" and recomputes verified strictly against allowedVerifiedUrls.
 * Never trusts an incoming linkVerified flag.
 */
export function parseImportedBriefJson(rawJson: string, allowedVerifiedUrls: Set<string>): Brief {
  const parsed = JSON.parse(rawJson) as Record<string, unknown>;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('JSON file does not contain a valid brief object.');
  }

  const title = typeof parsed.title === 'string' ? parsed.title.trim().slice(0, 180) : '';
  const question = typeof parsed.question === 'string' ? parsed.question.trim().slice(0, 1500) : '';
  const hypothesis = typeof parsed.hypothesis === 'string' ? parsed.hypothesis.trim().slice(0, 1500) : '';
  if (!title || !question || !hypothesis) {
    throw new Error('Imported JSON must include title, question, and hypothesis.');
  }

  const rawDomains = Array.isArray(parsed.domains) ? parsed.domains : [];
  const validDomains = rawDomains
    .map((d) => (typeof d === 'string' ? d.trim() : ''))
    .filter((d) => (PROJECT_STUDIO_DOMAINS as string[]).includes(d));
  const domains = validDomains.length > 0 ? Array.from(new Set(validDomains)) : ['Neuroscience'];

  const level: Level = parsed.level === 'MSc' ? 'MSc' : 'UG';
  const rawDatasets = Array.isArray(parsed.datasets)
    ? parsed.datasets
    : Array.isArray(parsed.data)
    ? parsed.data
    : [];

  const data = rawDatasets.slice(0, 5).map((item) => {
    const obj = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    const name = typeof obj.name === 'string' && obj.name.trim() ? obj.name.trim().slice(0, 160) : 'Supervisor-identified dataset';
    const rawUrl = typeof obj.url === 'string' ? obj.url.trim() : '';
    const url = rawUrl.startsWith('https://') ? rawUrl.slice(0, 500) : null;
    const access = typeof obj.access === 'string' && obj.access.trim() ? obj.access.trim().slice(0, 100) : url ? 'Open' : 'Simulation';
    // Never trust incoming linkVerified; strictly recompute
    const verified = Boolean(url && allowedVerifiedUrls.has(url));
    return { name, url, access, verified };
  });

  const finalData =
    data.length > 0
      ? data
      : [{ name: 'Dataset to be identified by the supervisor', url: null, access: 'Simulation', verified: false }];

  const focus: Partial<Record<MilestoneKey, string>> = {};
  if (Array.isArray(parsed.milestones)) {
    for (const m of parsed.milestones) {
      if (m && typeof m === 'object') {
        const key = (m as { key?: string }).key as MilestoneKey | undefined;
        const focusText = (m as { focus?: string }).focus;
        if (key && typeof focusText === 'string' && focusText.trim()) {
          focus[key] = focusText.trim().slice(0, 400);
        }
      }
    }
  } else if (parsed.focus && typeof parsed.focus === 'object') {
    for (const [k, v] of Object.entries(parsed.focus as Record<string, unknown>)) {
      if (typeof v === 'string' && v.trim()) {
        focus[k as MilestoneKey] = v.trim().slice(0, 400);
      }
    }
  }

  const hasUrl = finalData.some((d) => Boolean(d.url));

  return {
    title,
    domains,
    levels: [level],
    difficulty:
      parsed.difficulty === 'Introductory' || parsed.difficulty === 'Intermediate' || parsed.difficulty === 'Advanced'
        ? parsed.difficulty
        : 'Intermediate',
    skills: Array.isArray(parsed.skills)
      ? parsed.skills.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5)
      : [],
    kind: hasUrl ? 'open' : 'sim',
    question,
    why: typeof parsed.why === 'string' ? parsed.why.trim().slice(0, 1500) : '',
    borrowed:
      typeof parsed.borrowedIdea === 'string'
        ? parsed.borrowedIdea.trim().slice(0, 1500)
        : typeof parsed.borrowed === 'string'
        ? parsed.borrowed.trim().slice(0, 1500)
        : '',
    hypothesis,
    falsify:
      typeof parsed.falsification === 'string'
        ? parsed.falsification.trim().slice(0, 1500)
        : typeof parsed.falsify === 'string'
        ? parsed.falsify.trim().slice(0, 1500)
        : '',
    data: finalData,
    methods: Array.isArray(parsed.methods)
      ? parsed.methods.filter((m): m is string => typeof m === 'string' && m.trim().length > 0).slice(0, 6)
      : [],
    focus,
    risks: Array.isArray(parsed.risks)
      ? parsed.risks.filter((r): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 4)
      : [],
    stretch: typeof parsed.stretch === 'string' ? parsed.stretch.trim().slice(0, 1000) : undefined,
    provenance: `Imported by supervisor (${todayIsoDate()})`,
    origin: 'supervisor',
  };
}

/**
 * Generates a cryptographic invite code (>= 12 chars) using crypto.getRandomValues.
 */
export function generateSecureInviteCode(length = 16): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(Math.max(12, length));
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}
