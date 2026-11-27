# SynapseAtlas: Project Studio module, build spec (v0.1)

**For:** neon (Google AI Studio build of SynapseAtlas)
**From:** Claude, 26 Nov 2026
**Reference implementation:** working prototype at https://claude.ai/artifact/6SKAC7eVQZj1mrdxThyTT8 (private to the owner); source in `reference-implementation.html`
**Seed content:** `project-studio-content.json`. Use it verbatim (see §2).

---

## 0. What this module does

Project Studio turns SynapseAtlas into a place where supervisors generate cross-disciplinary research projects for undergraduate and master's students, and then supervise progress.

- **Library:** 12 curated, ready-to-run projects across all seven SynapseAtlas domains. Each is built on a real, link-checked open dataset or on a simulation.
- **Draft:** an LLM drafts new briefs in the same structure, constrained to verified datasets, and a supervisor must review each draft.
- **Cohorts:** supervisors group students (a course, a lab intake) and invite people by code.
- **Project workspace:**
  - Students log weekly check-ins, mark milestones done and link evidence for a rigour checklist.
  - Supervisors sign off milestones, give feedback and keep a formative assessment that students cannot see.
- **Board:** each cohort's projects with progress and a status flag (on track, needs attention, blocked).
- **Export:** a brief as Markdown or as `synapseatlas.student-project/0.1` JSON.

**The method behind every brief.** Every brief, curated or drafted, follows six steps:
1. An open problem with real consequences.
2. A tool borrowed from another field.
3. A prediction about the shape or direction of an effect, plus what would falsify it.
4. Open data or simulation, with the analysis plan written first.
5. A negative control and a positive control before the main result.
6. Effect sizes with confidence intervals, with null results reported.

---

## 1. Placement in SynapseAtlas

- **Navigation:** keep the strict five-link top bar. Add **Student Projects** as a tab inside **Collaborate**.
- **Routes:**

| Route | View |
|---|---|
| `/collaborate/projects` | Landing. Signed-in users see their cohorts; everyone sees the Library. |
| `/collaborate/projects/library` | Library (public, no sign-in needed) |
| `/collaborate/projects/draft` | Draft (supervisors only) |
| `/collaborate/projects/method` | Method and guardrails (public) |
| `/collaborate/projects/c/:cohortId` | Cohort board |
| `/collaborate/projects/c/:cohortId/members` | Members and invite codes (supervisors only) |
| `/collaborate/projects/c/:cohortId/p/:projectId` | Project workspace |

- **Design:** use the existing SynapseAtlas tokens and rules. Metadata goes as unboxed text separated by `·`. Status is always icon + text + hue. No pill badges and no nested cards. The reference implementation already follows these rules, so copy its layout.

---

## 2. Seed content: do not regenerate

`project-studio-content.json` contains:

| Key | Contents |
|---|---|
| `domains` | the 7 SynapseAtlas domains |
| `levels` | UG = 10 weeks, MSc = 44 weeks |
| `milestones` | 10-step skeleton with `weekUG`, `weekMSc` and a default description |
| `rigour` | 8 checklist items |
| `rigourStates` | `todo`, `doing`, `done`, `na` |
| `rubric` | 7 criteria, scale 1–5 |
| `templates` | 12 curated briefs (schema in §3.1). Every dataset `url` was checked on 26 Nov 2026 |

**Rules:**
- Seed `templates` into `/projectTemplates/{id}` exactly as given, with `origin: "curated"`.
- **Do not paraphrase, extend or invent templates, datasets, URLs, accession numbers or "lessons".** The lessons come from real pilot analyses.
- If any URL later fails a link check, mark that dataset `verified: false`. Do not "fix" it with a guessed URL.

---

## 3. Data model (Firestore)

The model fixes one weakness of the prototype: it was flat, so every Contributor could see every project. Here, **cohorts** scope visibility, and students see only their own projects.

```
/projectTemplates/{templateId}                       curated library (public read)
/cohorts/{cohortId}
/cohorts/{cohortId}/members/{uid}                    role per person
/cohorts/{cohortId}/invites/{code}                   join codes
/cohorts/{cohortId}/templates/{templateId}           cohort-saved briefs (supervisor-made or reviewed LLM drafts)
/cohorts/{cohortId}/projects/{projectId}
/cohorts/{cohortId}/projects/{projectId}/checkins/{checkinId}
/cohorts/{cohortId}/projects/{projectId}/feedback/{feedbackId}
/cohorts/{cohortId}/projects/{projectId}/signoffs/{milestoneKey}
/cohorts/{cohortId}/projects/{projectId}/private/assessment
```

