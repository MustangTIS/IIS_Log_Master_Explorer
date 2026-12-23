import argparse
import datetime
import glob
import json
import os
import subprocess
import sys


def update_manifest(out_dir: str) -> int:
    s_files = sorted(glob.glob(os.path.join(out_dir, "*_summary.json")))
    items = []
    for p in s_files:
        with open(p, "r", encoding="utf-8") as f:
            d = json.load(f)
        counts = d.get("counts", {})
        items.append({
            "file": os.path.basename(p),
            "source_file": d.get("source_file", ""),
            "generated_at": d.get("generated_at", ""),
            "total_rows": counts.get("total_rows", 0),
            "included_rows": counts.get("included_rows", 0),
            "excluded_rows": counts.get("excluded_rows", 0),
            "anomalies_count": len(d.get("anomalies", [])),
        })

    manifest_path = os.path.join(out_dir, "manifest.json")
    payload = {
        "generated_at": datetime.datetime.now().astimezone().isoformat(),
        "items": items,
    }
    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)
    return len(items)


def main() -> int:
    parser = argparse.ArgumentParser(description="Incremental IIS log to JSON converter")
    parser.add_argument("--py-script", required=True)
    parser.add_argument("--rules-csv", required=True)
    parser.add_argument("--site-files", default="")
    parser.add_argument("--log-dir", required=True)
    parser.add_argument("--out-dir", required=True)
    parser.add_argument("--state-file", required=True)
    parser.add_argument("--incremental", default="1")
    args = parser.parse_args()

    inc = args.incremental.strip() == "1"
    os.makedirs(args.out_dir, exist_ok=True)
    os.makedirs(os.path.dirname(os.path.abspath(args.state_file)), exist_ok=True)

    state = {}
    if os.path.exists(args.state_file):
        with open(args.state_file, "r", encoding="utf-8") as f:
            state = json.load(f)

    files = sorted(glob.glob(os.path.join(args.log_dir, "u_ex*.log")))
    active_names = {os.path.basename(p) for p in files}
    for stale_key in [k for k in state.keys() if k not in active_names]:
        state.pop(stale_key, None)

    changed = 0
    for src_path in files:
        name = os.path.basename(src_path)
        st = os.stat(src_path)
        base_no_ext = os.path.splitext(name)[0]
        out_path = os.path.join(args.out_dir, f"{base_no_ext}_summary.json")
        prev = state.get(name)

        need_convert = (
            (not inc)
            or (prev is None)
            or (prev.get("size") != st.st_size)
            or (prev.get("mtime_ns") != st.st_mtime_ns)
            or (not os.path.exists(out_path))
        )

        if not need_convert:
            print(f"Skip (unchanged): {name}")
            continue

        print(f"Converting: {name}")
        if str(args.py_script).lower().endswith(".exe"):
            cmd = [args.py_script, src_path, "-r", args.rules_csv, "-o", out_path]
        else:
            cmd = [sys.executable, args.py_script, src_path, "-r", args.rules_csv, "-o", out_path]
        if args.site_files:
            cmd.extend(["--site-files", args.site_files])
        subprocess.run(cmd, check=True)
        state[name] = {
            "size": st.st_size,
            "mtime_ns": st.st_mtime_ns,
            "out_file": os.path.basename(out_path),
        }
        changed += 1

    with open(args.state_file, "w", encoding="utf-8") as f:
        json.dump(state, f, ensure_ascii=False, indent=2)

    manifest_path = os.path.join(out_dir := args.out_dir, "manifest.json")
    if changed > 0 or not os.path.exists(manifest_path):
        count = update_manifest(out_dir)
        print(f"Manifest updated: {count}")
    else:
        print("Manifest skipped (no changed logs)")

    return 0


if __name__ == "__main__":
    raise SystemExit(main())