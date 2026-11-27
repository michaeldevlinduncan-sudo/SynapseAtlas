# SynapseAtlas research agent

This agent takes a brief from the SynapseAtlas Project Studio library and carries it out as original research: a novelty check, a pre-registered plan, negative and positive controls, the main analysis, robustness checks and a report. A second agent then referees the run independently.

## What's in the package

| Path | What it is |
|---|---|
| `AGENT.md` | The researcher's operating manual: method, rules and report format |
| `REFEREE.md` | The referee's operating manual |
| `agents/synapse-researcher.md`, `agents/synapse-referee.md` | The same manuals as Claude Code subagent definitions |
| `harness/ra.py` | The gatekeeper and lab notebook. It is plain Python with no dependencies |
| `library/project-studio-content.json` | The repository: 12 curated briefs with verified datasets |
| `runs/<run-id>/` | One folder per project, described below |

## What the harness enforces

- **Approved data only.** Downloads are accepted only from a brief's verified dataset URLs. Any other source has to be approved explicitly, and the approval is logged as a deviation.
- **Plan before results.** `PLAN.md` must be locked (hashed and timestamped) before any baseline, control or main analysis runs. Editing it afterwards needs `amend-plan`, which is logged. An amendment made after the main analysis is flagged as post hoc.
- **Controls before the main result.** The main analysis won't run until both a negative control and a positive control (a simulation) have succeeded.
- **Everything logged.** Each script run is recorded with its code hash, plan hash, exit status and output-file hashes, including runs that failed or were repeated. Each download is recorded with its SHA-256.
- **Citations traceable.** Every URL in the report has to be a logged source or an approved dataset.
- **Report completeness.** The report must quote the plan hash and discuss every deviation. `check-report` fails otherwise, and writes `RUNLOG.md` from the ledger.

## A run folder

```
runs/<run-id>/
  brief.json, milestones.json   the brief as assigned
  notes/novelty.md              closest prior work and the gap
  notes/quality.md              data quality report
  PLAN.md, PLAN.locked.md       pre-registered plan (hash in run.json and the ledger)
  code/                         every analysis script
  derived/                      small per-recording features (raw data is not kept)
  results/*.json                every reported number
  figures/
  DEVIATIONS.md
  REPORT.md                     the researcher's report
  RUNLOG.md                     generated from the ledger
  REFEREE.md                    the referee's verdict
  ledger.jsonl                  append-only record of everything
```

## Running it

**In Claude Code** (as used here): copy `agents/*.md` into a project's `.claude/agents/`. Then ask Claude to run the `synapse-researcher` agent on a template id, and afterwards to run the `synapse-referee` agent on the run id.

**By hand**, to inspect or reproduce a run:

```bash
python3 harness/ra.py --run <run-id> status
python3 harness/ra.py --run <run-id> run replicate code/<main script>.py
```

## Later options

- **Hosted version.** Claude Managed Agents can host the same manual and harness: Anthropic runs the agent loop and a sandbox for each session. That needs an Anthropic API key, it is in beta, and it bills session runtime as well as tokens.
- **Inside SynapseAtlas.** The `ra` ledger maps directly onto the Project Studio data model. Its stages are the milestones, the plan lock is the "analysis plan written first" rigour item, and `results/*.json` are the evidence links. A run can therefore appear as a project on a cohort board with the agent as the student.