### 3.1 Types

```ts
type Level = "UG" | "MSc";
type MilestoneKey = "question" | "data" | "plan" | "baseline" | "neg" | "sim" | "main" | "robust" | "draft" | "final";
type RigourKey = "plan" | "quality" | "neg" | "pos" | "confound" | "effect" | "ident" | "null";

interface DatasetRef {
  name: string;
  url: string | null;          // https only
  access: string;              // e.g. "Open, PhysioNet", "Open, CC BY 4.0"
  verified: boolean;           // true only if the URL is in the curated list or matches a verified Catalog entry
  catalogId?: string;          // set when the URL/DOI matches a SynapseAtlas Catalog dataset
}

interface Brief {
  id?: string;
  title: string;
  domains: string[];           // subset of content.domains
  levels: Level[];
  difficulty?: "Introductory" | "Intermediate" | "Advanced";
  skills: string[];
  kind: "open" | "sim";
  question: string;
  why: string;
  borrowed: string;            // idea borrowed from another field
  hypothesis: string;
  falsify: string;             // what result would prove it wrong
  data: DatasetRef[];
  methods: string[];
  focus: Partial<Record<MilestoneKey, string>>;   // project-specific text per milestone
  risks: string[];
  stretch?: string;
  lesson?: string;
  provenance?: string;
  origin: "curated" | "supervisor" | "llm-draft";
  reviewedBy?: string;         // uid, required before an llm-draft can be assigned
  reviewedAt?: Timestamp;
}

interface Cohort { name: string; institution?: string; createdBy: string; createdAt: Timestamp; archivedAt?: Timestamp; }
interface Member { role: "supervisor" | "student"; addedAt: Timestamp; inviteCode?: string; }
interface Invite { role: "supervisor" | "student"; createdBy: string; expiresAt: Timestamp; label?: string; }

interface Project {
  title: string;
  level: Level;
  templateId: string | null;
  brief: Brief;                                   // frozen copy at creation
  studentUids: string[];
  supervisorUids: string[];
  startDate: string;                              // "YYYY-MM-DD", local date
  status: "active" | "paused" | "completed" | "archived";
  milestones: { key: MilestoneKey; title: string; week: number; focus: string }[];   // supervisor-owned definitions
  progress: Partial<Record<MilestoneKey, { done: boolean; doneAt: Timestamp | null }>>;  // student-writable
  rigour: Record<RigourKey, { state: "todo" | "doing" | "done" | "na"; evidence: string }>; // student-writable; evidence https URL or short text
  createdBy: string; createdAt: Timestamp; updatedAt: Timestamp;
}

interface CheckIn  { authorUid: string; createdAt: Timestamp; week: number; did: string; next: string; blockers: string; blocked: boolean; hours: number; }
interface Feedback { authorUid: string; createdAt: Timestamp; text: string; milestoneKey?: MilestoneKey; }
interface SignOff  { byUid: string; at: Timestamp; }               // doc id = milestone key
interface Assessment { scores: Record<string, 1|2|3|4|5>; notes: string; byUid: string; updatedAt: Timestamp; }
```

**Why milestone definitions and progress are separate.** Firestore rules cannot loop over arrays. Splitting supervisor-owned `milestones` from student-writable `progress` and `rigour` lets the rules restrict students to exactly those two fields.

**Identity.** Store **uids only**, never names or emails, in project documents. Resolve display names from `/users/{uid}/public/profile` at render time.

### 3.2 Derived values (compute client-side, never store)

- **Current week:** `floor((today − startDate) / 7 days) + 1`, or 0 if not started.
- **Due date of a milestone:** `startDate + (week × 7 − 1)` days.
- **Status**, first match wins:
  1. `status == "completed"` → Completed
  2. `status == "paused"` → Paused
  3. `today < startDate` → Not started
  4. Latest check-in has `blocked == true` → **Blocked**
  5. Any milestone not `progress.done` with due date < today, **or** more than 10 days since the last check-in (or since start if there are none) → **Needs attention**
  6. Otherwise → **On track**
- **Board sort order:** Blocked, Needs attention, On track, Not started, Paused, Completed.

---

## 4. Security rules

