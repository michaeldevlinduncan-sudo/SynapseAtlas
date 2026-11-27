import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { BUILTIN_PLUGINS, CURATED_DATASETS } from '../data/curatedDatasets';
import { canonicalDatasetPayload, computeSha256Hex } from '../lib/cryptoAndFormats';
import type {
  ActivityEvent,
  ActivityEventType,
  AnalysisPlugin,
  AnnotationCategory,
  AuditAction,
  AuditLogEntry,
  ComplianceStandard,
  CrossDomainStudy,
  DataLicense,
  DatasetAnnotation,
  NormalizationMode,
  ResearchDataset,
  ScientificDomain,
  StandardizedFormat,
  UserPrivateAccount,
  UserPublicProfile,
} from '../types/synapse';

const BOOTSTRAPPED_ADMIN_EMAIL = 'MichaelDevlinDuncan@gmail.com';

function toMillis(val: unknown): number {
  if (val instanceof Timestamp) return val.toMillis();
  if (typeof val === 'number') return val;
  if (val && typeof val === 'object' && 'seconds' in val) {
    const s = (val as { seconds?: number }).seconds;
    if (typeof s === 'number') return s * 1000;
  }
  return Date.now();
}

function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return cleaned.length > 0 ? cleaned : `id_${Date.now()}`;
}

export interface PublishDatasetInput {
  accession: string;
  title: string;
  summary: string;
  primaryDomain: ScientificDomain;
  linkedDomains: ScientificDomain[];
  format: StandardizedFormat;
  modality: string;
  unit: string;
  samplingRateHz: number;
  subjectCount: number;
  license: DataLicense;
  complianceStandard: ComplianceStandard;
  encryptedEnvelope: boolean;
  cipherPayload?: string;
  institution: string;
  visibility: 'public' | 'restricted';
  sampleSeries: number[];
  accessTier?: 'open' | 'controlled';
  cohortGroupId?: string;
}

export interface SaveStudyInput {
  title: string;
  hypothesis: string;
  datasetIds: string[];
  normalization: NormalizationMode;
  smoothingWindow: number;
  peakCorrelation: number;
  visibility: 'public' | 'restricted';
}

export interface SavePluginInput {
  name: string;
  description: string;
  targetFormat: StandardizedFormat | 'ALL';
  version: string;
  code: string;
  visibility: 'public' | 'private';
}

export interface LogActivityInput {
  eventType: ActivityEventType;
  targetId: string;
  targetLabel: string;
  summary: string;
  detail?: string;
  datasetIds?: string[];
  timeSec?: number;
  normalization?: NormalizationMode;
  smoothingWindow?: number;
  windowStart?: number;
  windowEnd?: number;
}

interface FirebaseContextValue {
  user: User | null;
  authReady: boolean;
  isAdmin: boolean;
  loadingCloud: boolean;
  datasets: ResearchDataset[];
  studies: CrossDomainStudy[];
  plugins: AnalysisPlugin[];
  auditLogs: AuditLogEntry[];
  activityEvents: ActivityEvent[];
  publicProfile: UserPublicProfile | null;
  privateAccount: UserPrivateAccount | null;
  signInWithGoogle: () => Promise<void>;
  signOutUser: () => Promise<void>;
  ensureDatasetDocument: (dataset: ResearchDataset) => Promise<void>;
  publishDataset: (input: PublishDatasetInput) => Promise<ResearchDataset>;
  deleteDataset: (datasetId: string) => Promise<void>;
  addDatasetAnnotation: (
    dataset: ResearchDataset,
    category: AnnotationCategory,
    timeSec: number,
    body: string
  ) => Promise<string>;
  deleteDatasetAnnotation: (datasetId: string, annotationId: string) => Promise<void>;
  addAnnotationReply: (
    dataset: ResearchDataset,
    annotation: DatasetAnnotation,
    body: string
  ) => Promise<string>;
  deleteAnnotationReply: (
    datasetId: string,
    annotationId: string,
    replyId: string
  ) => Promise<void>;
  heartbeatPresence: (dataset: ResearchDataset, activeView: string) => Promise<void>;
  saveCrossDomainStudy: (input: SaveStudyInput) => Promise<CrossDomainStudy>;
  addStudyComment: (studyId: string, body: string) => Promise<void>;
  deleteStudyComment: (studyId: string, commentId: string) => Promise<void>;
  saveCustomPlugin: (input: SavePluginInput) => Promise<AnalysisPlugin>;
  deleteCustomPlugin: (pluginId: string) => Promise<void>;
  logAuditEvent: (action: AuditAction, targetId: string, summary: string, sha256?: string) => Promise<void>;
  logActivityEvent: (input: LogActivityInput) => Promise<void>;
  acceptDataUseAgreement: () => Promise<void>;
  rotatePersonalApiKey: () => Promise<{ rawKey: string; prefix: string }>;
  updateResearcherProfile: (institution: string, specialty: string) => Promise<void>;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

export function FirebaseProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [loadingCloud, setLoadingCloud] = useState(false);

