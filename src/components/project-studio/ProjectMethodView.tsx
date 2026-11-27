import { AlertTriangle, BookOpen, FlaskConical, Lock, ShieldCheck, Users } from 'lucide-react';
import { SIX_STEP_METHOD } from '../../types/projectStudio';
import { PILOT_WORK_LESSONS } from '../../data/projectStudioContent';

interface ProjectMethodViewProps {
  onOpenLibrary: () => void;
}

export function ProjectMethodView({ onOpenLibrary }: ProjectMethodViewProps) {
  return (
    <div className="space-y-6 max-w-4xl">
      {/* How these projects are built (6 steps) */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-lg font-semibold text-slate-900">How these projects are built</h2>
            <p className="text-xs text-slate-600 mt-1 max-w-2xl leading-relaxed">
              The library comes out of a working research process: physiology problems attacked with tools from other fields, tested on open data, and checked hard before anything is believed. Every brief, including drafted briefs, follows the same six steps.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenLibrary}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-md cursor-pointer shrink-0 self-start whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5" />
            Browse Library
          </button>
        </div>

        <ol className="divide-y divide-slate-100">
          {SIX_STEP_METHOD.map((item) => (
            <li key={item.step} className="py-3.5 flex items-start gap-3">
              <span className="font-mono text-xs font-semibold text-blue-700 w-6 shrink-0 pt-0.5 tabular-nums">
                0{item.step}
              </span>
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-900">{item.title}</div>
                <p className="text-xs text-slate-600 leading-relaxed">{item.detail}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      {/* Lessons from the pilot work */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-3">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <FlaskConical className="w-4 h-4 text-blue-700" />
          Lessons from the pilot work
        </h3>
        <ul className="divide-y divide-slate-100 text-xs text-slate-700 leading-relaxed">
          {PILOT_WORK_LESSONS.map((lesson, idx) => (
            <li key={idx} className="py-2.5 flex items-start gap-2.5">
              <span className="font-mono text-[11px] text-slate-400 pt-0.5 tabular-nums">
                0{idx + 1}
              </span>
              <span>{lesson}</span>
            </li>
          ))}
        </ul>
      </section>

      {/* Guardrails for cross-domain work */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-700" />
          Guardrails for cross-domain work
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs text-slate-700 leading-relaxed">
          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900">Same-cohort correlation rule</div>
            <p>
              Only correlate signals measured in the same people at the same time. Datasets from different cohorts can sit side by side in the Workbench with the notice{' '}
              <span className="font-semibold text-slate-900">
                &ldquo;Different people: comparison only, no correlation.&rdquo;
              </span>
            </p>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900">Verified links and licences</div>
            <p>
              Check every dataset link and licence. Never use invented or synthetic data without labelling it as{' '}
              <span className="font-mono">synthetic-demo</span>. Every dataset link in the built-in library was checked on 26 Nov 2026; any unrecognised URL is flagged{' '}
              <span className="font-semibold text-amber-700">Unverified link</span>.
            </p>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900">Supervisor review gate for drafts</div>
            <p>
              Model-generated drafts are starting points. A supervisor checks the question, data, and methods and clicks{' '}
              <span className="font-semibold text-slate-900">Mark reviewed</span> before a student begins.
            </p>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-md p-4 space-y-1.5">
            <div className="font-semibold text-slate-900">Large recordings and de-identification</div>
            <p>
              Raw recordings remain in their source repository or Cloud Storage; Firestore stores metadata and compact previews under 1 MiB. SynapseAtlas hosts de-identified data only (publishers attest), and genomic datasets use controlled-access tiers.
            </p>
          </div>
        </div>
      </section>

      {/* Setting this up for your group */}
      <section className="bg-white border border-slate-200 rounded-lg p-6 space-y-4">
        <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
          <Users className="w-4 h-4 text-blue-700" />
          Setting this up for your group
        </h3>

        <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
          <p>
            <span className="font-semibold text-slate-900">1. Create a cohort and invite members:</span> A supervisor creates a cohort and generates time-limited invite codes (12+ random characters) from the Members view. Share the link{' '}
            <span className="font-mono">/collaborate/projects/join?c=&lt;cohortId&gt;&amp;code=&lt;code&gt;</span> with co-supervisors or students.
          </p>
          <p>
            <span className="font-semibold text-slate-900">2. Supervisor and student workflows:</span> Supervisors start projects from the library, sign off milestones, post feedback, and keep formative assessments. Students log a weekly check-in, tick off milestones, and link evidence for each rigour item.
          </p>
          <p>
            <span className="font-semibold text-slate-900">3. Export and portability:</span>{' '}
            <span className="font-semibold text-slate-900">Copy as SynapseAtlas JSON</span> exports any brief in the portable{' '}
            <span className="font-mono">synapseatlas.student-project/0.1</span> schema, which can also be imported directly into another cohort library.
          </p>
          <p className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-md p-3.5">
            <Lock className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            <span>
              <span className="font-semibold text-slate-900">Cohort isolation &amp; private assessments:</span> Students only see their own assigned projects inside their cohort and cannot untick a signed-off milestone. Formative assessments live in a supervisor-only subcollection and are never visible to students or included in exports.
            </span>
          </p>
          <p className="flex items-start gap-2 bg-slate-50 border border-slate-200 rounded-md p-3.5">
            <ShieldCheck className="w-4 h-4 text-slate-600 shrink-0 mt-0.5" />
            <span>
              <span className="font-semibold text-slate-900">Student privacy (FERPA / GDPR):</span> Keep sensitive personal or health information out of check-ins and feedback, and follow your institution&apos;s policy on student records. Project documents store user IDs only, never emails.
            </span>
          </p>
        </div>
      </section>
    </div>
  );
}