Starter-tier projects can't use the Admin SDK, so roles live in `/cohorts/{cid}/members/{uid}`, not custom claims. Treat this as a starting point and test it with the Firebase emulator (§9).

```
rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    function signedIn() { return request.auth != null; }
    function me() { return request.auth.uid; }
    function cohortPath(cid) { return /databases/$(database)/documents/cohorts/$(cid); }
    function memberDoc(cid) { return get(/databases/$(database)/documents/cohorts/$(cid)/members/$(me())); }
    function isMember(cid) { return signedIn() && exists(/databases/$(database)/documents/cohorts/$(cid)/members/$(me())); }
    function isSupervisor(cid) { return isMember(cid) && memberDoc(cid).data.role == 'supervisor'; }
    function projectDoc(cid, pid) { return get(/databases/$(database)/documents/cohorts/$(cid)/projects/$(pid)); }
    function isProjectStudent(cid, pid) { return signedIn() && me() in projectDoc(cid, pid).data.studentUids; }
    function canSeeProject(cid, pid) { return isSupervisor(cid) || isProjectStudent(cid, pid); }
    function shortText(v, n) { return v is string && v.size() <= n; }

    match /projectTemplates/{tid} {
      allow read: if true;
      allow write: if false;                 // seeded by repository admins only
    }

    match /cohorts/{cid} {
      allow read: if isMember(cid);
      allow create: if signedIn() && request.resource.data.createdBy == me();
      allow update: if isSupervisor(cid);
      allow delete: if false;                // archive instead

      match /members/{mid} {
        allow read: if isMember(cid);
        allow create: if signedIn() && mid == me() && (
          // the cohort creator bootstraps themselves as supervisor
          (get(cohortPath(cid)).data.createdBy == me() && request.resource.data.role == 'supervisor')
          // everyone else joins with a valid, unexpired invite code for that role
          || (request.resource.data.inviteCode is string
              && exists(/databases/$(database)/documents/cohorts/$(cid)/invites/$(request.resource.data.inviteCode))
              && get(/databases/$(database)/documents/cohorts/$(cid)/invites/$(request.resource.data.inviteCode)).data.role == request.resource.data.role
              && get(/databases/$(database)/documents/cohorts/$(cid)/invites/$(request.resource.data.inviteCode)).data.expiresAt > request.time));
        allow update: if isSupervisor(cid);
        allow delete: if isSupervisor(cid) || mid == me();
      }

      match /invites/{code} {
        allow get: if signedIn();            // possessing the code is the credential
        allow list, write: if isSupervisor(cid);
      }

      match /templates/{tid} {
        allow read: if isMember(cid);
        allow write: if isSupervisor(cid);
      }

      match /projects/{pid} {
        allow read: if canSeeProject(cid, pid);
        allow create, delete: if isSupervisor(cid);
        allow update: if isSupervisor(cid)
          || (isProjectStudent(cid, pid)
              && request.resource.data.diff(resource.data).affectedKeys().hasOnly(['progress', 'rigour', 'updatedAt']));

        match /checkins/{ck} {
          allow read: if canSeeProject(cid, pid);
          allow create: if isProjectStudent(cid, pid)
            && request.resource.data.authorUid == me()
            && shortText(request.resource.data.did, 2000)
            && shortText(request.resource.data.next, 2000)
            && shortText(request.resource.data.blockers, 2000)
            && request.resource.data.blocked is bool;
          allow update: if false;
          allow delete: if signedIn() && resource.data.authorUid == me();
        }
        match /feedback/{fb} {
          allow read: if canSeeProject(cid, pid);
          allow create: if isSupervisor(cid) && request.resource.data.authorUid == me() && shortText(request.resource.data.text, 4000);
          allow update: if false;
          allow delete: if isSupervisor(cid) && resource.data.authorUid == me();
        }
        match /signoffs/{mkey} {
          allow read: if canSeeProject(cid, pid);
          allow create, delete: if isSupervisor(cid);
          allow update: if false;
        }
        match /private/{doc} {
          allow read, write: if isSupervisor(cid);   // assessment: never visible to students
        }
      }
    }
  }
}
```

**Notes:**
- **Rules are not filters.** A student's project query must include `where('studentUids', 'array-contains', uid)`; supervisors query the whole cohort.
- **Invite codes:** generate them with `crypto.getRandomValues`, at least 12 characters. The code itself is the secret. Rules cannot enforce a use count, so supervisors revoke codes by deleting them; the default expiry is 14 days.
- **Membership is not page access.** Adding a uid to `studentUids` gives no access unless that person is also a cohort member. The UI should only offer existing members in its pickers.

