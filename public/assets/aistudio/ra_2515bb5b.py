#!/usr/bin/env python3
"""ra: the research agent's lab notebook and gatekeeper.

Every command appends to runs/<run>/ledger.jsonl. The ledger is what a supervisor
(or the referee agent) checks the report against.

  ra init <template-id> --data-dir DIR [--run-id ID]
  ra allowed                          list URL prefixes ra fetch accepts
  ra allow-prefix PREFIX --reason R   accept another prefix (logged as a deviation)
  ra fetch URL [URL ...] [--list FILE] [--jobs N] [--subdir S]
  ra lock-plan                        freeze PLAN.md (required before baseline/neg/sim/main)
  ra amend-plan --reason R            re-freeze an edited PLAN.md (logged; flagged post-hoc after main)
  ra run STAGE code/SCRIPT.py [args]  run a script under the stage gates and log it
  ra deviate "TEXT"                   record a deviation from the plan
  ra cite add URL --title T --supports S   record a source you actually opened
  ra status                           gates, run counts, deviations
  ra check-report                     validate REPORT.md and write RUNLOG.md

The run is chosen by --run, else $RA_RUN, else runs/CURRENT.
"""
import argparse
import concurrent.futures as cf
import datetime as dt
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(os.environ.get("RA_ROOT", Path(__file__).resolve().parent.parent))
LIB = ROOT / "library" / "project-studio-content.json"
RUNS = ROOT / "runs"

STAGES = ["explore", "quality", "baseline", "neg", "sim", "main", "robust", "figure", "replicate"]
NEEDS_LOCK = {"baseline", "neg", "sim", "main", "robust", "replicate"}
PLAN_HEADINGS = ["Question", "Hypotheses", "Primary outcome", "Data and exclusions", "Analysis",
                 "Negative control", "Positive control", "Decision rules", "Robustness"]
REPORT_HEADINGS = ["Summary", "Question", "What is new", "Data", "Plan", "Controls", "Results",
                   "Robustness", "Deviations", "Limitations", "Reproduce", "References"]


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def die(msg, code=2):
    print(f"ra: {msg}", file=sys.stderr)
    sys.exit(code)


# ---------- run state ----------

def run_dir(args):
    rid = getattr(args, "run", None) or os.environ.get("RA_RUN")
    if not rid and (RUNS / "CURRENT").exists():
        rid = (RUNS / "CURRENT").read_text().strip()
    if not rid:
        die("no run selected (use --run, $RA_RUN, or ra init)")
    d = RUNS / rid
    if not (d / "run.json").exists():
        die(f"run '{rid}' not found under {RUNS}")
    return d


def load(d):
    return json.loads((d / "run.json").read_text())


def save(d, meta):
    (d / "run.json").write_text(json.dumps(meta, indent=2))


def log(d, event, **fields):
    rec = {"ts": now(), "event": event, **fields}
    with open(d / "ledger.jsonl", "a") as f:
        f.write(json.dumps(rec) + "\n")
    return rec


def ledger(d):
    p = d / "ledger.jsonl"
    if not p.exists():
        return []
    return [json.loads(l) for l in p.read_text().splitlines() if l.strip()]


def stage_runs(d, stage, ok_only=True):
    return [r for r in ledger(d) if r["event"] == "run" and r["stage"] == stage
            and (r["status"] == "ok" or not ok_only)]


# ---------- commands ----------

