import argparse
import csv
import datetime
import json
import os
import re
from collections import Counter, defaultdict
from urllib.parse import unquote
from zoneinfo import ZoneInfo

JST = ZoneInfo("Asia/Tokyo")
DEFAULT_SITE_FILES = r"C:\IIS-Log-Explorer-Tests\json\site_files.json"


def utc_to_jst(date_str: str, time_str: str) -> tuple[str, str]:
    d_raw = (date_str or "").strip()
    t_raw = (time_str or "").strip()
    if not d_raw or not t_raw:
        return d_raw, t_raw

    t_main = t_raw.split(".")[0]
    for fmt in ("%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M"):
        try:
            dt_utc = datetime.datetime.strptime(f"{d_raw} {t_main}", fmt).replace(
                tzinfo=datetime.timezone.utc
            )
            dt_jst = dt_utc.astimezone(JST)
            return dt_jst.strftime("%Y-%m-%d"), dt_jst.strftime("%H:%M:%S")
        except ValueError:
            continue

    return d_raw, t_raw


def _read_csv_rows(rules_csv: str) -> list[dict]:
    for enc in ("utf-8-sig", "cp932"):
        try:
            with open(rules_csv, "r", encoding=enc, newline="") as f:
                return list(csv.DictReader(f))
        except UnicodeDecodeError:
            continue
    with open(rules_csv, "r", encoding="utf-8", errors="replace", newline="") as f:
        return list(csv.DictReader(f))


def load_rules(rules_csv: str) -> list[dict]:
    rules = []
    if not rules_csv or not os.path.exists(rules_csv):
        return rules

    for row in _read_csv_rows(rules_csv):
        enabled_raw = str(row.get("enabled") or "1").strip().lower()
        if enabled_raw in ("0", "false", "off", "no", "disable", "disabled"):
            continue

        list_type = (
            row.get("list_type")
            or row.get("action")
            or row.get("mode")
            or "exclude"
        ).strip().lower()

        field = (
            row.get("field")
            or row.get("target")
            or "cs-uri-stem"
        ).strip()

        pattern = (
            row.get("pattern")
            or row.get("value")
            or ""
        ).strip()

        match_type = (
            row.get("match_type")
            or row.get("match")
            or "contains"
        ).strip().lower()

        if not pattern:
            continue

        compiled_regex = None
        if match_type == "regex":
            try:
                compiled_regex = re.compile(pattern, re.IGNORECASE)
            except re.error as e:
                print(f"[WARN] Invalid regex skipped ({pattern}): {e}")
                continue

        rules.append({
            "list_type": list_type,
            "field": field,
            "pattern": pattern,
            "match_type": match_type,
            "regex": compiled_regex,
        })
    return rules


def is_matched(value: str, rule: dict) -> bool:
    if value is None:
        value = ""
    mtype = rule["match_type"]
    pat = rule["pattern"]
    if mtype == "exact":
        return value.lower() == pat.lower()
    if mtype == "prefix":
        return value.lower().startswith(pat.lower())
    if mtype == "suffix":
        return value.lower().endswith(pat.lower())
    if mtype == "regex" and rule["regex"] is not None:
        return bool(rule["regex"].search(value))
    return pat.lower() in value.lower()


def should_exclude(record: dict, rules: list[dict]) -> bool:
    excluded = False
    for rule in rules:
        val = record.get(rule["field"], "")
        if is_matched(val, rule):
            if rule["list_type"] in ("include", "whitelist", "allow"):
                excluded = False
            else:
                excluded = True
    return excluded


def resolve_site_files_path(site_files_arg: str, out_path: str) -> str:
    if site_files_arg and os.path.exists(site_files_arg):
        return site_files_arg
    out_dir = os.path.dirname(os.path.abspath(out_path))
    candidate_in_out = os.path.join(out_dir, "site_files.json")
    if os.path.exists(candidate_in_out):
        return candidate_in_out
    if os.path.exists(DEFAULT_SITE_FILES):
        return DEFAULT_SITE_FILES
    return ""