  const [publicCloudDatasets, setPublicCloudDatasets] = useState<ResearchDataset[]>([]);
  const [ownCloudDatasets, setOwnCloudDatasets] = useState<ResearchDataset[]>([]);
  const [publicStudies, setPublicStudies] = useState<CrossDomainStudy[]>([]);
  const [ownStudies, setOwnStudies] = useState<CrossDomainStudy[]>([]);
  const [publicPlugins, setPublicPlugins] = useState<AnalysisPlugin[]>([]);
  const [ownPlugins, setOwnPlugins] = useState<AnalysisPlugin[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [activityEvents, setActivityEvents] = useState<ActivityEvent[]>([]);
  const [publicProfile, setPublicProfile] = useState<UserPublicProfile | null>(null);
  const [privateAccount, setPrivateAccount] = useState<UserPrivateAccount | null>(null);

  const isAdmin = Boolean(user?.emailVerified && user?.email === BOOTSTRAPPED_ADMIN_EMAIL);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setPublicCloudDatasets([]);
        setOwnCloudDatasets([]);
        setPublicStudies([]);
        setOwnStudies([]);
        setPublicPlugins([]);
        setOwnPlugins([]);
        setAuditLogs([]);
        setPublicProfile(null);
        setPrivateAccount(null);
      }
    });
    return () => unsub();
  }, []);

  // Bootstrap split public/private user profile on verified sign-in
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;

    const uid = user.uid;
    const pubRef = doc(db, 'users', uid, 'public', 'profile');
    const privRef = doc(db, 'users', uid, 'private', 'account');

    let cancelled = false;

    async function syncUserProfiles() {
      try {
        const [pubSnap, privSnap] = await Promise.all([getDoc(pubRef), getDoc(privRef)]);
        if (cancelled) return;

        if (!pubSnap.exists()) {
          const defaultPub = {
            userId: uid,
            displayName: (user?.displayName || 'Researcher').slice(0, 100),
            institution: 'Independent Research Lab',
            specialty: 'Physiology & Neuroscience',
            updatedAt: serverTimestamp(),
          };
          await setDoc(pubRef, defaultPub);
          setPublicProfile({
            userId: uid,
            displayName: defaultPub.displayName,
            institution: defaultPub.institution,
            specialty: defaultPub.specialty,
          });
        } else {
          const d = pubSnap.data();
          setPublicProfile({
            userId: uid,
            displayName: String(d.displayName || 'Researcher'),
            institution: String(d.institution || 'Independent Research Lab'),
            specialty: String(d.specialty || 'Physiology & Neuroscience'),
          });
        }

        if (!privSnap.exists()) {
          const defaultPriv = {
            userId: uid,
            email: (user?.email || 'researcher@synapseatlas.org').slice(0, 200),
            duaAccepted: false,
            updatedAt: serverTimestamp(),
          };
          await setDoc(privRef, defaultPriv);
          setPrivateAccount({
            userId: uid,
            email: defaultPriv.email,
            duaAccepted: false,
          });
        } else {
          const d = privSnap.data();
          setPrivateAccount({
            userId: uid,
            email: String(d.email || user?.email || ''),
            duaAccepted: Boolean(d.duaAccepted),
            apiKeyPrefix: typeof d.apiKeyPrefix === 'string' ? d.apiKeyPrefix : undefined,
            apiKeyHash: typeof d.apiKeyHash === 'string' ? d.apiKeyHash : undefined,
          });
        }
      } catch (err) {
        console.warn('Profile sync notice:', err);
      }
    }

    void syncUserProfiles();
    return () => {
      cancelled = true;
    };
  }, [authReady, user]);

  // Real-time public collaborator activity feed (annotations & workbench parameter changes)
  useEffect(() => {
    if (!authReady) return;
    const unsub = onSnapshot(
      query(collection(db, 'activityEvents'), where('visibility', '==', 'public'), limit(40)),
      (snap) => {
        const mapped: ActivityEvent[] = snap.docs
          .map((docSnap) => {
            const d = docSnap.data();
            const rawNorm = d.normalization;
            const normalization: NormalizationMode | undefined =
              rawNorm === 'raw' || rawNorm === 'zscore' || rawNorm === 'minmax' ? rawNorm : undefined;
            return {
              id: docSnap.id,
              eventType: (d.eventType as ActivityEventType) || 'workbench_params_updated',
              actorId: String(d.actorId || ''),
              actorName: String(d.actorName || 'Researcher'),
              targetId: String(d.targetId || ''),
              targetLabel: String(d.targetLabel || ''),
              summary: String(d.summary || ''),
              detail: typeof d.detail === 'string' && d.detail.length > 0 ? d.detail : undefined,
              datasetIds: Array.isArray(d.datasetIds) ? d.datasetIds.map(String) : undefined,
              timeSec: typeof d.timeSec === 'number' ? d.timeSec : undefined,
              normalization,
              smoothingWindow: typeof d.smoothingWindow === 'number' ? d.smoothingWindow : undefined,
              windowStart: typeof d.windowStart === 'number' ? d.windowStart : undefined,
              windowEnd: typeof d.windowEnd === 'number' ? d.windowEnd : undefined,
              visibility: 'public' as const,
              createdAtMs: toMillis(d.createdAt),
            };
          })
          .sort((a, b) => b.createdAtMs - a.createdAtMs);
        setActivityEvents(mapped);
      },
      (err) => {
        console.warn('Activity stream notice:', err);
      }
    );
    return () => unsub();
  }, [authReady]);

  // Attach real-time Firestore onSnapshot listeners ONLY when authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    setLoadingCloud(true);

    const mapDataset = (id: string, d: Record<string, unknown>): ResearchDataset => ({
      id,
      accession: String(d.accession || id),
      title: String(d.title || ''),
      summary: String(d.summary || ''),
      primaryDomain: (d.primaryDomain as ScientificDomain) || 'Neuroscience',
      linkedDomains: Array.isArray(d.linkedDomains) ? (d.linkedDomains as ScientificDomain[]) : [],
      format: (d.format as StandardizedFormat) || 'BIDS',
      modality: String(d.modality || ''),
      unit: String(d.unit || ''),
      samplingRateHz: Number(d.samplingRateHz || 0),
      subjectCount: Number(d.subjectCount || 1),
      license: (d.license as DataLicense) || 'CC-BY-4.0',
      complianceStandard: (d.complianceStandard as ComplianceStandard) || 'Dual HIPAA/GDPR',
      provenance:
        d.provenance === 'external-verified' || d.provenance === 'synthetic-demo' || d.provenance === 'user-published'
          ? d.provenance
          : Boolean(d.isCurated)
          ? 'synthetic-demo'
          : 'user-published',
      accessTier:
        d.accessTier === 'controlled' || d.accessTier === 'open'
          ? d.accessTier
          : d.primaryDomain === 'Genomics & Molecular Biology'
          ? 'controlled'
          : 'open',
      cohortGroupId: typeof d.cohortGroupId === 'string' ? d.cohortGroupId : undefined,
      sourceUrl: typeof d.sourceUrl === 'string' ? d.sourceUrl : undefined,
      doi: typeof d.doi === 'string' ? d.doi : undefined,
      sha256: String(d.sha256 || ''),
      encryptedEnvelope: Boolean(d.encryptedEnvelope),
      cipherPayload: typeof d.cipherPayload === 'string' ? d.cipherPayload : undefined,
      institution: String(d.institution || ''),
      authorName: String(d.authorName || ''),
      ownerId: String(d.ownerId || ''),
      visibility: d.visibility === 'restricted' ? 'restricted' : 'public',
      isCurated: Boolean(d.isCurated),
      sampleSeries: Array.isArray(d.sampleSeries) ? d.sampleSeries.map(Number) : [0, 1, 0, 1],
      createdAtMs: toMillis(d.createdAt),
      updatedAtMs: toMillis(d.updatedAt),
      timeStepSec: 2.5,
    });

    const unsubs: (() => void)[] = [];

    // 1. Public Datasets
    unsubs.push(
      onSnapshot(
        query(collection(db, 'datasets'), where('visibility', '==', 'public'), limit(100)),
        (snap) => {
          setPublicCloudDatasets(snap.docs.map((docSnap) => mapDataset(docSnap.id, docSnap.data())));
          setLoadingCloud(false);
        },
        (err) => {
          setLoadingCloud(false);
          handleFirestoreError(err, OperationType.LIST, 'datasets?visibility=public');
        }
      )
    );

    // 2. Own Datasets (including restricted)
    unsubs.push(
      onSnapshot(
        query(collection(db, 'datasets'), where('ownerId', '==', user.uid), limit(50)),
        (snap) => {
          setOwnCloudDatasets(snap.docs.map((docSnap) => mapDataset(docSnap.id, docSnap.data())));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, `datasets?ownerId=${user.uid}`)
      )
    );

    const mapStudy = (id: string, d: Record<string, unknown>): CrossDomainStudy => ({
      id,
      title: String(d.title || ''),
      hypothesis: String(d.hypothesis || ''),
      datasetIds: Array.isArray(d.datasetIds) ? d.datasetIds.map(String) : [],
      normalization: (d.normalization as NormalizationMode) || 'zscore',
      smoothingWindow: Number(d.smoothingWindow || 1),
      peakCorrelation: Number(d.peakCorrelation || 0),
      ownerId: String(d.ownerId || ''),
      ownerName: String(d.ownerName || ''),
      visibility: d.visibility === 'restricted' ? 'restricted' : 'public',
      createdAtMs: toMillis(d.createdAt),
      updatedAtMs: toMillis(d.updatedAt),
    });

    // 3. Public & Own Cross-Domain Studies
    unsubs.push(
      onSnapshot(
        query(collection(db, 'studies'), where('visibility', '==', 'public'), limit(50)),
        (snap) => setPublicStudies(snap.docs.map((docSnap) => mapStudy(docSnap.id, docSnap.data()))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'studies?visibility=public')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'studies'), where('ownerId', '==', user.uid), limit(50)),
        (snap) => setOwnStudies(snap.docs.map((docSnap) => mapStudy(docSnap.id, docSnap.data()))),
        (err) => handleFirestoreError(err, OperationType.LIST, `studies?ownerId=${user.uid}`)
      )
    );

    const mapPlugin = (id: string, d: Record<string, unknown>): AnalysisPlugin => ({
      id,
      name: String(d.name || ''),
      description: String(d.description || ''),
      targetFormat: (d.targetFormat as StandardizedFormat | 'ALL') || 'ALL',
      version: String(d.version || '1.0.0'),
      code: String(d.code || ''),
      authorId: String(d.authorId || ''),
      authorName: String(d.authorName || ''),
      visibility: d.visibility === 'private' ? 'private' : 'public',
      createdAtMs: toMillis(d.createdAt),
      updatedAtMs: toMillis(d.updatedAt),
    });

    // 4. Public & Own Plugins
    unsubs.push(
      onSnapshot(
        query(collection(db, 'plugins'), where('visibility', '==', 'public'), limit(50)),
        (snap) => setPublicPlugins(snap.docs.map((docSnap) => mapPlugin(docSnap.id, docSnap.data()))),
        (err) => handleFirestoreError(err, OperationType.LIST, 'plugins?visibility=public')
      )
    );
    unsubs.push(
      onSnapshot(
        query(collection(db, 'plugins'), where('authorId', '==', user.uid), limit(50)),
        (snap) => setOwnPlugins(snap.docs.map((docSnap) => mapPlugin(docSnap.id, docSnap.data()))),
        (err) => handleFirestoreError(err, OperationType.LIST, `plugins?authorId=${user.uid}`)
      )
    );

    // 5. Immutable Compliance Audit Logs (own logs, or all for verified admin)
    const auditQuery = isAdmin
      ? query(collection(db, 'auditLogs'), limit(100))
      : query(collection(db, 'auditLogs'), where('actorId', '==', user.uid), limit(100));

    unsubs.push(
      onSnapshot(
        auditQuery,
        (snap) => {
          const items: AuditLogEntry[] = snap.docs
            .map((docSnap) => {
              const d = docSnap.data();
              return {
                id: docSnap.id,
                action: d.action as AuditAction,
                targetId: String(d.targetId || ''),
                summary: String(d.summary || ''),
                actorId: String(d.actorId || ''),
                actorName: String(d.actorName || ''),
                sha256: String(d.sha256 || ''),
                createdAtMs: toMillis(d.createdAt),
              };
            })
            .sort((a, b) => b.createdAtMs - a.createdAtMs);
          setAuditLogs(items);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'auditLogs')
      )
    );

    return () => {
      unsubs.forEach((fn) => fn());
    };
  }, [authReady, user, isAdmin]);

  // Merge curated + cloud datasets (cloud overrides curated IDs if present)
  const datasets = useMemo(() => {
    const map = new Map<string, ResearchDataset>();
    for (const d of CURATED_DATASETS) map.set(d.id, d);
    for (const d of publicCloudDatasets) map.set(d.id, d);
    for (const d of ownCloudDatasets) map.set(d.id, d);
    return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [publicCloudDatasets, ownCloudDatasets]);

  const studies = useMemo(() => {
    const map = new Map<string, CrossDomainStudy>();
    for (const s of publicStudies) map.set(s.id, s);
    for (const s of ownStudies) map.set(s.id, s);
    return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [publicStudies, ownStudies]);

  const plugins = useMemo(() => {
    const map = new Map<string, AnalysisPlugin>();
    for (const p of BUILTIN_PLUGINS) map.set(p.id, p);
    for (const p of publicPlugins) map.set(p.id, p);
    for (const p of ownPlugins) map.set(p.id, p);
    return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [publicPlugins, ownPlugins]);

  const signInWithGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signOutUser = useCallback(async () => {
    await signOut(auth);
  }, []);

  const logAuditEvent = useCallback(
    async (action: AuditAction, targetId: string, summary: string, sha256?: string) => {
      if (!user || !user.emailVerified) return;
      const logId = sanitizeId(`log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      const digest =
        sha256 && /^[a-f0-9]{64}$/.test(sha256)
          ? sha256
          : await computeSha256Hex(`${action}|${targetId}|${summary}|${user.uid}|${Date.now()}`);
      const path = `auditLogs/${logId}`;
      try {
        await setDoc(doc(db, 'auditLogs', logId), {
          action,
          targetId: targetId.slice(0, 128),
          summary: summary.slice(0, 400),
          actorId: user.uid,
          actorName: (user.displayName || 'Researcher').slice(0, 100),
          sha256: digest,
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user]
  );

  const logActivityEvent = useCallback(
    async (input: LogActivityInput) => {
      if (!user || !user.emailVerified) return;
      const eventId = sanitizeId(`act_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
      const path = `activityEvents/${eventId}`;
      const cleanSummary = input.summary.trim().slice(0, 300);
      if (cleanSummary.length < 2) return;

      const payload: Record<string, unknown> = {
        eventType: input.eventType,
        actorId: user.uid,
        actorName: (user.displayName || 'Researcher').slice(0, 100),
        targetId: input.targetId.trim().slice(0, 128) || 'workbench',
        targetLabel: input.targetLabel.trim().slice(0, 160) || 'Shared Workbench',
        summary: cleanSummary,
        visibility: 'public',
        createdAt: serverTimestamp(),
      };

      if (input.detail && input.detail.trim().length > 0) {
        payload.detail = input.detail.trim().slice(0, 220);
      }
      if (Array.isArray(input.datasetIds) && input.datasetIds.length > 0) {
        payload.datasetIds = input.datasetIds.slice(0, 4).map((id) => id.slice(0, 128));
      }
      if (typeof input.timeSec === 'number' && Number.isFinite(input.timeSec)) {
        payload.timeSec = Math.max(0, Math.min(86400, Number(input.timeSec)));
      }
      if (input.normalization) {
        payload.normalization = input.normalization;
      }
      if (typeof input.smoothingWindow === 'number' && Number.isFinite(input.smoothingWindow)) {
        payload.smoothingWindow = Math.max(1, Math.min(15, Math.round(input.smoothingWindow)));
      }
      if (typeof input.windowStart === 'number' && Number.isFinite(input.windowStart)) {
        payload.windowStart = Math.max(0, Math.min(47, Math.round(input.windowStart)));
      }
      if (typeof input.windowEnd === 'number' && Number.isFinite(input.windowEnd)) {
        payload.windowEnd = Math.max(0, Math.min(47, Math.round(input.windowEnd)));
      }

      try {
        await setDoc(doc(db, 'activityEvents', eventId), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user]
  );

  // Ensures a curated dataset has a live Firestore parent document before subcollection writes
  const ensureDatasetDocument = useCallback(
    async (dataset: ResearchDataset) => {
      if (!user || !user.emailVerified) {
        throw new Error('Sign in with a verified Google account to collaborate in Cloud Firestore.');
      }
      const docId = sanitizeId(dataset.id);
      const dsRef = doc(db, 'datasets', docId);
      const path = `datasets/${docId}`;
      try {
        const snap = await getDoc(dsRef);
        if (snap.exists()) return;
      } catch {
        // Proceed to create if not found
      }
      const validSha = /^[a-f0-9]{64}$/.test(dataset.sha256)
        ? dataset.sha256
        : await computeSha256Hex(canonicalDatasetPayload(dataset));
      try {
        await setDoc(dsRef, {
          accession: dataset.accession.toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 40),
          title: dataset.title.slice(0, 180),
          summary: dataset.summary.slice(0, 2000),
          primaryDomain: dataset.primaryDomain,
          linkedDomains: dataset.linkedDomains.slice(0, 6),
          format: dataset.format,
          modality: dataset.modality.slice(0, 80),
          unit: dataset.unit.slice(0, 32),
          samplingRateHz: Math.max(0, Math.min(100000, Number(dataset.samplingRateHz))),
          subjectCount: Math.max(1, Math.min(1000000, Math.round(Number(dataset.subjectCount)))),
          license: dataset.license,
          complianceStandard: dataset.complianceStandard,
          provenance: dataset.provenance || (dataset.isCurated ? 'synthetic-demo' : 'user-published'),
          accessTier: dataset.accessTier || (dataset.primaryDomain === 'Genomics & Molecular Biology' ? 'controlled' : 'open'),
          ...(dataset.cohortGroupId ? { cohortGroupId: dataset.cohortGroupId.slice(0, 64) } : {}),
          sha256: validSha,
          encryptedEnvelope: Boolean(dataset.encryptedEnvelope),
          institution: dataset.institution.slice(0, 120),
          authorName: dataset.authorName.slice(0, 100),
          ownerId: user.uid,
          visibility: 'public',
          isCurated: Boolean(dataset.isCurated),
          sampleSeries: dataset.sampleSeries.slice(0, 64),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }
    },
    [user]
  );

  const publishDataset = useCallback(
    async (input: PublishDatasetInput): Promise<ResearchDataset> => {
      if (!user || !user.emailVerified) {
        throw new Error('Verified Google Sign-In is required to publish datasets.');
      }
      const cleanAccession = input.accession
        .trim()
        .toUpperCase()
        .replace(/[^A-Z0-9-]/g, '')
        .slice(0, 40);
      if (cleanAccession.length < 5) {
        throw new Error('Accession ID must contain at least 5 uppercase alphanumeric/hyphen characters.');
      }
      const series = input.sampleSeries.slice(0, 64).map((n) => (Number.isFinite(n) ? Number(n) : 0));
      if (series.length < 4) {
        throw new Error('Provide at least 4 numeric signal points.');
      }

      const sha256 = await computeSha256Hex(
        canonicalDatasetPayload({
          accession: cleanAccession,
          title: input.title.trim().slice(0, 180),
          format: input.format,
          samplingRateHz: input.samplingRateHz,
          subjectCount: input.subjectCount,
          sampleSeries: series,
        })
      );

      const docId = sanitizeId(`${cleanAccession.toLowerCase()}_${Date.now().toString(36)}`);
      const path = `datasets/${docId}`;

      const resolvedAccessTier =
        input.accessTier || (input.primaryDomain === 'Genomics & Molecular Biology' ? 'controlled' : 'open');

      const payload: Record<string, unknown> = {
        accession: cleanAccession,
        title: input.title.trim().slice(0, 180),
        summary: input.summary.trim().slice(0, 2000),
        primaryDomain: input.primaryDomain,
        linkedDomains: input.linkedDomains.filter((d) => d !== input.primaryDomain).slice(0, 6),
        format: input.format,
        modality: input.modality.trim().slice(0, 80),
        unit: input.unit.trim().slice(0, 32),
        samplingRateHz: Math.max(0, Math.min(100000, Number(input.samplingRateHz))),
        subjectCount: Math.max(1, Math.min(1000000, Math.round(Number(input.subjectCount)))),
        license: input.license,
        complianceStandard: input.complianceStandard,
        provenance: 'user-published',
        accessTier: resolvedAccessTier,
        ...(input.cohortGroupId?.trim() ? { cohortGroupId: input.cohortGroupId.trim().slice(0, 64) } : {}),
        sha256,
        encryptedEnvelope: input.encryptedEnvelope,
        institution: input.institution.trim().slice(0, 120),
        authorName: (user.displayName || 'Verified Researcher').slice(0, 100),
        ownerId: user.uid,
        visibility: input.visibility,
        isCurated: false,
        sampleSeries: series,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      if (input.cipherPayload && input.cipherPayload.length > 0) {
        payload.cipherPayload = input.cipherPayload.slice(0, 16000);
      }

      try {
        await setDoc(doc(db, 'datasets', docId), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }

      await logAuditEvent(
        'DATASET_PUBLISHED',
        cleanAccession,
        `Published ${input.format} dataset "${input.title.trim().slice(0, 80)}" (de-identified data only; publisher attested)`,
        sha256
      );

      const now = Date.now();
      return {
        id: docId,
        accession: cleanAccession,
        title: String(payload.title),
        summary: String(payload.summary),
        primaryDomain: input.primaryDomain,
        linkedDomains: payload.linkedDomains as ScientificDomain[],
        format: input.format,
        modality: String(payload.modality),
        unit: String(payload.unit),
        samplingRateHz: Number(payload.samplingRateHz),
        subjectCount: Number(payload.subjectCount),
        license: input.license,
        complianceStandard: input.complianceStandard,
        provenance: 'user-published',
        accessTier: resolvedAccessTier,
        cohortGroupId: input.cohortGroupId?.trim() || undefined,
        sha256,
        encryptedEnvelope: input.encryptedEnvelope,
        cipherPayload: input.cipherPayload,
        institution: String(payload.institution),
        authorName: String(payload.authorName),
        ownerId: user.uid,
        visibility: input.visibility,
        isCurated: false,
        sampleSeries: series,
        createdAtMs: now,
        updatedAtMs: now,
        timeStepSec: 2.5,
      };
    },
    [user, logAuditEvent]
  );

  const deleteDataset = useCallback(
    async (datasetId: string) => {
      if (!user || !user.emailVerified) return;
      const docId = sanitizeId(datasetId);
      const path = `datasets/${docId}`;
      try {
        await deleteDoc(doc(db, 'datasets', docId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [user]
  );

  const addDatasetAnnotation = useCallback(
    async (
      dataset: ResearchDataset,
      category: AnnotationCategory,
      timeSec: number,
      body: string
    ): Promise<string> => {
      if (!user || !user.emailVerified) {
        throw new Error('Sign in with Google to pin live collaborative annotations.');
      }
      const trimmed = body.trim().slice(0, 1000);
      if (trimmed.length < 2) throw new Error('Annotation text must be at least 2 characters.');

      await ensureDatasetDocument(dataset);

      const dsId = sanitizeId(dataset.id);
      const noteId = sanitizeId(`note_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `datasets/${dsId}/annotations/${noteId}`;

      const clampedTime = Math.max(0, Math.min(86400, Number(timeSec)));

      try {
        await setDoc(doc(db, 'datasets', dsId, 'annotations', noteId), {
          datasetId: dsId,
          authorId: user.uid,
          authorName: (user.displayName || 'Researcher').slice(0, 100),
          category,
          timeSec: clampedTime,
          body: trimmed,
          visibility: 'public',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }

      try {
        await logActivityEvent({
          eventType: 'annotation_added',
          targetId: dsId,
          targetLabel: dataset.accession,
          summary: trimmed.slice(0, 220),
          detail: `${category} · t = ${clampedTime.toFixed(1)}s`,
          datasetIds: [dsId],
          timeSec: clampedTime,
        });
      } catch {
        // Non-blocking activity feed broadcast
      }

      return noteId;
    },
    [user, ensureDatasetDocument, logActivityEvent]
  );

  const deleteDatasetAnnotation = useCallback(
    async (datasetId: string, annotationId: string) => {
      if (!user || !user.emailVerified) return;
      const dsId = sanitizeId(datasetId);
      const noteId = sanitizeId(annotationId);
      const path = `datasets/${dsId}/annotations/${noteId}`;
      try {
        await deleteDoc(doc(db, 'datasets', dsId, 'annotations', noteId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }

      const matched = datasets.find((d) => d.id === datasetId || sanitizeId(d.id) === dsId);
      try {
        await logActivityEvent({
          eventType: 'annotation_deleted',
          targetId: dsId,
          targetLabel: matched?.accession || dsId,
          summary: 'Removed pinned timepoint annotation',
          datasetIds: [dsId],
        });
      } catch {
        // Non-blocking activity feed broadcast
      }
    },
    [user, datasets, logActivityEvent]
  );

  const addAnnotationReply = useCallback(
    async (
      dataset: ResearchDataset,
      annotation: DatasetAnnotation,
      body: string
    ): Promise<string> => {
      if (!user || !user.emailVerified) {
        throw new Error('Sign in with Google to reply to timestamped annotation threads.');
      }
      const trimmed = body.trim().slice(0, 1000);
      if (trimmed.length < 1) throw new Error('Reply text cannot be empty.');

      const dsId = sanitizeId(annotation.datasetId || dataset.id);
      const annId = sanitizeId(annotation.id);
      const replyId = sanitizeId(`rep_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `datasets/${dsId}/annotations/${annId}/replies/${replyId}`;

      try {
        await setDoc(doc(db, 'datasets', dsId, 'annotations', annId, 'replies', replyId), {
          datasetId: dsId,
          annotationId: annId,
          authorId: user.uid,
          authorName: (user.displayName || 'Researcher').slice(0, 100),
          body: trimmed,
          visibility: 'public',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }

      try {
        await logActivityEvent({
          eventType: 'annotation_reply_added',
          targetId: dsId,
          targetLabel: dataset.accession,
          summary: trimmed.slice(0, 220),
          detail: `Thread reply · t = ${annotation.timeSec.toFixed(1)}s`,
          datasetIds: [dsId],
          timeSec: annotation.timeSec,
        });
      } catch {
        // Non-blocking activity feed broadcast
      }

      return replyId;
    },
    [user, logActivityEvent]
  );

  const deleteAnnotationReply = useCallback(
    async (datasetId: string, annotationId: string, replyId: string) => {
      if (!user || !user.emailVerified) return;
      const dsId = sanitizeId(datasetId);
      const annId = sanitizeId(annotationId);
      const repId = sanitizeId(replyId);
      const path = `datasets/${dsId}/annotations/${annId}/replies/${repId}`;
      try {
        await deleteDoc(doc(db, 'datasets', dsId, 'annotations', annId, 'replies', repId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [user]
  );

  const heartbeatPresence = useCallback(
    async (dataset: ResearchDataset, activeView: string) => {
      if (!user || !user.emailVerified) return;
      try {
        await ensureDatasetDocument(dataset);
        const dsId = sanitizeId(dataset.id);
        const ref = doc(db, 'datasets', dsId, 'presence', user.uid);
        await setDoc(ref, {
          datasetId: dsId,
          userId: user.uid,
          displayName: (user.displayName || 'Researcher').slice(0, 100),
          activeView: activeView.slice(0, 64),
          visibility: 'public',
          lastSeenAt: serverTimestamp(),
        });
      } catch (err) {
        console.warn('Presence heartbeat skipped:', err);
      }
    },
    [user, ensureDatasetDocument]
  );

  const saveCrossDomainStudy = useCallback(
    async (input: SaveStudyInput): Promise<CrossDomainStudy> => {
      if (!user || !user.emailVerified) {
        throw new Error('Sign in with Google to save shared cross-domain studies.');
      }
      const studyId = sanitizeId(`study_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `studies/${studyId}`;
      const payload = {
        title: input.title.trim().slice(0, 160),
        hypothesis: input.hypothesis.trim().slice(0, 1500),
        datasetIds: input.datasetIds.slice(0, 4),
        normalization: input.normalization,
        smoothingWindow: Math.max(1, Math.min(15, Math.round(input.smoothingWindow))),
        peakCorrelation: Math.max(-1, Math.min(1, Number(input.peakCorrelation))),
        ownerId: user.uid,
        ownerName: (user.displayName || 'Researcher').slice(0, 100),
        visibility: input.visibility,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      try {
        await setDoc(doc(db, 'studies', studyId), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }

      if (payload.visibility === 'public') {
        try {
          const normLabel =
            payload.normalization === 'zscore'
              ? 'Z-Score'
              : payload.normalization === 'minmax'
              ? 'Min-Max'
              : 'Raw';
          await logActivityEvent({
            eventType: 'study_saved',
            targetId: studyId,
            targetLabel: payload.title,
            summary: payload.hypothesis.slice(0, 220),
            detail: `${normLabel} · ${payload.smoothingWindow} pts · ${payload.datasetIds.length} layers`,
            datasetIds: payload.datasetIds,
            normalization: payload.normalization,
            smoothingWindow: payload.smoothingWindow,
          });
        } catch {
          // Non-blocking activity feed broadcast
        }
      }

      const now = Date.now();
      return {
        id: studyId,
        ...payload,
        createdAtMs: now,
        updatedAtMs: now,
      };
    },
    [user, logActivityEvent]
  );

  const addStudyComment = useCallback(
    async (studyId: string, body: string) => {
      if (!user || !user.emailVerified) {
        throw new Error('Sign in with Google to post collaborative study comments.');
      }
      const sId = sanitizeId(studyId);
      const commentId = sanitizeId(`cmt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const path = `studies/${sId}/comments/${commentId}`;
      const cleanBody = body.trim().slice(0, 1200);
      try {
        await setDoc(doc(db, 'studies', sId, 'comments', commentId), {
          studyId: sId,
          authorId: user.uid,
          authorName: (user.displayName || 'Researcher').slice(0, 100),
          body: cleanBody,
          visibility: 'public',
          createdAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }

      const matchedStudy = studies.find((s) => s.id === studyId || sanitizeId(s.id) === sId);
      try {
        await logActivityEvent({
          eventType: 'study_comment_added',
          targetId: sId,
          targetLabel: matchedStudy?.title || sId,
          summary: cleanBody.slice(0, 220),
          detail: 'Shared study discussion note',
          datasetIds: matchedStudy?.datasetIds,
        });
      } catch {
        // Non-blocking activity feed broadcast
      }
    },
    [user, studies, logActivityEvent]
  );

  const deleteStudyComment = useCallback(
    async (studyId: string, commentId: string) => {
      if (!user || !user.emailVerified) return;
      const sId = sanitizeId(studyId);
      const cId = sanitizeId(commentId);
      const path = `studies/${sId}/comments/${cId}`;
      try {
        await deleteDoc(doc(db, 'studies', sId, 'comments', cId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [user]
  );

  const saveCustomPlugin = useCallback(
    async (input: SavePluginInput): Promise<AnalysisPlugin> => {
      if (!user || !user.emailVerified) {
        throw new Error('Sign in with Google to register custom plug-ins.');
      }
      const pluginId = sanitizeId(`plg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`);
      const cleanVersion = /^\d+\.\d+\.\d+$/.test(input.version.trim()) ? input.version.trim() : '1.0.0';
      const path = `plugins/${pluginId}`;
      const payload = {
        name: input.name.trim().slice(0, 100),
        description: input.description.trim().slice(0, 600),
        targetFormat: input.targetFormat,
        version: cleanVersion,
        code: input.code.slice(0, 8000),
        authorId: user.uid,
        authorName: (user.displayName || 'Researcher').slice(0, 100),
        visibility: input.visibility,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      try {
        await setDoc(doc(db, 'plugins', pluginId), payload);
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, path);
      }

      const codeHash = await computeSha256Hex(payload.code);
      await logAuditEvent(
        'PLUGIN_REGISTERED',
        pluginId,
        `Registered sandboxed plug-in "${payload.name}" v${payload.version} (${payload.targetFormat})`,
        codeHash
      );

      const now = Date.now();
      return {
        id: pluginId,
        ...payload,
        createdAtMs: now,
        updatedAtMs: now,
      };
    },
    [user, logAuditEvent]
  );

  const deleteCustomPlugin = useCallback(
    async (pluginId: string) => {
      if (!user || !user.emailVerified) return;
      const pId = sanitizeId(pluginId);
      const path = `plugins/${pId}`;
      try {
        await deleteDoc(doc(db, 'plugins', pId));
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, path);
      }
    },
    [user]
  );

  const acceptDataUseAgreement = useCallback(async () => {
    if (!user || !user.emailVerified) {
      throw new Error('Sign in with Google to sign the HIPAA/GDPR Data Use Agreement.');
    }
    const privRef = doc(db, 'users', user.uid, 'private', 'account');
    const path = `users/${user.uid}/private/account`;
    try {
      await updateDoc(privRef, {
        duaAccepted: true,
        updatedAt: serverTimestamp(),
      });
      setPrivateAccount((prev) => (prev ? { ...prev, duaAccepted: true } : prev));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
    await logAuditEvent(
      'DUA_SIGNED',
      user.uid,
      'Accepted SynapseAtlas Institutional HIPAA Safe Harbor & GDPR Data Use Agreement'
    );
  }, [user, logAuditEvent]);

  const rotatePersonalApiKey = useCallback(async () => {
    if (!user || !user.emailVerified) {
      throw new Error('Sign in with Google to issue a personal scoped API key.');
    }
    const randomBytes = crypto.getRandomValues(new Uint8Array(24));
    const tokenBody = Array.from(randomBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const rawKey = `satl_live_${tokenBody}`;
    const prefix = rawKey.slice(0, 18);
    const hash = await computeSha256Hex(rawKey);

    const privRef = doc(db, 'users', user.uid, 'private', 'account');
    const path = `users/${user.uid}/private/account`;
    try {
      await updateDoc(privRef, {
        apiKeyPrefix: prefix,
        apiKeyHash: hash,
        updatedAt: serverTimestamp(),
      });
      setPrivateAccount((prev) => (prev ? { ...prev, apiKeyPrefix: prefix, apiKeyHash: hash } : prev));
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }

    await logAuditEvent(
      'API_KEY_ROTATED',
      prefix,
      `Rotated personal REST API credential (${prefix}...) — SHA-256 hash persisted in isolated vault`,
      hash
    );

    return { rawKey, prefix };
  }, [user, logAuditEvent]);

  const updateResearcherProfile = useCallback(
    async (institution: string, specialty: string) => {
      if (!user || !user.emailVerified) return;
      const pubRef = doc(db, 'users', user.uid, 'public', 'profile');
      const path = `users/${user.uid}/public/profile`;
      const cleanInst = institution.trim().slice(0, 120) || 'Independent Research Lab';
      const cleanSpec = specialty.trim().slice(0, 100) || 'Physiology & Neuroscience';
      try {
        await updateDoc(pubRef, {
          institution: cleanInst,
          specialty: cleanSpec,
          updatedAt: serverTimestamp(),
        });
        setPublicProfile((prev) =>
          prev ? { ...prev, institution: cleanInst, specialty: cleanSpec } : prev
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [user]
  );

  const value = useMemo<FirebaseContextValue>(
    () => ({
      user,
      authReady,
      isAdmin,
      loadingCloud,
      datasets,
      studies,
      plugins,
      auditLogs,
      activityEvents,
      publicProfile,
      privateAccount,
      signInWithGoogle,
      signOutUser,
      ensureDatasetDocument,
      publishDataset,
      deleteDataset,
      addDatasetAnnotation,
      deleteDatasetAnnotation,
      addAnnotationReply,
      deleteAnnotationReply,
      heartbeatPresence,
      saveCrossDomainStudy,
      addStudyComment,
      deleteStudyComment,
      saveCustomPlugin,
      deleteCustomPlugin,
      logAuditEvent,
      logActivityEvent,
      acceptDataUseAgreement,
      rotatePersonalApiKey,
      updateResearcherProfile,
    }),
    [
      user,
      authReady,
      isAdmin,
      loadingCloud,
      datasets,
      studies,
      plugins,
      auditLogs,
      activityEvents,
      publicProfile,
      privateAccount,
      signInWithGoogle,
      signOutUser,
      ensureDatasetDocument,
      publishDataset,
      deleteDataset,
      addDatasetAnnotation,
      deleteDatasetAnnotation,
      addAnnotationReply,
      deleteAnnotationReply,
      heartbeatPresence,
      saveCrossDomainStudy,
      addStudyComment,
      deleteStudyComment,
      saveCustomPlugin,
      deleteCustomPlugin,
      logAuditEvent,
      logActivityEvent,
      acceptDataUseAgreement,
      rotatePersonalApiKey,
      updateResearcherProfile,
    ]
  );

  return <FirebaseContext.Provider value={value}>{children}</FirebaseContext.Provider>;
}

export function useFirebase() {
  const ctx = useContext(FirebaseContext);
  if (!ctx) throw new Error('useFirebase must be used within FirebaseProvider');
  return ctx;
}