def cmd_init(args):
    lib = json.loads(LIB.read_text())
    tpl = next((t for t in lib["templates"] if t["id"] == args.template), None)
    if not tpl:
        die(f"template '{args.template}' not in library; options: {[t['id'] for t in lib['templates']]}")
    rid = args.run_id or f"{args.template}-{dt.date.today().isoformat()}"
    d = RUNS / rid
    if d.exists():
        die(f"run '{rid}' already exists")
    for sub in ["code", "results", "figures", "derived", "notes", "logs"]:
        (d / sub).mkdir(parents=True)
    data_dir = Path(args.data_dir).resolve()
    data_dir.mkdir(parents=True, exist_ok=True)
    prefixes = []
    for ds in tpl["data"]:
        if ds.get("url") and ds.get("verified"):
            u = ds["url"]
            prefixes.append(u)
            m = re.match(r"https://physionet\.org/content/(.+)", u)
            if m:  # PhysioNet serves files under /files/ for a /content/ landing page
                prefixes.append("https://physionet.org/files/" + m.group(1))
    meta = {"run_id": rid, "template": tpl["id"], "created": now(), "data_dir": str(data_dir),
            "prefixes": prefixes, "extra_prefixes": [], "plan_sha": None, "plan_versions": []}
    save(d, meta)
    (d / "brief.json").write_text(json.dumps(tpl, indent=2, ensure_ascii=False))
    (d / "milestones.json").write_text(json.dumps(lib["milestones"], indent=2, ensure_ascii=False))
    (d / "DEVIATIONS.md").write_text("# Deviations from the plan\n\n")
    log(d, "init", template=tpl["id"], library_sha=sha256(LIB), data_dir=str(data_dir), prefixes=prefixes)
    (RUNS / "CURRENT").write_text(rid)
    print(f"Run {rid} created at {d}\nBrief: {d/'brief.json'}\nData dir: {data_dir}")


def all_prefixes(meta):
    return meta["prefixes"] + [p["prefix"] for p in meta["extra_prefixes"]]


def matches(url, prefix):
    p = prefix.rstrip("/")
    return url == p or url == prefix or url.startswith(p + "/") or url.startswith(p + "?")


def cmd_allowed(args):
    meta = load(run_dir(args))
    for p in meta["prefixes"]:
        print(p)
    for p in meta["extra_prefixes"]:
        print(f"{p['prefix']}   (added: {p['reason']})")


def next_dev_id(d):
    n = sum(1 for r in ledger(d) if r["event"] == "deviation")
    return f"D{n + 1}"


def record_deviation(d, text, kind="deviation"):
    did = next_dev_id(d)
    log(d, "deviation", id=did, kind=kind, text=text)
    with open(d / "DEVIATIONS.md", "a") as f:
        f.write(f"- **{did}** ({now()}, {kind}): {text}\n")
    return did


def cmd_allow_prefix(args):
    d = run_dir(args)
    meta = load(d)
    if not args.prefix.startswith("https://"):
        die("only https prefixes are allowed")
    meta["extra_prefixes"].append({"prefix": args.prefix, "reason": args.reason, "ts": now()})
    save(d, meta)
    did = record_deviation(d, f"Added data prefix {args.prefix}: {args.reason}", kind="data-source")
    print(f"Allowed {args.prefix} (logged as {did})")


def _download(url, dest):
    if dest.exists() and dest.stat().st_size > 0:
        return "cached"
    tmp = dest.with_suffix(dest.suffix + ".part")
    r = subprocess.run(["curl", "-sSfL", "--retry", "4", "--retry-delay", "3", "-o", str(tmp), url],
                       capture_output=True, text=True)
    if r.returncode != 0:
        tmp.unlink(missing_ok=True)
        raise RuntimeError(r.stderr.strip() or f"curl exit {r.returncode}")
    tmp.rename(dest)
    return "downloaded"


def cmd_fetch(args):
    d = run_dir(args)
    meta = load(d)
    urls = list(args.urls)
    if args.list:
        urls += [l.strip() for l in Path(args.list).read_text().splitlines() if l.strip() and not l.startswith("#")]
    if not urls:
        die("no URLs given")
    prefixes = all_prefixes(meta)
    for u in urls:
        if not any(matches(u, p) for p in prefixes):
            die(f"refused: {u} is not under an allowed dataset prefix (see `ra allowed`)")
    out = Path(meta["data_dir"]) / (args.subdir or "")
    out.mkdir(parents=True, exist_ok=True)

    def work(u):
        name = u.rstrip("/").split("/")[-1].split("?")[0] or "index.html"
        dest = out / name
        t0 = time.time()
        try:
            how = _download(u, dest)
            rec = log(d, "fetch", url=u, path=str(dest), bytes=dest.stat().st_size, sha256=sha256(dest),
                      how=how, seconds=round(time.time() - t0, 1))
            return rec, None
        except Exception as e:  # noqa: BLE001 - report every failure, keep going
            log(d, "fetch_failed", url=u, error=str(e))
            return None, (u, str(e))

    fails = []
    with cf.ThreadPoolExecutor(max_workers=max(1, args.jobs)) as ex:
        for rec, err in ex.map(work, urls):
            if err:
                fails.append(err)
                print(f"FAILED {err[0]}: {err[1]}")
            else:
                print(f"{rec['how']:10s} {rec['bytes']:>12,d}  {rec['path']}")
    if fails:
        die(f"{len(fails)} of {len(urls)} downloads failed", code=1)