---

## 5. Views

### 5.1 Library (public)
- **Left rail:**
  - search box (title and question)
  - Level (Any / UG / MSc)
  - Data (Any / Open data / Simulation)
  - Domain checkboxes
  - note: "Every dataset link in the built-in library was checked on 26 Nov 2026."
- **Main:** a list of templates (title, then domains · levels · data type) and a brief inspector.
- **Brief inspector sections, in order:**
  1. Question
  2. Why it matters
  3. Idea borrowed from another field
  4. Hypothesis and what would prove it wrong (two-row definition list)
  5. Data: links, access, and an "Unverified link" flag when `verified == false`
  6. Methods (numbered)
  7. Milestones table with a UG/MSc toggle; weeks come from the skeleton, text from `focus[key]` or the default description
  8. Risks
  9. Extension
  10. Lesson from our pilot work, with provenance
- **Actions:**
  - **Start this project** (supervisors of at least one cohort)
  - **Copy brief** (Markdown, §7)
  - **Copy as SynapseAtlas JSON** (§7)
  - **Download .md**
  - **Open in Catalog** when `catalogId` is set
- **Cohort templates:** shown under the curated ones, labelled "Saved by a supervisor".

### 5.2 Start project (dialog, supervisors)
- **Fields:** cohort, title (prefilled), level, start date (default today), students (picker of cohort members with role student), supervisors (picker, self preselected).
- **Validation:** title required, start date required, at least one student.
- **Creation:**
  - `brief` is a frozen copy of the template.
  - `milestones` come from the skeleton at the chosen level, using the brief's `focus`.
  - `progress` starts empty and every `rigour` item starts at `todo`.
- Writes an audit entry (§8).
- An **LLM draft cannot be started** until a supervisor has reviewed it (`reviewedBy` set). See §6.

### 5.3 Cohort board
- **Summary line:** active projects · need attention · check-ins in the last 7 days · milestones overdue.
- **Filter:** Mine / Active / All. Students only ever see their own projects.
- **Table columns:** Student(s) · Project (title, level · week n) · Progress (bar + done/total) · Next milestone (title + "due 14 Dec" or "2 overdue") · Last check-in (relative) · Status (icon + label). Clicking a row opens the workspace.
- **Empty state, supervisor:** "Open the library, choose a project and select Start this project."
- **Empty state, student:** "When a supervisor starts a project with you as the student, it appears here."
- **Status rules** are explained in the rail.

### 5.4 Members (supervisors)
- **Members list:** role, with remove.
- **Create invite code:** pick role and expiry, then show a copyable code and the join link `/collaborate/projects/join?c=<cid>&code=<code>`.
- **Join flow:** the person signs in, the page creates `members/{uid}` with `{role, inviteCode, addedAt}`, and the rules validate it.

### 5.5 Project workspace
- **Header:**
  - back link, title, then level · domains · started date · week n of N, and the status label
  - Students and Supervisors (avatars + names)
  - supervisor actions: Mark completed, Pause/Set active, Edit people, Delete (two-step confirm)
- **Milestones panel.** Each row shows week, title, focus text and a state:
  - **Signed off** by X on date
  - **Awaiting sign-off** (done but not signed off)
  - **Overdue**
  - **Due** on date

  Students tick **Done** (writes `progress[key]`). Supervisors see **Sign off** on done items (creates `signoffs/{key}`) and **Undo sign-off**. Students cannot untick a milestone once it is signed off.
- **Rigour checklist panel:** 8 items, each with a state select and an evidence field (an https link to a notebook, commit, figure or SynapseAtlas study/plug-in id). Students edit, supervisors read. Don't re-render a field while it has focus.
- **Weekly check-ins panel.** The form is for students only:
  - What I did (required)
  - What's next
  - Blockers
  - Hours this week
  - checkbox "I'm stuck and need help", which sets `blocked`

  The log shows newest first: author, week · date, hours, and "Asked for help" in red with an icon. Authors can delete their own check-ins.
- **Supervisor feedback panel:** a supervisor form, and a log all project members can see.
- **Assessment panel:** **rendered only for supervisors**, and the data is unreadable to others under the rules.
  - 7 rubric criteria × 1–5 (Not yet, Developing, Competent, Strong, Exceptional), plus notes.
  - Labelled: "Visible to supervisors only. Formative: use your institution's marking scheme for grades."
