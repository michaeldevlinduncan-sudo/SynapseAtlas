import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  buildInitialRigour,
  buildMilestonesForBrief,
  generateSecureInviteCode,
} from './projectStudioUtils';
import type {
  AgentRefereeAudit,
  AgentRunBundle,
  AgentRunSummary,
  Assessment,
  Brief,
  CheckIn,
  Cohort,
  CohortInvite,
  CohortMember,
  Feedback,
  Level,
  MilestoneKey,
  MilestoneProgress,
  ProjectLifecycleStatus,
  ProjectStudioContentSeed,
  RefereeVerdict,
  RigourEntry,
  RigourKey,
  SignOff,
  StudentProject,
} from '../types/projectStudio';
import type { AuditAction } from '../types/synapse';

type AuditLogger = (action: AuditAction, targetId: string, summary: string, sha256?: string) => Promise<void>;

function toMs(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = (val as { seconds?: number }).seconds;
    if (typeof s === 'number') return s * 1000;
  }
  return Date.now();
}

export function sanitizeFsId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return cleaned.length > 0 ? cleaned : `ps_${Date.now()}`;
}

function mapBrief(id: string, d: Record<string, unknown>, cohortId?: string): Brief {
  return {
    id,
    title: String(d.title || 'Untitled brief'),
    domains: Array.isArray(d.domains) ? d.domains.map(String) : [],
    levels: Array.isArray(d.levels) ? (d.levels as Level[]) : ['UG'],
    difficulty:
      d.difficulty === 'Introductory' || d.difficulty === 'Intermediate' || d.difficulty === 'Advanced'
        ? d.difficulty
        : undefined,
    skills: Array.isArray(d.skills) ? d.skills.map(String) : [],
    kind: d.kind === 'sim' ? 'sim' : 'open',
    question: String(d.question || ''),
    why: String(d.why || ''),
    borrowed: String(d.borrowed || ''),
    hypothesis: String(d.hypothesis || ''),
    falsify: String(d.falsify || ''),
    data: Array.isArray(d.data)
      ? d.data.map((item) => {
          const obj = (item || {}) as Record<string, unknown>;
          return {
            name: String(obj.name || ''),
            url: typeof obj.url === 'string' && obj.url.startsWith('https://') ? obj.url : null,
            access: String(obj.access || ''),
            verified: Boolean(obj.verified),
            catalogId: typeof obj.catalogId === 'string' ? obj.catalogId : undefined,
          };
        })
      : [],
    methods: Array.isArray(d.methods) ? d.methods.map(String) : [],
    focus: (d.focus && typeof d.focus === 'object' ? d.focus : {}) as Partial<Record<MilestoneKey, string>>,
    risks: Array.isArray(d.risks) ? d.risks.map(String) : [],
    stretch: typeof d.stretch === 'string' ? d.stretch : undefined,
    lesson: typeof d.lesson === 'string' ? d.lesson : undefined,
    provenance: typeof d.provenance === 'string' ? d.provenance : undefined,
    origin:
      d.origin === 'curated' || d.origin === 'supervisor' || d.origin === 'llm-draft'
        ? d.origin
        : 'curated',
    reviewedBy: typeof d.reviewedBy === 'string' ? d.reviewedBy : undefined,
    reviewedAtMs: d.reviewedAt ? toMs(d.reviewedAt) : undefined,
    cohortId,
  };
}

function serializeBriefForFirestore(brief: Brief): Record<string, unknown> {
  const out: Record<string, unknown> = {
    title: brief.title.trim().slice(0, 180),
    domains: brief.domains.slice(0, 7),
    levels: brief.levels.length > 0 ? brief.levels.slice(0, 2) : ['UG'],
    skills: brief.skills.slice(0, 10),
    kind: brief.kind === 'sim' ? 'sim' : 'open',
    question: brief.question.trim().slice(0, 1500),
    why: brief.why.trim().slice(0, 2000),
    borrowed: brief.borrowed.trim().slice(0, 1500),
    hypothesis: brief.hypothesis.trim().slice(0, 1500),
    falsify: brief.falsify.trim().slice(0, 1500),
    data: brief.data.slice(0, 6).map((d) => ({
      name: d.name.trim().slice(0, 160),
      url: d.url && d.url.startsWith('https://') ? d.url.trim().slice(0, 500) : null,
      access: d.access.trim().slice(0, 100),
      verified: Boolean(d.verified),
      ...(d.catalogId ? { catalogId: d.catalogId } : {}),
    })),
    methods: brief.methods.slice(0, 10),
    focus: brief.focus || {},
    risks: brief.risks.slice(0, 8),
    origin: brief.origin,
  };
  if (brief.id) out.id = brief.id;
  if (brief.difficulty) out.difficulty = brief.difficulty;
  if (brief.stretch) out.stretch = brief.stretch.slice(0, 1500);
  if (brief.lesson) out.lesson = brief.lesson.slice(0, 2000);
  if (brief.provenance) out.provenance = brief.provenance.slice(0, 300);
  if (brief.reviewedBy) out.reviewedBy = brief.reviewedBy;
  if (brief.reviewedAtMs) out.reviewedAt = Timestamp.fromMillis(brief.reviewedAtMs);
  return out;
}

