import argparse
import datetime
import json
import os
from zoneinfo import ZoneInfo

JST = ZoneInfo("Asia/Tokyo")


def scan_files(root_dir: str) -> list[str]:
    root_abs = os.path.abspath(root_dir)
    paths: list[str] = []

    for current_root, dirnames, filenames in os.walk(root_abs):
        dirnames.sort()
        filenames.sort()
        for fname in filenames:
            full_path = os.path.join(current_root, fname)
            rel_path = os.path.relpath(full_path, root_abs)
            web_path = "/" + rel_path.replace("\\", "/").lstrip("/")
            paths.append(web_path)

    return paths


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Scan web root directory and output existing file list JSON"
    )
    parser.add_argument(
        "--root",
        default=r"C:\inetpub\wwwroot",
        help="Target web root directory (default: C:\\inetpub\\wwwroot)",
    )
    parser.add_argument(
        "--out",
        default=r"C:\IIS-Log-Explorer-Tests\json\site_files.json",
        help="Output JSON path",
    )
    args = parser.parse_args()

    if not os.path.isdir(args.root):
        raise FileNotFoundError(f"Root directory not found: {args.root}")

    files = scan_files(args.root)
    payload = {
        "root": os.path.abspath(args.root),
        "generated_at": datetime.datetime.now(JST).isoformat(),
        "count": len(files),
        "files": files,
    }

    out_abs = os.path.abspath(args.out)
    out_dir = os.path.dirname(out_abs)
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with open(out_abs, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False, indent=2)

    print(f"Saved {len(files)} files -> {out_abs}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())