- **Project brief:** collapsible, read-only frozen copy.

### 5.6 Method page (public)
Use the text of the reference implementation's Method view:
- the six steps
- lessons from the pilot work
- guardrails for cross-domain work
- setup for your group

---

## 6. Drafting with an LLM (server-side)

- **Endpoint:** `POST /api/v1/projects/draft` on the Express server, so the model API key never reaches the browser.
- **Access:** signed-in supervisors only. Verify the Firebase ID token server-side with the public JWKS; no Admin SDK is needed.
- **Rate limit:** 10 per user per hour.

**Request body:**

```json
{ "level": "UG" | "MSc", "domains": ["..."], "topic": "<=600 chars", "skills": "<=200 chars", "kind": "open" | "sim" | "any" }
```

**Prompt.** Use this verbatim; `{allowed_datasets}` is one line per entry, as `name | url | access`:

```
Design one research project brief for a {undergraduate (10-week) | master's (about 44-week)} student.
Domains: {domains or "any of: <all 7>"}.
Student interests: {topic or "not stated"}.
Student skills: {skills or "not stated"}.
Data preference: {an open dataset | simulation only | either open data or simulation}.

The brief must follow this method:
1. Start from an open problem with real consequences.
2. Borrow one specific tool or idea from another field.
3. State the hypothesis as a prediction about the shape or direction of an effect, and say what result would falsify it.
4. Use open data or simulation, with an analysis plan written before the main analysis.
5. Include a negative control (a test that should find nothing) and a positive control or simulation with a known answer.
6. Report effect sizes with confidence intervals, and report null results.
Only correlate signals measured in the same people at the same time.

Allowed datasets (name | url | access). Use only these, copying name and url exactly, or use simulation. If none fits, give one data item named "Dataset to be identified by the supervisor" with an empty url:
{allowed_datasets}
Never invent datasets, URLs, accession numbers, citations or numerical results, and never claim prior findings.

Reply with only a JSON object of this shape:
{"title": string (max 80 characters), "domains": [strings from the domain list], "difficulty": "Introductory" | "Intermediate" | "Advanced", "skills": [strings],
 "question": string, "why": string, "borrowed": string, "hypothesis": string, "falsify": string,
 "data": [{"name": string, "url": string, "access": string}], "methods": [4 short strings],
 "focus": {"data": string, "baseline": string, "neg": string, "sim": string, "main": string}, "risks": [2 strings], "stretch": string}
Write plain, short sentences a student can act on.
```

**`allowed_datasets`:** the curated template datasets, plus Catalog datasets with `provenance == "external-verified"` (§10). Never include user-published or synthetic demo datasets.

**Server-side validation** (port `cleanDraft()` from the reference implementation):
- Parse the JSON. Trim and length-cap every string. Keep at most 6 methods, 4 risks, 5 skills and 3 data items.
- Drop domains that aren't in the list.
- URLs: keep only `https`. Set `verified = true` only if the URL is in the allowed list; otherwise keep the URL but set `verified = false`.
- Set `kind = "sim"` when no data item has a URL.
- Set `origin = "llm-draft"`, with `provenance = "Drafted with <model>, <date>"`.
- Reject the draft (HTTP 422, "The model returned an incomplete brief. Try again.") if `question` or `hypothesis` is missing.

**UI:**
- Banner: "Draft from the model. A supervisor must check the question, data and methods before a student starts. Links marked unverified are not in the checked list."
- Buttons: **Save to cohort library**, which saves with `reviewedBy` unset; and **Mark reviewed**, which sets `reviewedBy` and `reviewedAt` and enables Start.
- Show "Thinking…" while waiting, a Stop button (abort the fetch), and plain error messages.

---

## 7. Exports

**Markdown.** Port `briefMarkdown()`:
- title, then level · domains · difficulty
- the brief sections
- milestones as "Week n: title. focus"
- the rigour checklist as `- [ ]` items

**JSON**, schema `synapseatlas.student-project/0.1`:

```json
{
  "schema": "synapseatlas.student-project/0.1",
  "source": "SynapseAtlas Project Studio",
  "title": "...", "level": "UG", "domains": ["..."],
  "question": "...", "hypothesis": "...", "falsification": "...", "borrowedIdea": "...",
  "datasets": [{ "name": "...", "url": "https://...", "access": "...", "linkVerified": true }],
  "milestones": [{ "key": "question", "title": "...", "week": 1, "focus": "..." }],
  "rigourChecklist": ["plan", "quality", "neg", "pos", "confound", "effect", "ident", "null"]
}
```