def load_existing_paths(site_files_json: str) -> set[str]:
    paths: set[str] = set()
    if not site_files_json or not os.path.exists(site_files_json):
        return paths
    try:
        with open(site_files_json, "r", encoding="utf-8") as f:
            data = json.load(f)
        for item in data.get("files", []):
            p = str(item or "").split("?")[0].strip().lower()
            if not p:
                continue
            paths.add(p if p.startswith("/") else f"/{p}")
    except Exception as e:
        print(f"[WARN] Failed to load site_files.json ({site_files_json}): {e}")
    return paths


def is_known_existing_uri(uri_raw: str, existing_paths: set[str]) -> bool:
    if not existing_paths or not uri_raw:
        return False
    p = unquote(str(uri_raw).split("?")[0]).strip().lower()
    if not p:
        return False
    if not p.startswith("/"):
        p = f"/{p}"
    if p in existing_paths:
        return True
    if p.endswith("/") and f"{p}index.html" in existing_paths:
        return True
    return False


def _sanitize_text(val: str, max_len: int = 160) -> str:
    cleaned = re.sub(r"[\r\n\t]+", " ", val or "").strip()
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    if len(cleaned) > max_len:
        return cleaned[:max_len] + "..."
    return cleaned


def _parse_log_line_with_fallback(
    raw_line: str, fields: list[str], existing_paths: set[str]
) -> tuple[dict, str]:
    """
    行単位でパースし、例外ペイロードや列ズレ・途切れを正規化する。
    戻り値: (record, exc_kind)  ※ exc_kind は "" | "payload" | "malformed"
    """
    line = raw_line.rstrip("\r\n")
    parts = line.split()

    if fields and len(parts) == len(fields):
        record = dict(zip(fields, parts))
        uri_raw = record.get("cs-uri-stem", "")
        status_raw = str(record.get("sc-status", "") or "").strip()
        uri_low = uri_raw.lower()

        is_known_path = is_known_existing_uri(uri_raw, existing_paths)
        has_suspicious_pattern = (
            "#if+" in uri_low
            or "shared+sub+" in uri_low
            or "/(x(" in uri_low
            or re.search(r"[\x00-\x08\x0b\x0c\x0e-\x1f]", uri_raw) is not None
        )

        # 実在パスや正常ステータス(200/304)は明確な攻撃/制御文字以外は例外ペイロードにしない
        if not is_known_path and has_suspicious_pattern and status_raw not in ("200", "304"):
            record["cs-uri-stem"] = _sanitize_text(uri_raw)
            record["exc_kind"] = "payload"
            return record, "payload"

        record["exc_kind"] = ""
        return record, ""

    date_str = parts[0] if len(parts) > 0 else ""
    time_str = parts[1] if len(parts) > 1 else ""
    c_ip = parts[2] if len(parts) > 2 else ""
    method = parts[3] if len(parts) > 3 else "UNKNOWN"

    status = "MALFORMED"
    for tok in reversed(parts[4:]):
        if re.fullmatch(r"[1-5]\d{2}", tok):
            status = tok
            break

    middle_tokens = parts[4:] if len(parts) > 4 else []
    uri_summary = _sanitize_text(" ".join(middle_tokens)) if middle_tokens else "(truncated)"

    record = {
        "date": date_str,
        "time": time_str,
        "c-ip": c_ip,
        "cs-method": method,
        "cs-uri-stem": uri_summary,
        "sc-status": status,
        "cs(Referer)": "-",
        "cs(User-Agent)": "-",
        "exc_kind": "malformed",
    }
    return record, "malformed"