def check_plan_headings(text):
    missing = [h for h in PLAN_HEADINGS if not re.search(rf"^#+\s*{re.escape(h)}\b", text, re.M | re.I)]
    return missing


def cmd_lock_plan(args):
    d = run_dir(args)
    meta = load(d)
    if meta["plan_sha"]:
        die("plan already locked; edit PLAN.md and use `ra amend-plan --reason ...`")
    p = d / "PLAN.md"
    if not p.exists():
        die("write PLAN.md first")
    missing = check_plan_headings(p.read_text())
    if missing:
        die(f"PLAN.md is missing headings: {missing}")
    early = [r for r in ledger(d) if r["event"] == "run" and r["stage"] in NEEDS_LOCK]
    if early:
        die("analysis stages already ran before lock; this should be impossible")
    h = sha256(p)
    shutil.copy(p, d / "PLAN.locked.md")
    meta["plan_sha"] = h
    meta["plan_versions"].append({"sha": h, "ts": now(), "reason": "initial lock"})
    save(d, meta)
    log(d, "lock_plan", sha256=h)
    print(f"Plan locked: {h}")


def cmd_amend_plan(args):
    d = run_dir(args)
    meta = load(d)
    if not meta["plan_sha"]:
        die("plan not locked yet; just edit PLAN.md")
    p = d / "PLAN.md"
    missing = check_plan_headings(p.read_text())
    if missing:
        die(f"PLAN.md is missing headings: {missing}")
    h = sha256(p)
    if h == meta["plan_sha"]:
        die("PLAN.md is unchanged")
    post_hoc = bool(stage_runs(d, "main", ok_only=False))
    v = len(meta["plan_versions"]) + 1
    shutil.copy(d / "PLAN.locked.md", d / f"PLAN.locked.v{v-1}.md")
    shutil.copy(p, d / "PLAN.locked.md")
    meta["plan_sha"] = h
    meta["plan_versions"].append({"sha": h, "ts": now(), "reason": args.reason, "post_hoc": post_hoc})
    save(d, meta)
    did = record_deviation(d, f"Plan amended to v{v} ({h[:12]}){' AFTER main analysis ran: treat changes as exploratory' if post_hoc else ''}: {args.reason}",
                           kind="plan-amendment")
    log(d, "amend_plan", sha256=h, version=v, post_hoc=post_hoc, reason=args.reason, deviation=did)
    print(f"Plan v{v} locked: {h} ({did}{', post-hoc' if post_hoc else ''})")


def snapshot(d):
    snap = {}
    for sub in ["results", "figures", "derived"]:
        for f in (d / sub).rglob("*"):
            if f.is_file():
                st = f.stat()
                snap[str(f.relative_to(d))] = (st.st_mtime_ns, st.st_size)
    return snap