function mapProject(id: string, cohortId: string, d: Record<string, unknown>): StudentProject {
  const rawProgress = (d.progress && typeof d.progress === 'object' ? d.progress : {}) as Record<
    string,
    { done?: boolean; doneAt?: unknown }
  >;
  const progress: StudentProject['progress'] = {};
  for (const [k, v] of Object.entries(rawProgress)) {
    progress[k as MilestoneKey] = {
      done: Boolean(v?.done),
      doneAtMs: v?.doneAt ? toMs(v.doneAt) : null,
    };
  }

  const rawRigour = (d.rigour && typeof d.rigour === 'object' ? d.rigour : {}) as Record<
    string,
    { state?: string; evidence?: string }
  >;
  const rigour = buildInitialRigour();
  for (const key of Object.keys(rigour) as RigourKey[]) {
    const incoming = rawRigour[key];
    if (incoming) {
      const s = incoming.state;
      rigour[key] = {
        state: s === 'todo' || s === 'doing' || s === 'done' || s === 'na' ? s : 'todo',
        evidence: typeof incoming.evidence === 'string' ? incoming.evidence : '',
      };
    }
  }

  let agentRun: AgentRunSummary | undefined;
  if (d.agentRun && typeof d.agentRun === 'object') {
    const ar = d.agentRun as Record<string, unknown>;
    const v = ar.refereeVerdict;
    const refereeVerdict: RefereeVerdict =
      v === 'accept' || v === 'minor revisions' || v === 'major revisions' ? v : 'pending';
    agentRun = {
      runId: String(ar.runId || ''),
      templateId: String(ar.templateId || ''),
      agentName: String(ar.agentName || 'synapse-researcher'),
      agentModel: String(ar.agentModel || 'Agent'),
      planSha256: typeof ar.planSha256 === 'string' ? ar.planSha256 : null,
      planVersionsCount: Number(ar.planVersionsCount || 0),
      planPostHocAmended: Boolean(ar.planPostHocAmended),
      ledgerEventCount: Number(ar.ledgerEventCount || 0),
      fetchCount: Number(ar.fetchCount || 0),
      failedRunCount: Number(ar.failedRunCount || 0),
      deviationCount: Number(ar.deviationCount || 0),
      citeCount: Number(ar.citeCount || 0),
      checkReportPassed: Boolean(ar.checkReportPassed),
      replicationMatched: Boolean(ar.replicationMatched),
      hashVerifiedCount: Number(ar.hashVerifiedCount || 0),
      hashMismatchCount: Number(ar.hashMismatchCount || 0),
      refereeVerdict,
      refereeCount: Number(ar.refereeCount ?? (refereeVerdict === 'pending' ? 0 : 1)),
      hasAcceptVerdict:
        typeof ar.hasAcceptVerdict === 'boolean' ? ar.hasAcceptVerdict : refereeVerdict === 'accept',
      hasMajorRevisions:
        typeof ar.hasMajorRevisions === 'boolean'
          ? ar.hasMajorRevisions
          : refereeVerdict === 'major revisions',
      refereeModel: typeof ar.refereeModel === 'string' ? ar.refereeModel : undefined,
      refereeAtMs: typeof ar.refereeAtMs === 'number' ? ar.refereeAtMs : undefined,
      promotedStudyId: typeof ar.promotedStudyId === 'string' ? ar.promotedStudyId : undefined,
      importedAtMs: Number(ar.importedAtMs || Date.now()),
    };
  }

  return {
    id,
    cohortId,
    title: String(d.title || ''),
    level: d.level === 'MSc' ? 'MSc' : 'UG',
    templateId: typeof d.templateId === 'string' ? d.templateId : null,
    brief: mapBrief(typeof d.templateId === 'string' ? d.templateId : id, (d.brief || {}) as Record<string, unknown>, cohortId),
    studentUids: Array.isArray(d.studentUids) ? d.studentUids.map(String) : [],
    supervisorUids: Array.isArray(d.supervisorUids) ? d.supervisorUids.map(String) : [],
    startDate: String(d.startDate || ''),
    status:
      d.status === 'active' || d.status === 'paused' || d.status === 'completed' || d.status === 'archived'
        ? d.status
        : 'active',
    milestones: Array.isArray(d.milestones)
      ? d.milestones.map((m) => {
          const obj = (m || {}) as Record<string, unknown>;
          return {
            key: obj.key as MilestoneKey,
            title: String(obj.title || ''),
            week: Number(obj.week || 1),
            focus: String(obj.focus || ''),
          };
        })
      : [],
    progress,
    rigour,
    ...(agentRun ? { agentRun } : {}),
    createdBy: String(d.createdBy || ''),
    createdAtMs: toMs(d.createdAt),
    updatedAtMs: toMs(d.updatedAt),
  };
}

// -----------------------------------------------------------------------------
// Public Display Name Resolution (/users/{uid}/public/profile)
// Never store names/emails inside project documents
// -----------------------------------------------------------------------------
const displayNameCache = new Map<string, string>();

export async function resolvePublicDisplayNames(uids: string[]): Promise<Record<string, string>> {
  const unique = Array.from(new Set(uids.filter(Boolean)));
  const out: Record<string, string> = {};
  const missing: string[] = [];

  for (const uid of unique) {
    const cached = displayNameCache.get(uid);
    if (cached) {
      out[uid] = cached;
    } else {
      missing.push(uid);
    }
  }

  await Promise.all(
    missing.map(async (uid) => {
      try {
        const snap = await getDoc(doc(db, 'users', uid, 'public', 'profile'));
        const name = snap.exists()
          ? String(snap.data().displayName || `Member ${uid.slice(0, 6)}`)
          : `Member ${uid.slice(0, 6)}`;
        displayNameCache.set(uid, name);
        out[uid] = name;
      } catch {
        out[uid] = `Member ${uid.slice(0, 6)}`;
      }
    })
  );

  return out;
}

// -----------------------------------------------------------------------------
// Curated Library Templates (/projectTemplates/{tid})
// -----------------------------------------------------------------------------
export function subscribeCuratedTemplates(onData: (templates: Brief[]) => void): () => void {
  return onSnapshot(
    query(collection(db, 'projectTemplates'), limit(50)),
    (snap) => {
      const items = snap.docs
        .map((d) => mapBrief(d.id, d.data()))
        .sort((a, b) => a.title.localeCompare(b.title));
      onData(items);
    },
    (err) => {
      console.warn('Unable to load /projectTemplates:', err);
      onData([]);
    }
  );
}