def classify_ua(ua_raw: str) -> tuple[str, str]:
    """Return (os_label, browser_label) from IIS cs(User-Agent)."""
    if not ua_raw or ua_raw == "-":
        return ("Unknown", "Unknown / Empty")

    ua = unquote(ua_raw.replace("+", " ")).strip()
    low = ua.lower()

    bot_patterns = [
        ("HetrixTools", ["hetrixtools"]),
        ("UptimeRobot", ["uptimerobot"]),
        ("Googlebot", ["googlebot"]),
        ("bingbot", ["bingbot", "msnbot"]),
        ("SemrushBot", ["semrushbot"]),
        ("Amazonbot", ["amazonbot"]),
        ("ClaudeBot", ["claudebot"]),
        ("Baiduspider", ["baiduspider"]),
        ("Applebot", ["applebot"]),
        ("Matrix / Synapse", ["synapse"]),
    ]
    for label, keys in bot_patterns:
        if any(k in low for k in keys):
            return ("Bot / Monitor", label)

    if any(k in low for k in ["bot", "crawler", "spider", "slurp", "headless", "curl/", "wget/", "python-requests", "go-http-client"]):
        return ("Bot / Monitor", "Other Bot / Script")

    if "android" in low:
        os_label = "Android"
    elif any(k in low for k in ["iphone", "ipad", "ipod", "cfnetwork"]):
        os_label = "iOS / iPadOS"
    elif "windows" in low:
        os_label = "Windows"
    elif any(k in low for k in ["macintosh", "mac os x", "darwin"]):
        os_label = "macOS"
    elif any(k in low for k in ["linux", "ubuntu", "x11", "cros"]):
        os_label = "Linux / Other OS"
    else:
        os_label = "Other / Unknown"

    if "edg/" in low or "edgios/" in low or "edga/" in low:
        browser_label = "Edge"
    elif "opr/" in low or "opera" in low:
        browser_label = "Opera"
    elif "vivaldi" in low:
        browser_label = "Vivaldi"
    elif "firefox" in low or "fxios" in low:
        browser_label = "Firefox"
    elif "crios" in low or ("chrome" in low and "chromium" not in low):
        browser_label = "Chrome"
    elif "chromium" in low:
        browser_label = "Chromium"
    elif "safari" in low and "chrome" not in low and "chromium" not in low:
        browser_label = "Safari"
    elif "trident" in low or "msie" in low:
        browser_label = "Internet Explorer"
    else:
        browser_label = "Other / Unknown"

    return (os_label, browser_label)