def cmd_run(args):
    d = run_dir(args)
    meta = load(d)
    stage = args.stage
    if stage not in STAGES:
        die(f"unknown stage '{stage}'; stages: {STAGES}")
    if stage in NEEDS_LOCK and not meta["plan_sha"]:
        die(f"stage '{stage}' needs a locked plan (ra lock-plan)")
    if meta["plan_sha"] and (d / "PLAN.md").exists() and sha256(d / "PLAN.md") != meta["plan_sha"]:
        die("PLAN.md differs from the locked plan; revert it or use `ra amend-plan --reason ...`")
    if stage == "main":
        missing = [s for s in ("neg", "sim") if not stage_runs(d, s)]
        if missing:
            die(f"main analysis is gated: run these control stages successfully first: {missing}")
    if stage in ("robust", "replicate") and not stage_runs(d, "main"):
        die(f"stage '{stage}' needs a successful main run first")
    script = (d / args.script).resolve() if not Path(args.script).is_absolute() else Path(args.script).resolve()
    if not script.exists():
        die(f"script not found: {script}")
    if (d / "code") not in script.parents:
        die("scripts must live in the run's code/ folder so they are versioned with the run")

    n = len(stage_runs(d, stage, ok_only=False)) + 1
    logf = d / "logs" / f"{stage}-{n:02d}-{script.stem}.log"
    env = dict(os.environ, RA_RUN_DIR=str(d), RA_DATA_DIR=meta["data_dir"], RA_STAGE=stage,
               RA_PLAN_SHA=meta["plan_sha"] or "", PYTHONHASHSEED="0", MPLBACKEND="Agg")
    boot = ("import sys,runpy;sys.path.insert(0,sys.argv[1]);s=sys.argv[2];"
            "sys.argv=sys.argv[2:];runpy.run_path(s,run_name='__main__')")
    cmd = [sys.executable, "-I", "-c", boot, str(d / "code"), str(script), *args.args]
    before = snapshot(d)
    t0 = time.time()
    with open(logf, "w") as lf:
        lf.write(f"# ra run {stage} {script.name} {' '.join(args.args)}\n# {now()} plan={meta['plan_sha']}\n")
        lf.flush()
        proc = subprocess.Popen(cmd, cwd=d, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        for line in proc.stdout:
            sys.stdout.write(line)
            lf.write(line)
        rc = proc.wait()
    after = snapshot(d)
    changed = sorted(k for k, v in after.items() if before.get(k) != v)
    outputs = {k: sha256(d / k) for k in changed if (d / k).stat().st_size < 200_000_000}
    status = "ok" if rc == 0 else "fail"
    log(d, "run", stage=stage, n=n, script=str(script.relative_to(d)), args=args.args, status=status,
        exit_code=rc, seconds=round(time.time() - t0, 1), code_sha256=sha256(script),
        plan_sha256=meta["plan_sha"], outputs=outputs, log=str(logf.relative_to(d)))
    print(f"\nra: {stage} run {n} {status} in {time.time()-t0:.0f}s; {len(outputs)} output files; log {logf.relative_to(d)}")
    sys.exit(rc)


def cmd_deviate(args):
    d = run_dir(args)
    print(record_deviation(d, args.text))


def cmd_cite(args):
    d = run_dir(args)
    if args.action != "add":
        die("usage: ra cite add URL --title T --supports S")
    log(d, "cite", url=args.url, title=args.title, supports=args.supports)
    print(f"Logged source {args.url}")


def summarise(d):
    meta = load(d)
    L = ledger(d)
    lines = [f"# Run log: {meta['run_id']}", "",
             f"- Template: `{meta['template']}`; created {meta['created']}",
             f"- Locked plan SHA-256: `{meta['plan_sha']}`"]
    for i, v in enumerate(meta["plan_versions"], 1):
        lines.append(f"  - v{i} `{v['sha'][:12]}` {v['ts']} {v['reason']}{' (post-hoc)' if v.get('post_hoc') else ''}")
    lock_ts = next((r["ts"] for r in L if r["event"] == "lock_plan"), None)
    lines.append(f"- Plan locked at: {lock_ts}")
    fetches = [r for r in L if r["event"] == "fetch"]
    lines.append(f"- Files fetched: {len(fetches)} ({sum(r['bytes'] for r in fetches)/1e9:.2f} GB); "
                 f"failed fetches: {sum(1 for r in L if r['event']=='fetch_failed')}")
    lines += ["", "| Stage | OK runs | Failed runs | Scripts |", "|---|---|---|---|"]
    for s in STAGES:
        rs = [r for r in L if r["event"] == "run" and r["stage"] == s]
        if rs:
            ok = sum(r["status"] == "ok" for r in rs)
            scripts = sorted({Path(r["script"]).name for r in rs})
            lines.append(f"| {s} | {ok} | {len(rs)-ok} | {', '.join(scripts)} |")
    devs = [r for r in L if r["event"] == "deviation"]
    lines += ["", f"## Deviations ({len(devs)})"] + [f"- {r['id']} ({r['kind']}): {r['text']}" for r in devs]
    cites = [r for r in L if r["event"] == "cite"]
    lines += ["", f"## Sources logged ({len(cites)})"] + [f"- {r['title']}: {r['url']}" for r in cites]
    return "\n".join(lines) + "\n", meta, L


def cmd_status(args):
    d = run_dir(args)
    text, meta, L = summarise(d)
    print(text)
    gates = {"plan locked": bool(meta["plan_sha"]), "neg control ok": bool(stage_runs(d, "neg")),
             "positive control ok": bool(stage_runs(d, "sim")), "main ok": bool(stage_runs(d, "main"))}
    print("Gates:", ", ".join(f"{k}: {'yes' if v else 'no'}" for k, v in gates.items()))


def cmd_check_report(args):
    d = run_dir(args)
    text, meta, L = summarise(d)
    (d / "RUNLOG.md").write_text(text)
    rp = d / "REPORT.md"
    if not rp.exists():
        die("REPORT.md not found")
    rep = rp.read_text()
    problems = []
    for h in REPORT_HEADINGS:
        if not re.search(rf"^#+\s*{re.escape(h)}\b", rep, re.M | re.I):
            problems.append(f"missing section '{h}'")
    if not meta["plan_sha"] or meta["plan_sha"][:12] not in rep:
        problems.append("report must quote the locked plan hash (first 12 characters at least)")
    for r in L:
        if r["event"] == "deviation" and not re.search(rf"\b{r['id']}\b", rep):
            problems.append(f"deviation {r['id']} is not discussed in the report")
    if not stage_runs(d, "main"):
        problems.append("no successful main run")
    allowed_urls = {r["url"].rstrip("/") for r in L if r["event"] == "cite"}
    data_prefixes = all_prefixes(meta)
    for u in set(re.findall(r"https?://[^\s)\]>`'\"]+", rep)):
        u2 = u.rstrip(".,;:").rstrip("/")
        if u2 in allowed_urls or any(matches(u2, p) for p in data_prefixes) or u2 in {p.rstrip('/') for p in data_prefixes}:
            continue
        problems.append(f"URL not logged with `ra cite` or as a dataset: {u2}")
    for f in sorted(set(re.findall(r"(?:results|figures)/[\w\-./]+\.\w+", rep))):
        if not (d / f).exists():
            problems.append(f"report cites {f}, which does not exist")
    if problems:
        print("REPORT.md check FAILED:")
        for p in problems:
            print(" -", p)
        sys.exit(1)
    log(d, "check_report", status="ok", report_sha256=sha256(rp))
    print("REPORT.md check passed. RUNLOG.md written.")


def main():
    ap = argparse.ArgumentParser(prog="ra", description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--run")
    sp = ap.add_subparsers(dest="cmd", required=True)
    p = sp.add_parser("init"); p.add_argument("template"); p.add_argument("--data-dir", required=True); p.add_argument("--run-id")
    sp.add_parser("allowed")
    p = sp.add_parser("allow-prefix"); p.add_argument("prefix"); p.add_argument("--reason", required=True)
    p = sp.add_parser("fetch"); p.add_argument("urls", nargs="*"); p.add_argument("--list"); p.add_argument("--jobs", type=int, default=4); p.add_argument("--subdir")
    sp.add_parser("lock-plan")
    p = sp.add_parser("amend-plan"); p.add_argument("--reason", required=True)
    p = sp.add_parser("run"); p.add_argument("stage"); p.add_argument("script"); p.add_argument("args", nargs=argparse.REMAINDER)
    p = sp.add_parser("deviate"); p.add_argument("text")
    p = sp.add_parser("cite"); p.add_argument("action"); p.add_argument("url"); p.add_argument("--title", required=True); p.add_argument("--supports", required=True)
    sp.add_parser("status")
    sp.add_parser("check-report")
    args = ap.parse_args()
    {"init": cmd_init, "allowed": cmd_allowed, "allow-prefix": cmd_allow_prefix, "fetch": cmd_fetch,
     "lock-plan": cmd_lock_plan, "amend-plan": cmd_amend_plan, "run": cmd_run, "deviate": cmd_deviate,
     "cite": cmd_cite, "status": cmd_status, "check-report": cmd_check_report}[args.cmd](args)


if __name__ == "__main__":
    main()