export async function seedCuratedTemplatesFromContentJson(seed: ProjectStudioContentSeed): Promise<number> {
  if (!seed || !Array.isArray(seed.templates) || seed.templates.length === 0) {
    throw new Error('JSON file must include a non-empty "templates" array.');
  }
  let count = 0;
  for (let i = 0; i < seed.templates.length; i++) {
    const raw = seed.templates[i];
    const tid = sanitizeFsId(raw.id || `template_${String(i + 1).padStart(2, '0')}`);
    const payload = serializeBriefForFirestore({
      ...raw,
      id: tid,
      origin: 'curated',
    });
    const path = `projectTemplates/${tid}`;
    try {
      await setDoc(doc(db, 'projectTemplates', tid), payload);
      count++;
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
  }
  return count;
}

// -----------------------------------------------------------------------------
// Cohorts, Members & Invites
// -----------------------------------------------------------------------------
export interface UserCohortSummary {
  cohort: Cohort;
  myRole: 'supervisor' | 'student';
}

export async function loadUserCohorts(uid: string): Promise<UserCohortSummary[]> {
  const refsSnap = await getDocs(collection(db, 'users', uid, 'cohortRefs'));
  const results: UserCohortSummary[] = [];

  await Promise.all(
    refsSnap.docs.map(async (refDoc) => {
      const cid = refDoc.id;
      try {
        const [cohortSnap, memberSnap] = await Promise.all([
          getDoc(doc(db, 'cohorts', cid)),
          getDoc(doc(db, 'cohorts', cid, 'members', uid)),
        ]);
        if (!cohortSnap.exists() || !memberSnap.exists()) return;
        const cData = cohortSnap.data();
        const mData = memberSnap.data();
        results.push({
          cohort: {
            id: cohortSnap.id,
            name: String(cData.name || 'Untitled Cohort'),
            institution: typeof cData.institution === 'string' ? cData.institution : undefined,
            createdBy: String(cData.createdBy || ''),
            createdAtMs: toMs(cData.createdAt),
            archivedAtMs: cData.archivedAt ? toMs(cData.archivedAt) : undefined,
            retentionMonths: typeof cData.retentionMonths === 'number' ? cData.retentionMonths : 12,
          },
          myRole: mData.role === 'supervisor' ? 'supervisor' : 'student',
        });
      } catch {
        // User may have been removed from this cohort
      }
    })
  );

  return results.sort((a, b) => b.cohort.createdAtMs - a.cohort.createdAtMs);
}

export async function createCohort(
  uid: string,
  name: string,
  institution: string,
  logAudit: AuditLogger
): Promise<Cohort> {
  const cid = sanitizeFsId(`cohort_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const cleanName = name.trim().slice(0, 120);
  const cleanInst = institution.trim().slice(0, 120);
  if (cleanName.length < 2) throw new Error('Cohort name must be at least 2 characters.');

  // Step 1: Create cohort document (must exist before member rule evaluates get(cohortPath))
  const cohortPayload: Record<string, unknown> = {
    name: cleanName,
    createdBy: uid,
    createdAt: serverTimestamp(),
    retentionMonths: 12,
  };
  if (cleanInst) cohortPayload.institution = cleanInst;

  try {
    await setDoc(doc(db, 'cohorts', cid), cohortPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `cohorts/${cid}`);
  }

  // Step 2: Add creator as supervisor
  try {
    await setDoc(doc(db, 'cohorts', cid, 'members', uid), {
      role: 'supervisor',
      addedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `cohorts/${cid}/members/${uid}`);
  }

  // Step 3: Index in owner's cohortRefs
  try {
    await setDoc(doc(db, 'users', uid, 'cohortRefs', cid), {
      cohortId: cid,
      role: 'supervisor',
      joinedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/cohortRefs/${cid}`);
  }

  await logAudit('cohort.member_added', cid, `Created cohort "${cleanName}" and joined as supervisor`);

  return {
    id: cid,
    name: cleanName,
    institution: cleanInst || undefined,
    createdBy: uid,
    createdAtMs: Date.now(),
    retentionMonths: 12,
  };
}

export async function joinCohortWithInvite(
  uid: string,
  cohortId: string,
  inviteCode: string,
  logAudit: AuditLogger
): Promise<{ cohortId: string; role: 'supervisor' | 'student' }> {
  const cid = sanitizeFsId(cohortId.trim());
  const code = inviteCode.trim();
  if (code.length < 12) {
    throw new Error('Invite codes are at least 12 characters long.');
  }

  const invitePath = `cohorts/${cid}/invites/${code}`;
  let inviteData: Record<string, unknown> | undefined;
  try {
    const snap = await getDoc(doc(db, 'cohorts', cid, 'invites', code));
    if (!snap.exists()) {
      throw new Error('Invite code was not found or has been revoked.');
    }
    inviteData = snap.data();
  } catch (err) {
    if (err instanceof Error && err.message.includes('not found')) throw err;
    handleFirestoreError(err, OperationType.GET, invitePath);
  }

  const role: 'supervisor' | 'student' = inviteData?.role === 'supervisor' ? 'supervisor' : 'student';
  const expiresAtMs = toMs(inviteData?.expiresAt);
  if (expiresAtMs <= Date.now()) {
    throw new Error('This invite code has expired. Ask a supervisor for a new code.');
  }

  const memberPath = `cohorts/${cid}/members/${uid}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'members', uid), {
      role,
      inviteCode: code,
      addedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, memberPath);
  }

  try {
    await setDoc(doc(db, 'users', uid, 'cohortRefs', cid), {
      cohortId: cid,
      role,
      joinedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `users/${uid}/cohortRefs/${cid}`);
  }

  await logAudit('cohort.member_added', cid, `Joined cohort ${cid} as ${role} using invite code`);

  return { cohortId: cid, role };
}

export function subscribeCohortMembers(cid: string, onData: (members: CohortMember[]) => void): () => void {
  return onSnapshot(
    collection(db, 'cohorts', cid, 'members'),
    (snap) => {
      const list: CohortMember[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          uid: d.id,
          role: data.role === 'supervisor' ? 'supervisor' : 'student',
          addedAtMs: toMs(data.addedAt),
          inviteCode: typeof data.inviteCode === 'string' ? data.inviteCode : undefined,
        };
      });
      onData(list.sort((a, b) => (a.role === b.role ? a.addedAtMs - b.addedAtMs : a.role === 'supervisor' ? -1 : 1)));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/members`)
  );
}

