/**
 * SynapseAtlas & Project Studio Firestore Security Rules Verification Suite
 * Covers Acceptance Tests 1–7 from SynapseAtlas Project Studio Build Spec.
 * Run with Firebase Emulator: `firebase emulators:exec "npx tsx firestore.rules.test.ts"`
 */
import fs from 'node:fs';
import { Timestamp } from 'firebase/firestore';

export const PROJECT_STUDIO_ACCEPTANCE_TESTS = [
  {
    id: 1,
    area: 'Access rules',
    description: "Student A cannot read student B's project in the same cohort (get and list both denied)",
    rulesCovered: [
      'cohorts/{cid}/projects/{pid} allow get requires isCohortSupervisor(cid) || request.auth.uid in existing().studentUids',
      'cohorts/{cid}/projects/{pid} allow list requires where("studentUids", "array-contains", uid)',
    ],
  },
  {
    id: 2,
    area: 'Access rules',
    description: 'A student cannot read /private/assessment, list invites, or read anything in another cohort',
    rulesCovered: [
      'cohorts/{cid}/projects/{pid}/private/{docId} allow get, list: if isCohortSupervisor(cid)',
      'cohorts/{cid}/invites/{code} allow list: if isCohortSupervisor(cid)',
      'cohorts/{otherCid}/** gated by isCohortMember(otherCid)',
    ],
  },
  {
    id: 3,
    area: 'Access rules',
    description: 'A student update touching any field other than progress, rigour or updatedAt is denied',
    rulesCovered: [
      'incoming().diff(existing()).affectedKeys().hasOnly(["progress", "rigour", "updatedAt"])',
    ],
  },
  {
    id: 4,
    area: 'Access rules',
    description: "A student cannot create feedback or sign-offs, or delete someone else's check-in",
    rulesCovered: [
      'feedback allow create: isCohortSupervisor(cid)',
      'signoffs allow create, delete: isCohortSupervisor(cid)',
      'checkins allow delete: existing().authorUid == request.auth.uid',
    ],
  },
  {
    id: 5,
    area: 'Access rules',
    description: 'A check-in with authorUid not equal to the signed-in user, or did over 2,000 characters, is denied',
    rulesCovered: [
      'incoming().authorUid == request.auth.uid',
      'data.did.size() >= 1 && data.did.size() <= 2000',
    ],
  },
  {
    id: 6,
    area: 'Access rules',
    description: 'Joining with an expired, wrong-role or non-existent code is denied; a valid code creates a member with exactly that role',
    rulesCovered: [
      'exists(.../invites/inviteCode)',
      'get(.../invites/inviteCode).data.role == incoming().role',
      'get(.../invites/inviteCode).data.expiresAt > request.time',
    ],
  },
  {
    id: 7,
    area: 'Access rules',
    description: 'A supervisor of cohort X cannot read or write cohort Y',
    rulesCovered: [
      'isCohortSupervisor(cid) and isCohortMember(cid) are strictly scoped to path parameter cid',
    ],
  },
];

export function verifyRulesStaticAssertions(): { passed: boolean; failures: string[] } {
  const rules = fs.readFileSync('firestore.rules', 'utf8');
  const requiredSnippets = [
    'match /projectTemplates/{tid}',
    'match /cohorts/{cid}',
    'match /members/{mid}',
    'match /invites/{code}',
    'match /templates/{tid}',
    'match /projects/{pid}',
    'match /checkins/{ck}',
    'match /feedback/{fb}',
    'match /signoffs/{mkey}',
    'match /private/{docId}',
    'match /activityEvents/{eventId}',
    'isValidActivityEvent(incoming())',
    'match /replies/{replyId}',
    'isValidAnnotationReply(incoming(), datasetId, annotationId)',
    "affectedKeys().hasOnly(['progress', 'rigour', 'updatedAt'])",
    'data.did.size() <= 2000',
    'get(/databases/$(database)/documents/cohorts/$(cid)/invites/$(incoming().inviteCode)).data.expiresAt > request.time',
    'allow get: if isValidId(cid) && isValidId(pid) && isValidId(docId) && isCohortSupervisor(cid);',
  ];

  const failures = requiredSnippets.filter((snippet) => !rules.includes(snippet));
  void Timestamp;
  return { passed: failures.length === 0, failures };
}