Also accept this schema on import into a cohort library. Import sets `origin = "supervisor"`, recomputes `verified` against the allowed list, and never trusts an incoming `linkVerified`.

---

## 8. Audit and privacy

- **Audit events.** Append to the existing `/auditLogs`:
  - `project.created`, `project.deleted`, `project.status`
  - `milestone.signoff`, `milestone.signoff_removed`
  - `assessment.saved`
  - `cohort.member_added`, `cohort.member_removed`, `invite.created`

  These logs are written by the client, so they show activity but don't prove it. Say so in the Compliance view. A tamper-evident log needs server-side writes.
- **Student records:**
  - They are personal data and may be education records under FERPA or GDPR.
  - Minimise: uids only, no grades export, no free-text fields beyond those listed.
  - Show a notice in check-in and feedback forms: "Don't include health or other sensitive personal information."
- **Retention:** archive a project 12 months after `completed` (configurable per cohort). Archived projects are read-only for supervisors and hidden from students.
- **Assessment:** lives only under `/private/assessment` and is never included in exports.

---

## 9. Acceptance tests

Use Firebase emulator rules tests plus UI checks. All must pass before release.

**Access rules:**
1. Student A cannot read student B's project in the same cohort (`get` and `list` both denied).
2. A student cannot read `/private/assessment`, `invites` (list), or another cohort's anything.
3. A student update touching any field other than `progress`, `rigour` or `updatedAt` (title, studentUids, milestones, status) is denied.
4. A student cannot create feedback or sign-offs, or delete another person's check-in.
5. A check-in with `authorUid != me()`, or `did` longer than 2,000 characters, is denied.
6. Joining with an expired code, a wrong-role code or a non-existent code is denied. A valid code creates a member with exactly that role.
7. A supervisor of cohort X cannot read or write cohort Y.

**Behaviour:**

8. Status logic matches §3.2, including blocked precedence and the 10-day quiet rule.
9. An LLM draft that contains an invented URL renders "Unverified link", and Start stays disabled until Mark reviewed.
10. The library shows exactly the 12 curated templates, with content identical to `project-studio-content.json`.
11. Phone width (400 px), light and dark themes: no horizontal page scroll, and the tables scroll inside their own container.

---

## 10. Platform changes this module depends on

These come from the SynapseAtlas sense check. The module is unsafe for students without them.

1. **Dataset provenance field.** Add `provenance: "external-verified" | "user-published" | "synthetic-demo"` to Catalog datasets.
   - Any seed or demo data that was generated rather than downloaded must be `synthetic-demo` and visibly labelled.
   - Only `external-verified` datasets (real DOI or URL, licence recorded) may appear in briefs.
2. **Cross-cohort coupling guard in the Workbench.** Correlation and phase-coupling views are allowed only when the datasets share participants and a common time base. Otherwise show them side by side with the note "Different people: comparison only, no correlation." The Workbench must never present cross-cohort correlations to students.
3. **Large files.** Raw recordings go in Cloud Storage or stay at the source repository. Firestore keeps metadata and small preview series only (1 MiB document limit).
4. **Compliance wording.** Replace "HIPAA/GDPR compliant" with "de-identified data only; publishers attest". Genomic datasets need a controlled-access tier.

---

## 11. Build order

| Phase | Deliverable | Done when |
|---|---|---|
| 1 | Types, Firestore rules, emulator tests | Tests 1–7 pass |
| 2 | Seed `/projectTemplates` from JSON; Library + brief inspector + exports | Test 10 passes; Markdown and JSON exports match §7 |
| 3 | Cohorts, members, invite/join flow | Test 6 passes end to end |
| 4 | Project workspace (milestones, rigour, check-ins, feedback, sign-offs, assessment) | Tests 3–5 pass through the UI |
| 5 | Cohort board and status logic | Test 8 passes |
| 6 | Draft endpoint + UI | Test 9 passes |
| 7 | Audit events, Catalog links, provenance field (§10) | Events appear in Compliance view |

**Don'ts:**
- Don't regenerate the library.
- Don't invent dataset links.
- Don't auto-publish LLM drafts.
- Don't expose assessments to students.
- Don't correlate data across cohorts.