export async function removeCohortMember(cid: string, targetUid: string, logAudit: AuditLogger): Promise<void> {
  const path = `cohorts/${cid}/members/${targetUid}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'members', targetUid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
  await logAudit('cohort.member_removed', cid, `Removed member ${targetUid.slice(0, 8)} from cohort ${cid}`);
}

export function subscribeCohortInvites(cid: string, onData: (invites: CohortInvite[]) => void): () => void {
  return onSnapshot(
    collection(db, 'cohorts', cid, 'invites'),
    (snap) => {
      const list: CohortInvite[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          code: d.id,
          role: data.role === 'supervisor' ? 'supervisor' : 'student',
          createdBy: String(data.createdBy || ''),
          expiresAtMs: toMs(data.expiresAt),
          label: typeof data.label === 'string' ? data.label : undefined,
        };
      });
      onData(list.sort((a, b) => b.expiresAtMs - a.expiresAtMs));
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/invites`)
  );
}

export async function createCohortInvite(
  cid: string,
  creatorUid: string,
  role: 'supervisor' | 'student',
  expiryDays: number,
  label: string,
  logAudit: AuditLogger
): Promise<CohortInvite> {
  const code = generateSecureInviteCode(16);
  const clampedDays = Math.max(1, Math.min(90, Math.round(expiryDays || 14)));
  const expiresAtMs = Date.now() + clampedDays * 24 * 60 * 60 * 1000;
  const payload: Record<string, unknown> = {
    role,
    createdBy: creatorUid,
    expiresAt: Timestamp.fromMillis(expiresAtMs),
  };
  if (label.trim()) payload.label = label.trim().slice(0, 80);

  const path = `cohorts/${cid}/invites/${code}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'invites', code), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  await logAudit('invite.created', cid, `Created ${role} invite code (expires in ${clampedDays} days) for cohort ${cid}`);

  return {
    code,
    role,
    createdBy: creatorUid,
    expiresAtMs,
    label: label.trim() || undefined,
  };
}

export async function revokeCohortInvite(cid: string, code: string): Promise<void> {
  const path = `cohorts/${cid}/invites/${code}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'invites', code));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Cohort-Saved & Drafted Briefs (/cohorts/{cid}/templates/{tid})