def parse_w3c_log(log_path: str, rules: list[dict], existing_paths: set[str]) -> dict:
    fields = []
    total_rows = 0
    included_rows = 0
    excluded_rows = 0
    status_counter = Counter()
    uri_counter = Counter()
    ip_counter = Counter()
    os_counter = Counter()
    browser_counter = Counter()
    anomalies = []
    visits = []

    ip_stats = defaultdict(lambda: {
        "total": 0,
        "ok": 0,
        "err": 0,
        "os": Counter(),
        "browser": Counter(),
        "ua": Counter(),
        "uris": Counter(),
        "first_seen": "",
        "last_seen": "",
    })

    with open(log_path, "r", encoding="utf-8", errors="replace") as f:
        for line_no, raw_line in enumerate(f, start=1):
            line = raw_line.rstrip("\r\n")
            if not line:
                continue
            if line.startswith("#Fields:"):
                fields = line[len("#Fields:"):].strip().split()
                continue
            if line.startswith("#"):
                continue

            total_rows += 1
            record, exc_kind = _parse_log_line_with_fallback(raw_line, fields, existing_paths)
            is_malformed = bool(exc_kind)

            ua_raw = record.get("cs(User-Agent)", "")
            ua = unquote(ua_raw.replace("+", " ")).strip() if ua_raw and ua_raw != "-" else ""
            referer_raw = record.get("cs(Referer)", "") or ""
            referer = unquote(referer_raw) if referer_raw and referer_raw != "-" else ""
            if ua:
                record["cs(User-Agent)"] = ua
            if referer:
                record["cs(Referer)"] = referer

            if should_exclude(record, rules):
                excluded_rows += 1
                continue

            included_rows += 1
            dt_jst, tm_jst = utc_to_jst(record.get("date", ""), record.get("time", ""))
            ts = f"{dt_jst} {tm_jst}".strip()
            method = record.get("cs-method", "")
            status = record.get("sc-status", "")
            uri = record.get("cs-uri-stem", "")
            client_ip = record.get("c-ip", "")

            if status:
                status_counter[status] += 1
            if uri:
                uri_counter[uri] += 1
            if client_ip:
                ip_counter[client_ip] += 1

            os_label, browser_label = classify_ua(ua_raw)
            os_counter[os_label] += 1
            browser_counter[browser_label] += 1

            is_err = is_malformed or status.startswith("4") or status.startswith("5")

            if client_ip:
                st_ip = ip_stats[client_ip]
                st_ip["total"] += 1
                if is_err:
                    st_ip["err"] += 1
                else:
                    st_ip["ok"] += 1
                st_ip["os"][os_label] += 1
                st_ip["browser"][browser_label] += 1
                if ua:
                    st_ip["ua"][ua] += 1
                if uri:
                    st_ip["uris"][uri] += 1
                if ts:
                    if not st_ip["first_seen"] or ts < st_ip["first_seen"]:
                        st_ip["first_seen"] = ts
                    if not st_ip["last_seen"] or ts > st_ip["last_seen"]:
                        st_ip["last_seen"] = ts

            visit_item = {
                "line": line_no,
                "date": dt_jst,
                "time": tm_jst,
                "c-ip": client_ip,
                "cs-method": method,
                "cs-uri-stem": uri,
                "sc-status": status,
                "os": os_label,
                "browser": browser_label,
                "cs-referer": referer,
                "ua": ua,
                "exc_kind": exc_kind,
            }
            visits.append(visit_item)

            if is_err and len(anomalies) < 200:
                anomalies.append({
                    "line": line_no,
                    "date": dt_jst,
                    "time": tm_jst,
                    "c-ip": client_ip,
                    "cs-method": method,
                    "cs-uri-stem": uri,
                    "sc-status": status,
                    "os": os_label,
                    "browser": browser_label,
                    "ua": ua,
                    "exc_kind": exc_kind,
                })

    visitor_ips = {}
    for ip, st_ip in sorted(ip_stats.items(), key=lambda x: x[1]["total"], reverse=True)[:100]:
        top_os_ip = st_ip["os"].most_common(1)[0][0] if st_ip["os"] else "Unknown"
        top_br_ip = st_ip["browser"].most_common(1)[0][0] if st_ip["browser"] else "Unknown"
        top_ua_ip = st_ip["ua"].most_common(1)[0][0] if st_ip["ua"] else ""
        visitor_ips[ip] = {
            "total": st_ip["total"],
            "ok": st_ip["ok"],
            "err": st_ip["err"],
            "os": top_os_ip,
            "browser": top_br_ip,
            "ua": top_ua_ip,
            "top_uris": dict(st_ip["uris"].most_common(15)),
            "first_seen": st_ip["first_seen"],
            "last_seen": st_ip["last_seen"],
        }

    return {
        "source_file": os.path.basename(log_path),
        "generated_at": datetime.datetime.now(JST).isoformat(),
        "counts": {
            "total_rows": total_rows,
            "included_rows": included_rows,
            "excluded_rows": excluded_rows,
        },
        "top_status": dict(status_counter.most_common(20)),
        "top_uris": dict(uri_counter.most_common(30)),
        "top_ips": dict(ip_counter.most_common(30)),
        "top_os": dict(os_counter.most_common(20)),
        "top_browsers": dict(browser_counter.most_common(30)),
        "visitor_ips": visitor_ips,
        "visits": visits,
        "anomalies": anomalies,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Convert a single IIS W3C log file to summary JSON")
    parser.add_argument("log_file", help="Path to input IIS log file")
    parser.add_argument("-r", "--rules", default="", help="Path to filter_rules.csv")
    parser.add_argument("-s", "--site-files", default="", help="Path to site_files.json")
    parser.add_argument("-o", "--out", required=True, help="Path to output summary JSON")
    args = parser.parse_args()

    if not os.path.exists(args.log_file):
        raise FileNotFoundError(f"Log file not found: {args.log_file}")

    rules = load_rules(args.rules)
    site_files_path = resolve_site_files_path(args.site_files, args.out)
    existing_paths = load_existing_paths(site_files_path)
    summary = parse_w3c_log(args.log_file, rules, existing_paths)

    out_dir = os.path.dirname(os.path.abspath(args.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(summary, f, ensure_ascii=False, indent=2)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())