// -----------------------------------------------------------------------------
export function subscribeCohortTemplates(cid: string, onData: (briefs: Brief[]) => void): () => void {
  return onSnapshot(
    collection(db, 'cohorts', cid, 'templates'),
    (snap) => {
      const items = snap.docs
        .map((d) => mapBrief(d.id, d.data(), cid))
        .sort((a, b) => a.title.localeCompare(b.title));
      onData(items);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/templates`)
  );
}

export async function saveCohortTemplate(cid: string, brief: Brief): Promise<Brief> {
  const tid = sanitizeFsId(brief.id || `brief_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const payload = serializeBriefForFirestore({ ...brief, id: tid });
  const path = `cohorts/${cid}/templates/${tid}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'templates', tid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
  return { ...brief, id: tid, cohortId: cid };
}

export async function markCohortTemplateReviewed(
  cid: string,
  brief: Brief,
  reviewerUid: string
): Promise<Brief> {
  const reviewedAtMs = Date.now();
  const updated: Brief = {
    ...brief,
    reviewedBy: reviewerUid,
    reviewedAtMs,
  };
  return saveCohortTemplate(cid, updated);
}

export async function deleteCohortTemplate(cid: string, tid: string): Promise<void> {
  const path = `cohorts/${cid}/templates/${tid}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'templates', tid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

// -----------------------------------------------------------------------------
// Student Projects (/cohorts/{cid}/projects/{pid})
// -----------------------------------------------------------------------------
export function subscribeCohortProjects(
  cid: string,
  uid: string,
  isSupervisor: boolean,
  onData: (projects: StudentProject[]) => void
): () => void {
  const colRef = collection(db, 'cohorts', cid, 'projects');
  // Rules are not filters: students MUST query where('studentUids', 'array-contains', uid)
  const q = isSupervisor
    ? query(colRef, limit(100))
    : query(colRef, where('studentUids', 'array-contains', uid), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => mapProject(d.id, cid, d.data()))
        .filter((p) => isSupervisor || p.status !== 'archived');
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/projects`)
  );
}

export function subscribeSingleProject(
  cid: string,
  pid: string,
  onData: (project: StudentProject | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'cohorts', cid, 'projects', pid),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(mapProject(snap.id, cid, snap.data()));
    },
    (err) => handleFirestoreError(err, OperationType.GET, `cohorts/${cid}/projects/${pid}`)
  );
}

export async function createStudentProject(
  cid: string,
  creatorUid: string,
  input: {
    title: string;
    level: Level;
    brief: Brief;
    studentUids: string[];
    supervisorUids: string[];
    startDate: string;
  },
  logAudit: AuditLogger
): Promise<StudentProject> {
  if (input.brief.origin === 'llm-draft' && !input.brief.reviewedBy) {
    throw new Error('A supervisor must mark this LLM draft as reviewed before starting a student project.');
  }
  if (input.studentUids.length === 0) {
    throw new Error('Select at least one student from this cohort.');
  }
  if (input.supervisorUids.length === 0) {
    throw new Error('Select at least one supervisor from this cohort.');
  }

  const pid = sanitizeFsId(`proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const milestones = buildMilestonesForBrief(input.brief, input.level);
  const rigour = buildInitialRigour();
  const frozenBrief = serializeBriefForFirestore(input.brief);

  const payload = {
    title: input.title.trim().slice(0, 180),
    level: input.level,
    templateId: input.brief.id ? sanitizeFsId(input.brief.id) : null,
    brief: frozenBrief,
    studentUids: Array.from(new Set(input.studentUids)),
    supervisorUids: Array.from(new Set(input.supervisorUids)),
    startDate: input.startDate,
    status: 'active' as ProjectLifecycleStatus,
    milestones,
    progress: {},
    rigour,
    createdBy: creatorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const path = `cohorts/${cid}/projects/${pid}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }

  await logAudit('project.created', pid, `Started ${input.level} project "${payload.title}" in cohort ${cid}`);

  const now = Date.now();
  return {
    id: pid,
    cohortId: cid,
    title: payload.title,
    level: input.level,
    templateId: payload.templateId,
    brief: input.brief,
    studentUids: payload.studentUids,
    supervisorUids: payload.supervisorUids,
    startDate: input.startDate,
    status: 'active',
    milestones,
    progress: {},
    rigour,
    createdBy: creatorUid,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

/**
 * Student-safe update: touches ONLY progress, rigour, and updatedAt.
 */
export async function updateProjectProgressAndRigour(
  cid: string,
  pid: string,
  progress: StudentProject['progress'],
  rigour: Record<RigourKey, RigourEntry>
): Promise<void> {
  const fsProgress: Record<string, { done: boolean; doneAt: Timestamp | null }> = {};
  for (const [k, v] of Object.entries(progress)) {
    if (!v) continue;
    fsProgress[k] = {
      done: Boolean(v.done),
      doneAt: v.done ? Timestamp.fromMillis(v.doneAtMs || Date.now()) : null,
    };
  }
  const path = `cohorts/${cid}/projects/${pid}`;
  try {
    await updateDoc(doc(db, 'cohorts', cid, 'projects', pid), {
      progress: fsProgress,
      rigour,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateProjectStatus(
  cid: string,
  pid: string,
  nextStatus: ProjectLifecycleStatus,
  logAudit: AuditLogger
): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}`;
  try {
    await updateDoc(doc(db, 'cohorts', cid, 'projects', pid), {
      status: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
  await logAudit('project.status', pid, `Updated project ${pid} status to ${nextStatus} in cohort ${cid}`);
}

export async function updateProjectPeople(
  cid: string,
  pid: string,
  studentUids: string[],
  supervisorUids: string[]
): Promise<void> {
  if (studentUids.length === 0 || supervisorUids.length === 0) {
    throw new Error('At least one student and one supervisor are required.');
  }
  const path = `cohorts/${cid}/projects/${pid}`;
  try {
    await updateDoc(doc(db, 'cohorts', cid, 'projects', pid), {
      studentUids: Array.from(new Set(studentUids)),
      supervisorUids: Array.from(new Set(supervisorUids)),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deleteStudentProject(
  cid: string,
  pid: string,
  title: string,
  logAudit: AuditLogger
): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'projects', pid));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
  await logAudit('project.deleted', pid, `Deleted project "${title.slice(0, 80)}" from cohort ${cid}`);
}

// -----------------------------------------------------------------------------
// Check-ins, Feedback, Sign-offs & Supervisor-Only Private Assessment
// -----------------------------------------------------------------------------
export function subscribeProjectCheckIns(
  cid: string,
  pid: string,
  onData: (items: CheckIn[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'cohorts', cid, 'projects', pid, 'checkins'), limit(100)),
    (snap) => {
      const list: CheckIn[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorUid: String(data.authorUid || ''),
            createdAtMs: toMs(data.createdAt),
            week: Number(data.week || 0),
            did: String(data.did || ''),
            next: String(data.next || ''),
            blockers: String(data.blockers || ''),
            blocked: Boolean(data.blocked),
            hours: Number(data.hours || 0),
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/projects/${pid}/checkins`)
  );
}

export async function createCheckIn(
  cid: string,
  pid: string,
  authorUid: string,
  input: { week: number; did: string; next: string; blockers: string; blocked: boolean; hours: number }
): Promise<void> {
  const ckId = sanitizeFsId(`ck_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const path = `cohorts/${cid}/projects/${pid}/checkins/${ckId}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid, 'checkins', ckId), {
      authorUid,
      createdAt: serverTimestamp(),
      week: Math.max(0, Math.min(100, Math.round(input.week))),
      did: input.did.trim().slice(0, 2000),
      next: input.next.trim().slice(0, 2000),
      blockers: input.blockers.trim().slice(0, 2000),
      blocked: Boolean(input.blocked),
      hours: Math.max(0, Math.min(168, Number(input.hours) || 0)),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteCheckIn(cid: string, pid: string, ckId: string): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}/checkins/${ckId}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'projects', pid, 'checkins', ckId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeProjectFeedback(
  cid: string,
  pid: string,
  onData: (items: Feedback[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'cohorts', cid, 'projects', pid, 'feedback'), limit(100)),
    (snap) => {
      const list: Feedback[] = snap.docs
        .map((d) => {
          const data = d.data();
          return {
            id: d.id,
            authorUid: String(data.authorUid || ''),
            createdAtMs: toMs(data.createdAt),
            text: String(data.text || ''),
            milestoneKey: typeof data.milestoneKey === 'string' ? (data.milestoneKey as MilestoneKey) : undefined,
          };
        })
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/projects/${pid}/feedback`)
  );
}

export async function createFeedback(
  cid: string,
  pid: string,
  authorUid: string,
  text: string,
  milestoneKey?: MilestoneKey
): Promise<void> {
  const fbId = sanitizeFsId(`fb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const path = `cohorts/${cid}/projects/${pid}/feedback/${fbId}`;
  const payload: Record<string, unknown> = {
    authorUid,
    createdAt: serverTimestamp(),
    text: text.trim().slice(0, 4000),
  };
  if (milestoneKey) payload.milestoneKey = milestoneKey;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid, 'feedback', fbId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteFeedback(cid: string, pid: string, fbId: string): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}/feedback/${fbId}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'projects', pid, 'feedback', fbId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export function subscribeProjectSignOffs(
  cid: string,
  pid: string,
  onData: (map: Partial<Record<MilestoneKey, SignOff>>) => void
): () => void {
  return onSnapshot(
    collection(db, 'cohorts', cid, 'projects', pid, 'signoffs'),
    (snap) => {
      const map: Partial<Record<MilestoneKey, SignOff>> = {};
      for (const d of snap.docs) {
        const data = d.data();
        const key = d.id as MilestoneKey;
        map[key] = {
          milestoneKey: key,
          byUid: String(data.byUid || ''),
          atMs: toMs(data.at),
        };
      }
      onData(map);
    },
    (err) => handleFirestoreError(err, OperationType.LIST, `cohorts/${cid}/projects/${pid}/signoffs`)
  );
}

export async function signOffMilestone(
  cid: string,
  pid: string,
  mkey: MilestoneKey,
  supervisorUid: string,
  logAudit: AuditLogger
): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}/signoffs/${mkey}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid, 'signoffs', mkey), {
      byUid: supervisorUid,
      at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
  await logAudit('milestone.signoff', `${pid}:${mkey}`, `Signed off milestone "${mkey}" on project ${pid}`);
}

export async function undoSignOffMilestone(
  cid: string,
  pid: string,
  mkey: MilestoneKey,
  logAudit: AuditLogger
): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}/signoffs/${mkey}`;
  try {
    await deleteDoc(doc(db, 'cohorts', cid, 'projects', pid, 'signoffs', mkey));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
  await logAudit('milestone.signoff_removed', `${pid}:${mkey}`, `Removed supervisor sign-off on milestone "${mkey}" for project ${pid}`);
}

/**
 * Strictly supervisor-only private assessment listener.
 * Never invoke when the caller is a student.
 */
export function subscribePrivateAssessment(
  cid: string,
  pid: string,
  onData: (assessment: Assessment | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'cohorts', cid, 'projects', pid, 'private', 'assessment'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      onData({
        scores: (d.scores && typeof d.scores === 'object' ? d.scores : {}) as Record<string, 1 | 2 | 3 | 4 | 5>,
        notes: String(d.notes || ''),
        byUid: String(d.byUid || ''),
        updatedAtMs: toMs(d.updatedAt),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, `cohorts/${cid}/projects/${pid}/private/assessment`)
  );
}

export async function savePrivateAssessment(
  cid: string,
  pid: string,
  supervisorUid: string,
  scores: Record<string, 1 | 2 | 3 | 4 | 5>,
  notes: string,
  logAudit: AuditLogger
): Promise<void> {
  const path = `cohorts/${cid}/projects/${pid}/private/assessment`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid, 'private', 'assessment'), {
      scores,
      notes: notes.trim().slice(0, 4000),
      byUid: supervisorUid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
  await logAudit('assessment.saved', pid, `Saved private formative assessment for project ${pid} in cohort ${cid}`);
}

// -----------------------------------------------------------------------------
// Research Agent Run Import, Bundle Listener & Cross-Model Referee Persistence
// Note: Agents NEVER create milestone sign-offs (/signoffs/{mkey} is human-only).
// -----------------------------------------------------------------------------
function serializeAgentRunSummary(ar: AgentRunSummary): Record<string, unknown> {
  const out: Record<string, unknown> = {
    runId: ar.runId.slice(0, 128),
    templateId: ar.templateId.slice(0, 128),
    agentName: ar.agentName.slice(0, 120),
    agentModel: ar.agentModel.slice(0, 120),
    planSha256: ar.planSha256 && /^[a-f0-9]{64}$/.test(ar.planSha256) ? ar.planSha256 : null,
    planVersionsCount: Math.max(0, Math.min(100, Math.round(ar.planVersionsCount || 0))),
    planPostHocAmended: Boolean(ar.planPostHocAmended),
    ledgerEventCount: Math.max(0, Math.min(100000, Math.round(ar.ledgerEventCount || 0))),
    fetchCount: Math.max(0, Math.min(100000, Math.round(ar.fetchCount || 0))),
    failedRunCount: Math.max(0, Math.min(10000, Math.round(ar.failedRunCount || 0))),
    deviationCount: Math.max(0, Math.min(1000, Math.round(ar.deviationCount || 0))),
    citeCount: Math.max(0, Math.min(1000, Math.round(ar.citeCount || 0))),
    checkReportPassed: Boolean(ar.checkReportPassed),
    replicationMatched: Boolean(ar.replicationMatched),
    hashVerifiedCount: Math.max(0, Math.min(1000, Math.round(ar.hashVerifiedCount || 0))),
    hashMismatchCount: Math.max(0, Math.min(1000, Math.round(ar.hashMismatchCount || 0))),
    refereeVerdict: ar.refereeVerdict,
    refereeCount: Math.max(0, Math.min(20, Math.round(ar.refereeCount || 0))),
    hasAcceptVerdict: Boolean(ar.hasAcceptVerdict),
    hasMajorRevisions: Boolean(ar.hasMajorRevisions),
    importedAtMs: Number(ar.importedAtMs || Date.now()),
  };
  if (ar.refereeModel) out.refereeModel = ar.refereeModel.slice(0, 120);
  if (typeof ar.refereeAtMs === 'number') out.refereeAtMs = ar.refereeAtMs;
  if (ar.promotedStudyId) out.promotedStudyId = sanitizeFsId(ar.promotedStudyId);
  return out;
}

function serializeAgentBundle(bundle: AgentRunBundle): Record<string, unknown> {
  return {
    runId: bundle.runId.slice(0, 128),
    templateId: bundle.templateId.slice(0, 128),
    agentName: bundle.agentName.slice(0, 120),
    agentModel: bundle.agentModel.slice(0, 120),
    created: bundle.created.slice(0, 64),
    bundleFormat: bundle.bundleFormat || 'folder',
    planSha256: bundle.planSha256 && /^[a-f0-9]{64}$/.test(bundle.planSha256) ? bundle.planSha256 : null,
    planLockedMd: bundle.planLockedMd.slice(0, 60000),
    reportMd: bundle.reportMd.slice(0, 80000),
    runlogMd: bundle.runlogMd.slice(0, 40000),
    deviationsMd: bundle.deviationsMd.slice(0, 20000),
    noveltyMd: bundle.noveltyMd.slice(0, 30000),
    qualityMd: bundle.qualityMd.slice(0, 30000),
    importedRefereeMd: bundle.importedRefereeMd.slice(0, 60000),
    ledgerEvents: bundle.ledgerEvents.slice(0, 450),
    resultsFiles: bundle.resultsFiles.slice(0, 20).map((f) => ({
      filename: f.filename.slice(0, 120),
      content: f.content.slice(0, 16000),
      ...(f.sha256 ? { sha256: f.sha256 } : {}),
    })),
    codeFiles: bundle.codeFiles.slice(0, 20).map((f) => ({
      filename: f.filename.slice(0, 120),
      content: f.content.slice(0, 12000),
      ...(f.sha256 ? { sha256: f.sha256 } : {}),
    })),
    figureNames: bundle.figureNames.slice(0, 40).map((n) => n.slice(0, 120)),
    deterministicChecks: bundle.deterministicChecks,
    hashVerification: bundle.hashVerification,
    refereeReviews: (bundle.refereeReviews || []).slice(0, 12),
    refereeAudit: bundle.refereeAudit,
    updatedAt: serverTimestamp(),
  };
}

export async function importAgentRunProject(
  cid: string,
  supervisorUid: string,
  input: {
    title: string;
    level: Level;
    brief: Brief;
    startDate: string;
    progress: Partial<Record<MilestoneKey, MilestoneProgress>>;
    rigour: Record<RigourKey, RigourEntry>;
    summary: AgentRunSummary;
    bundle: AgentRunBundle;
  },
  logAudit: AuditLogger
): Promise<StudentProject> {
  const pid = sanitizeFsId(`agent_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const milestones = buildMilestonesForBrief(input.brief, input.level);
  const frozenBrief = serializeBriefForFirestore(input.brief);

  const fsProgress: Record<string, { done: boolean; doneAt: Timestamp | null }> = {};
  for (const [k, v] of Object.entries(input.progress)) {
    if (!v) continue;
    fsProgress[k] = {
      done: Boolean(v.done),
      doneAt: v.done ? Timestamp.fromMillis(v.doneAtMs || Date.now()) : null,
    };
  }

  const cleanSummary = serializeAgentRunSummary(input.summary);
  const status: ProjectLifecycleStatus = input.summary.checkReportPassed ? 'completed' : 'active';

  // Intentionally NEVER creates any documents under /signoffs/{mkey}:
  // milestone sign-offs are strictly human-supervisor actions.
  const projectPayload = {
    title: input.title.trim().slice(0, 180),
    level: input.level,
    templateId: input.brief.id ? sanitizeFsId(input.brief.id) : null,
    brief: frozenBrief,
    studentUids: [supervisorUid], // Keep supervisor listed so rules pass >= 1 studentUids invariant; UI displays agentName
    supervisorUids: [supervisorUid],
    startDate: input.startDate,
    status,
    milestones,
    progress: fsProgress,
    rigour: input.rigour,
    agentRun: cleanSummary,
    createdBy: supervisorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const projectPath = `cohorts/${cid}/projects/${pid}`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid), projectPayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, projectPath);
  }

  const bundlePath = `cohorts/${cid}/projects/${pid}/agentBundle/latest`;
  try {
    await setDoc(doc(db, 'cohorts', cid, 'projects', pid, 'agentBundle', 'latest'), serializeAgentBundle(input.bundle));
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, bundlePath);
  }

  await logAudit(
    'agent.imported',
    pid,
    `Imported agent run "${input.summary.runId}" (${input.summary.agentName}; ${input.summary.hashVerifiedCount} SHA-256 verified, ${input.summary.hashMismatchCount} mismatches) into cohort ${cid}`,
    input.summary.planSha256 || undefined
  );

  const now = Date.now();
  return {
    id: pid,
    cohortId: cid,
    title: projectPayload.title,
    level: input.level,
    templateId: projectPayload.templateId,
    brief: input.brief,
    studentUids: projectPayload.studentUids,
    supervisorUids: projectPayload.supervisorUids,
    startDate: input.startDate,
    status,
    milestones,
    progress: input.progress,
    rigour: input.rigour,
    agentRun: input.summary,
    createdBy: supervisorUid,
    createdAtMs: now,
    updatedAtMs: now,
  };
}

export function subscribeAgentRunBundle(
  cid: string,
  pid: string,
  onData: (bundle: AgentRunBundle | null) => void
): () => void {
  return onSnapshot(
    doc(db, 'cohorts', cid, 'projects', pid, 'agentBundle', 'latest'),
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      const d = snap.data();
      const legacyAudit = (d.refereeAudit || null) as AgentRefereeAudit | null;
      const rawReviews = Array.isArray(d.refereeReviews)
        ? (d.refereeReviews as AgentRefereeAudit[])
        : legacyAudit
        ? [legacyAudit]
        : [];
      const det = (d.deterministicChecks || {}) as Partial<AgentRunBundle['deterministicChecks']>;
      const hv = (d.hashVerification || {}) as Partial<AgentRunBundle['hashVerification']>;

      onData({
        runId: String(d.runId || ''),
        templateId: String(d.templateId || ''),
        agentName: String(d.agentName || 'synapse-researcher'),
        agentModel: String(d.agentModel || 'Agent'),
        created: String(d.created || ''),
        bundleFormat: d.bundleFormat === 'zip' || d.bundleFormat === 'json' ? d.bundleFormat : 'folder',
        planSha256: typeof d.planSha256 === 'string' ? d.planSha256 : null,
        planLockedMd: String(d.planLockedMd || ''),
        reportMd: String(d.reportMd || ''),
        runlogMd: String(d.runlogMd || ''),
        deviationsMd: String(d.deviationsMd || ''),
        noveltyMd: String(d.noveltyMd || ''),
        qualityMd: String(d.qualityMd || ''),
        importedRefereeMd: String(d.importedRefereeMd || ''),
        ledgerEvents: Array.isArray(d.ledgerEvents) ? d.ledgerEvents : [],
        resultsFiles: Array.isArray(d.resultsFiles) ? d.resultsFiles : [],
        codeFiles: Array.isArray(d.codeFiles) ? d.codeFiles : [],
        figureNames: Array.isArray(d.figureNames) ? d.figureNames : [],
        deterministicChecks: {
          planLockedBeforeAnalysis: Boolean(det.planLockedBeforeAnalysis),
          negAndSimBeforeMain: Boolean(det.negAndSimBeforeMain),
          allDeviationsInReport: Boolean(det.allDeviationsInReport),
          planHashInReport: Boolean(det.planHashInReport),
          replicationMatched: Boolean(det.replicationMatched),
          replicationDetail: String(det.replicationDetail || ''),
          missingReportSections: Array.isArray(det.missingReportSections) ? det.missingReportSections : [],
          unloggedUrls: Array.isArray(det.unloggedUrls) ? det.unloggedUrls : [],
          summary: String(det.summary || ''),
        },
        hashVerification: {
          checkedCount: Number(hv.checkedCount || 0),
          verifiedCount: Number(hv.verifiedCount || 0),
          mismatchCount: Number(hv.mismatchCount || 0),
          planHashVerified: typeof hv.planHashVerified === 'boolean' ? hv.planHashVerified : null,
          planMatchesLocked: typeof hv.planMatchesLocked === 'boolean' ? hv.planMatchesLocked : null,
          reportHashVerified: typeof hv.reportHashVerified === 'boolean' ? hv.reportHashVerified : null,
          manifestPresent: Boolean(hv.manifestPresent),
          entries: Array.isArray(hv.entries) ? hv.entries : [],
        },
        refereeReviews: rawReviews,
        refereeAudit: legacyAudit || rawReviews[rawReviews.length - 1] || null,
        updatedAtMs: toMs(d.updatedAt),
      });
    },
    (err) => handleFirestoreError(err, OperationType.GET, `cohorts/${cid}/projects/${pid}/agentBundle/latest`)
  );
}

export async function saveAgentRefereeAudit(
  cid: string,
  pid: string,
  currentAgentRun: AgentRunSummary,
  currentBundle: AgentRunBundle,
  audit: AgentRefereeAudit,
  logAudit: AuditLogger
): Promise<void> {
  // Preserve Claude's imported rerun review(s); only replace prior cross-model-gemini audit when re-running Gemini
  const preservedReviews = (currentBundle.refereeReviews || []).filter(
    (r) => !(audit.source === 'cross-model-gemini' && r.source === 'cross-model-gemini')
  );
  const nextReviews = [...preservedReviews, audit].slice(-12);

  const hasAcceptVerdict = nextReviews.some((r) => r.verdict === 'accept');
  const hasMajorRevisions = nextReviews.some((r) => r.verdict === 'major revisions');
  const hasMinor = nextReviews.some((r) => r.verdict === 'minor revisions');
  const aggregateVerdict: RefereeVerdict = hasMajorRevisions
    ? 'major revisions'
    : hasAcceptVerdict
    ? 'accept'
    : hasMinor
    ? 'minor revisions'
    : 'pending';

  const nextBundle: AgentRunBundle = {
    ...currentBundle,
    refereeReviews: nextReviews,
    refereeAudit: audit,
    updatedAtMs: Date.now(),
  };
  const nextSummary: AgentRunSummary = {
    ...currentAgentRun,
    refereeVerdict: aggregateVerdict,
    refereeCount: nextReviews.length,
    hasAcceptVerdict,
    hasMajorRevisions,
    refereeModel: audit.refereeModel,
    refereeAtMs: audit.auditedAtMs,
  };

  try {
    await setDoc(
      doc(db, 'cohorts', cid, 'projects', pid, 'agentBundle', 'latest'),
      serializeAgentBundle(nextBundle)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `cohorts/${cid}/projects/${pid}/agentBundle/latest`);
  }

  try {
    await updateDoc(doc(db, 'cohorts', cid, 'projects', pid), {
      agentRun: serializeAgentRunSummary(nextSummary),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `cohorts/${cid}/projects/${pid}`);
  }

  await logAudit(
    'agent.refereed',
    pid,
    `Audit-only cross-model referee (${audit.refereeModel}) returned "${audit.verdict}" (Replication: not run) for run ${currentAgentRun.runId}`,
    currentAgentRun.planSha256 || undefined
  );
}

export async function markAgentRunPromotedStudy(
  cid: string,
  pid: string,
  currentAgentRun: AgentRunSummary,
  studyId: string,
  logAudit: AuditLogger
): Promise<void> {
  const nextSummary: AgentRunSummary = {
    ...currentAgentRun,
    promotedStudyId: sanitizeFsId(studyId),
  };
  try {
    await updateDoc(doc(db, 'cohorts', cid, 'projects', pid), {
      agentRun: serializeAgentRunSummary(nextSummary),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `cohorts/${cid}/projects/${pid}`);
  }

  await logAudit(
    'agent.promoted_study',
    pid,
    `Published accepted agent run "${currentAgentRun.runId}" to Studies (${studyId})`,
    currentAgentRun.planSha256 || undefined
  );
}
