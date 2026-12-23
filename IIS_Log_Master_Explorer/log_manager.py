import argparse
import datetime
import json
import shutil
import subprocess
import sys
import threading
import tkinter as tk
from pathlib import Path
from tkinter import filedialog, messagebox, scrolledtext, ttk

import pystray
from PIL import Image, ImageDraw


def get_app_base_dir() -> Path:
    if getattr(sys, "frozen", False):
        return Path(sys.executable).resolve().parent
    return Path(__file__).resolve().parent


BASE_DIR = get_app_base_dir()
CORE_DIR = BASE_DIR / "IIS-Log-Explorer"
HTML_DIR = BASE_DIR / "BASE_HTML"
CONFIG_PATH = BASE_DIR / "manager_config.json"
STATE_DIR = BASE_DIR / "state"
LOGS_DIR = BASE_DIR / "logs"

DEFAULT_CONFIG = {
    "log_dir": r"C:\inetpub\logs\LogFiles\W3SVC1",
    "site_root": r"C:\inetpub\wwwroot",
    "output_root": str(BASE_DIR / "_test_out"),
    "state_file": str(STATE_DIR / "log_state.json"),
    "incremental": True,
    "interval_minutes": 60,
    "auto_interval_enabled": False,
    "write_web_config": True,
    "force_no_cache": True,
    "ip_lock_enabled": True,
    "allowed_ips": ["127.0.0.1", "192.168.0.1"],
    "task_name": "IIS_Log_JSON_Update",
    "minimize_to_tray": True,
}

MAX_GUI_LOG_LINES = 600


def resolve_worker_path(stem: str) -> Path:
    if getattr(sys, "frozen", False):
        for candidate in (
            CORE_DIR / stem / f"{stem}.exe",
            CORE_DIR / f"{stem}.exe",
        ):
            if candidate.exists():
                return candidate
    return CORE_DIR / f"{stem}.py"


def resolve_worker_cmd(stem: str, extra_args: list[str]) -> list[str]:
    target = resolve_worker_path(stem)
    if target.suffix.lower() == ".exe":
        return [str(target), *extra_args]
    return [sys.executable, str(target), *extra_args]


def load_config() -> dict:
    cfg = dict(DEFAULT_CONFIG)
    if CONFIG_PATH.exists():
        try:
            loaded = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                cfg.update(loaded)
        except Exception:
            pass
    if not isinstance(cfg.get("allowed_ips"), list):
        cfg["allowed_ips"] = list(DEFAULT_CONFIG["allowed_ips"])
    return cfg


def save_config(cfg: dict) -> None:
    CONFIG_PATH.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")


def parse_ip_list(raw: str) -> list[str]:
    tokens = []
    for chunk in raw.replace(";", ",").replace("\n", ",").split(","):
        ip = chunk.strip()
        if ip and ip not in tokens:
            tokens.append(ip)
    return tokens


def find_icon_file() -> Path | None:
    for candidate in (
        BASE_DIR / "icon.ico",
        BASE_DIR / "icon.png",
        BASE_DIR / "app.ico",
        HTML_DIR / "favicon.ico",
    ):
        if candidate.exists():
            return candidate
    return None


def load_icon_image() -> Image.Image:
    icon_path = find_icon_file()
    if icon_path is not None:
        try:
            return Image.open(icon_path).convert("RGBA")
        except Exception:
            pass
    img = Image.new("RGBA", (64, 64), (30, 58, 95, 255))
    draw = ImageDraw.Draw(img)
    draw.rounded_rectangle((8, 8, 56, 56), radius=10, fill=(59, 130, 246, 255))
    draw.rectangle((18, 22, 46, 28), fill=(255, 255, 255, 255))
    draw.rectangle((18, 34, 38, 40), fill=(224, 242, 254, 255))
    return img


def export_viewer_files(output_root: Path) -> list[str]:
    output_root.mkdir(parents=True, exist_ok=True)
    exported = []
    for name in ("Console.html", "console.css", "console.js"):
        src = HTML_DIR / name
        if src.exists():
            shutil.copy2(src, output_root / name)
            exported.append(name)
    return exported


def build_web_config_xml(force_no_cache: bool, ip_lock_enabled: bool, allowed_ips: list[str]) -> str:
    sections = []

    if force_no_cache:
        sections.append(
            "        <httpProtocol>\n"
            "          <customHeaders>\n"
            '            <remove name="Cache-Control" />\n'
            '            <add name="Cache-Control" value="no-store, no-cache, must-revalidate, max-age=0" />\n'
            "          </customHeaders>\n"
            "        </httpProtocol>"
        )

    if ip_lock_enabled and allowed_ips:
        adds = "\n".join(
            f'            <add ipAddress="{ip}" allowed="true" />' for ip in allowed_ips
        )
        sections.append(
            "        <security>\n"
            '          <ipSecurity allowUnlisted="false" denyAction="Forbidden">\n'
            "            <clear />\n"
            f"{adds}\n"
            "          </ipSecurity>\n"
            "        </security>"
        )

    body = "\n".join(sections)
    return (
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        "<configuration>\n"
        "  <system.webServer>\n"
        f"{body}\n"
        "  </system.webServer>\n"
        "</configuration>\n"
    )


def write_web_config(cfg: dict) -> Path:
    out_root = Path(cfg["output_root"])
    out_root.mkdir(parents=True, exist_ok=True)
    cfg_path = out_root / "web.config"

    if cfg_path.exists():
        stamp = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
        shutil.copy2(cfg_path, out_root / f"web.config.{stamp}.bak")

    xml = build_web_config_xml(
        force_no_cache=bool(cfg.get("force_no_cache", True)),
        ip_lock_enabled=bool(cfg.get("ip_lock_enabled", False)),
        allowed_ips=cfg.get("allowed_ips", []),
    )
    cfg_path.write_text(xml, encoding="utf-8")
    return cfg_path


def get_daily_log_path() -> Path:
    LOGS_DIR.mkdir(parents=True, exist_ok=True)
    return LOGS_DIR / f"manager_{datetime.datetime.now().strftime('%Y%m%d')}.log"


def run_subprocess_logged(cmd: list[str], cwd: Path, log_file: Path, timeout_sec: int = 1800) -> int:
    header = f"\n=== [{datetime.datetime.now().isoformat(timespec='seconds')}] CMD: {' '.join(cmd)} ===\n"
    with log_file.open("a", encoding="utf-8") as lf:
        lf.write(header)
        lf.flush()
        try:
            proc = subprocess.run(
                cmd,
                cwd=str(cwd),
                stdout=lf,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=timeout_sec,
            )
            lf.write(f"=== EXIT: {proc.returncode} ===\n")
            return proc.returncode
        except subprocess.TimeoutExpired:
            lf.write(f"=== TIMEOUT ({timeout_sec}s) ===\n")
            return 124
        except Exception as exc:
            lf.write(f"=== ERROR: {exc} ===\n")
            return 1


def run_pipeline(cfg: dict, log_file: Path | None = None) -> int:
    log_path = log_file or get_daily_log_path()
    out_root = Path(cfg["output_root"])
    json_dir = out_root / "json"
    site_files_json = json_dir / "site_files.json"
    state_file = Path(cfg.get("state_file") or (STATE_DIR / "log_state.json"))

    out_root.mkdir(parents=True, exist_ok=True)
    json_dir.mkdir(parents=True, exist_ok=True)
    state_file.parent.mkdir(parents=True, exist_ok=True)

    scan_target = resolve_worker_path("scan_site_files")
    update_target = resolve_worker_path("update_log_json")
    convert_target = resolve_worker_path("iis_log_to_json")
    rules_csv = CORE_DIR / "filter_rules.csv"

    if scan_target.exists() and Path(cfg["site_root"]).exists():
        cmd_scan = resolve_worker_cmd(
            "scan_site_files",
            ["--root", str(cfg["site_root"]), "--out", str(site_files_json)],
        )
        rc_scan = run_subprocess_logged(cmd_scan, CORE_DIR, log_path)
        if rc_scan != 0:
            with log_path.open("a", encoding="utf-8") as lf:
                lf.write(f"[WARN] scan_site_files failed (rc={rc_scan}), continuing.\n")

    cmd_upd = resolve_worker_cmd(
        "update_log_json",
        [
            "--py-script",
            str(convert_target),
            "--rules-csv",
            str(rules_csv),
            "--site-files",
            str(site_files_json),
            "--log-dir",
            str(cfg["log_dir"]),
            "--out-dir",
            str(json_dir),
            "--state-file",
            str(state_file),
            "--incremental",
            "1" if cfg.get("incremental", True) else "0",
        ],
    )
    if not update_target.exists():
        with log_path.open("a", encoding="utf-8") as lf:
            lf.write(f"[ERROR] update_log_json not found: {update_target}\n")
        return 2

    rc_upd = run_subprocess_logged(cmd_upd, CORE_DIR, log_path)
    if rc_upd != 0:
        return rc_upd

    if cfg.get("write_web_config", True):
        cfg_path = write_web_config(cfg)
        with log_path.open("a", encoding="utf-8") as lf:
            lf.write(f"[INFO] web.config updated: {cfg_path}\n")

    return 0


def build_schtasks_command(cfg: dict) -> str:
    task_name = str(cfg.get("task_name") or "IIS_Log_JSON_Update").strip()
    interval = max(1, int(cfg.get("interval_minutes") or 60))
    if getattr(sys, "frozen", False):
        target = f'\\"{sys.executable}\\" --scheduled'
    else:
        script_path = Path(__file__).resolve()
        target = f'py \\"{script_path}\\" --scheduled'
    return f'schtasks /Create /TN "{task_name}" /SC MINUTE /MO {interval} /TR "{target}" /F'


class ManagerApp:
    def __init__(self, root: tk.Tk) -> None:
        self.root = root
        self.root.title("IIS Log Master Explorer")
        self.root.geometry("820x660")
        self.cfg = load_config()
        self.worker_running = False
        self.tray_icon: pystray.Icon | None = None
        self._tk_icon = None
        self._is_quitting = False
        self._auto_timer_id: str | None = None

        self._build_ui()
        self._apply_window_icon()
        self._populate_from_config()
        self._refresh_log_preview()

        self.root.protocol("WM_DELETE_WINDOW", self.on_close_button)
        self._init_tray()
        self._schedule_auto_timer()

    def _apply_window_icon(self) -> None:
        icon_path = find_icon_file()
        if icon_path is not None and icon_path.suffix.lower() == ".ico":
            try:
                self.root.iconbitmap(default=str(icon_path))
                return
            except Exception:
                pass
        try:
            from PIL import ImageTk

            self._tk_icon = ImageTk.PhotoImage(load_icon_image())
            self.root.iconphoto(True, self._tk_icon)
        except Exception:
            pass

    def _init_tray(self) -> None:
        menu = pystray.Menu(
            pystray.MenuItem("開く", lambda icon, item: self.root.after(0, self.show_from_tray), default=True),
            pystray.MenuItem("今すぐ変換実行", lambda icon, item: self.root.after(0, self.on_run_once)),
            pystray.MenuItem("出力先を開く", lambda icon, item: self.root.after(0, self.on_open_output)),
            pystray.Menu.SEPARATOR,
            pystray.MenuItem("終了", lambda icon, item: self.root.after(0, self.quit_app)),
        )
        self.tray_icon = pystray.Icon(
            "IIS_Log_Master_Explorer",
            load_icon_image(),
            "IIS Log Master Explorer",
            menu,
        )
        threading.Thread(target=self.tray_icon.run, daemon=True).start()

    def on_close_button(self) -> None:
        cfg = self._collect_config()
        save_config(cfg)
        if cfg.get("minimize_to_tray", True):
            self.root.withdraw()
            self.lbl_status.configure(text="タスクトレイに格納中（完全終了はトレイメニューから）")
        else:
            self.quit_app()

    def show_from_tray(self) -> None:
        self.root.deiconify()
        self.root.lift()
        self.root.focus_force()

    def _cancel_auto_timer(self) -> None:
        if self._auto_timer_id is not None:
            try:
                self.root.after_cancel(self._auto_timer_id)
            except Exception:
                pass
            self._auto_timer_id = None

    def quit_app(self) -> None:
        if self._is_quitting:
            return
        self._is_quitting = True
        self._cancel_auto_timer()
        try:
            save_config(self._collect_config())
        except Exception:
            pass
        if self.tray_icon is not None:
            try:
                self.tray_icon.stop()
            except Exception:
                pass
        self.root.destroy()

    def _build_ui(self) -> None:
        pad = {"padx": 8, "pady": 4}
        frm = ttk.Frame(self.root, padding=10)
        frm.pack(fill="both", expand=True)

        paths_box = ttk.LabelFrame(frm, text="1. パス設定", padding=8)
        paths_box.pack(fill="x", **pad)

        self.var_log_dir = tk.StringVar()
        self.var_site_root = tk.StringVar()
        self.var_output_root = tk.StringVar()
        self._add_path_row(paths_box, 0, "IISログフォルダ:", self.var_log_dir)
        self._add_path_row(paths_box, 1, "サイトルート:", self.var_site_root)
        self._add_path_row(paths_box, 2, "出力先(HTML/JSON):", self.var_output_root)

        opts_box = ttk.LabelFrame(frm, text="2. web.config / 更新設定", padding=8)
        opts_box.pack(fill="x", **pad)

        self.var_incremental = tk.BooleanVar()
        self.var_write_web_cfg = tk.BooleanVar()
        self.var_force_no_cache = tk.BooleanVar()
        self.var_ip_lock = tk.BooleanVar()
        self.var_minimize_to_tray = tk.BooleanVar()
        self.var_auto_interval = tk.BooleanVar()
        self.var_interval = tk.StringVar()
        self.var_allowed_ips = tk.StringVar()
        self.var_task_name = tk.StringVar()

        ttk.Checkbutton(opts_box, text="増分変換", variable=self.var_incremental).grid(row=0, column=0, sticky="w")
        ttk.Checkbutton(opts_box, text="web.config出力", variable=self.var_write_web_cfg).grid(row=0, column=1, sticky="w")
        ttk.Checkbutton(opts_box, text="強制最新(no-store)", variable=self.var_force_no_cache).grid(row=0, column=2, sticky="w")
        ttk.Checkbutton(opts_box, text="IPロック有効", variable=self.var_ip_lock).grid(row=0, column=3, sticky="w")
        ttk.Checkbutton(opts_box, text="閉じる時トレイ収納", variable=self.var_minimize_to_tray).grid(row=0, column=4, sticky="w")

        ttk.Label(opts_box, text="許可IP(カンマ区切り):").grid(row=1, column=0, sticky="w", pady=(6, 0))
        ttk.Entry(opts_box, textvariable=self.var_allowed_ips, width=48).grid(row=1, column=1, columnspan=4, sticky="ew", pady=(6, 0))

        ttk.Label(opts_box, text="更新間隔(分):").grid(row=2, column=0, sticky="w", pady=(6, 0))
        ttk.Entry(opts_box, textvariable=self.var_interval, width=10).grid(row=2, column=1, sticky="w", pady=(6, 0))
        ttk.Checkbutton(
            opts_box,
            text="アプリ内自動実行",
            variable=self.var_auto_interval,
            command=self._schedule_auto_timer,
        ).grid(row=2, column=2, sticky="w", pady=(6, 0))
        ttk.Label(opts_box, text="タスク名:").grid(row=2, column=3, sticky="e", pady=(6, 0))
        ttk.Entry(opts_box, textvariable=self.var_task_name, width=24).grid(row=2, column=4, sticky="w", pady=(6, 0))
        opts_box.columnconfigure(1, weight=1)

        btn_row = ttk.Frame(frm)
        btn_row.pack(fill="x", **pad)

        self.btn_run = ttk.Button(btn_row, text="今すぐ変換実行", command=self.on_run_once)
        self.btn_export_html = ttk.Button(btn_row, text="HTML関係書き出し", command=self.on_export_html)
        self.btn_write_cfg = ttk.Button(btn_row, text="web.configだけ出力", command=self.on_write_cfg)
        self.btn_save = ttk.Button(btn_row, text="設定保存", command=self.on_save_config)
        self.btn_open_out = ttk.Button(btn_row, text="出力先を開く", command=self.on_open_output)
        self.btn_sch = ttk.Button(btn_row, text="タスク登録コマンド表示", command=self.on_show_schtasks)

        for b in (self.btn_run, self.btn_export_html, self.btn_write_cfg, self.btn_save, self.btn_open_out, self.btn_sch):
            b.pack(side="left", padx=3)

        self.lbl_status = ttk.Label(frm, text="待機中")
        self.lbl_status.pack(fill="x", padx=8, pady=(2, 4))

        log_box = ttk.LabelFrame(frm, text="実行ログ（最新行のみ表示・全文は logs/ に保存）", padding=6)
        log_box.pack(fill="both", expand=True, **pad)
        self.txt_log = scrolledtext.ScrolledText(log_box, height=16, state="disabled", font=("Consolas", 9))
        self.txt_log.pack(fill="both", expand=True)

    def _add_path_row(self, parent: ttk.LabelFrame, row: int, label: str, var: tk.StringVar) -> None:
        ttk.Label(parent, text=label, width=18).grid(row=row, column=0, sticky="w", pady=2)
        ttk.Entry(parent, textvariable=var).grid(row=row, column=1, sticky="ew", padx=4, pady=2)
        ttk.Button(parent, text="参照", command=lambda v=var: self._browse_dir(v)).grid(row=row, column=2, pady=2)
        parent.columnconfigure(1, weight=1)

    def _browse_dir(self, var: tk.StringVar) -> None:
        chosen = filedialog.askdirectory(initialdir=var.get() or str(BASE_DIR))
        if chosen:
            var.set(chosen)

    def _populate_from_config(self) -> None:
        self.var_log_dir.set(self.cfg.get("log_dir", ""))
        self.var_site_root.set(self.cfg.get("site_root", ""))
        self.var_output_root.set(self.cfg.get("output_root", ""))
        self.var_incremental.set(bool(self.cfg.get("incremental", True)))
        self.var_write_web_cfg.set(bool(self.cfg.get("write_web_config", True)))
        self.var_force_no_cache.set(bool(self.cfg.get("force_no_cache", True)))
        self.var_ip_lock.set(bool(self.cfg.get("ip_lock_enabled", False)))
        self.var_minimize_to_tray.set(bool(self.cfg.get("minimize_to_tray", True)))
        self.var_auto_interval.set(bool(self.cfg.get("auto_interval_enabled", False)))
        self.var_allowed_ips.set(", ".join(self.cfg.get("allowed_ips", [])))
        self.var_interval.set(str(self.cfg.get("interval_minutes", 60)))
        self.var_task_name.set(str(self.cfg.get("task_name", "IIS_Log_JSON_Update")))

    def _collect_config(self) -> dict:
        try:
            interval = max(1, int(self.var_interval.get().strip() or "60"))
        except ValueError:
            interval = 60
        cfg = {
            "log_dir": self.var_log_dir.get().strip(),
            "site_root": self.var_site_root.get().strip(),
            "output_root": self.var_output_root.get().strip(),
            "state_file": self.cfg.get("state_file") or str(STATE_DIR / "log_state.json"),
            "incremental": bool(self.var_incremental.get()),
            "interval_minutes": interval,
            "auto_interval_enabled": bool(self.var_auto_interval.get()),
            "write_web_config": bool(self.var_write_web_cfg.get()),
            "force_no_cache": bool(self.var_force_no_cache.get()),
            "ip_lock_enabled": bool(self.var_ip_lock.get()),
            "minimize_to_tray": bool(self.var_minimize_to_tray.get()),
            "allowed_ips": parse_ip_list(self.var_allowed_ips.get()),
            "task_name": self.var_task_name.get().strip() or "IIS_Log_JSON_Update",
        }
        self.cfg = cfg
        return cfg

    def _set_busy(self, busy: bool) -> None:
        self.worker_running = busy
        state = "disabled" if busy else "normal"
        for b in (self.btn_run, self.btn_export_html, self.btn_write_cfg, self.btn_save):
            b.configure(state=state)

    def _append_log_lines(self, lines: list[str]) -> None:
        self.txt_log.configure(state="normal")
        for line in lines:
            self.txt_log.insert("end", line)
        all_lines = self.txt_log.get("1.0", "end").splitlines(keepends=True)
        if len(all_lines) > MAX_GUI_LOG_LINES:
            self.txt_log.delete("1.0", f"{len(all_lines) - MAX_GUI_LOG_LINES + 1}.0")
        self.txt_log.see("end")
        self.txt_log.configure(state="disabled")

    def _refresh_log_preview(self) -> None:
        log_file = get_daily_log_path()
        if not log_file.exists():
            return
        lines = log_file.read_text(encoding="utf-8", errors="replace").splitlines(keepends=True)[-200:]
        self.txt_log.configure(state="normal")
        self.txt_log.delete("1.0", "end")
        self.txt_log.insert("end", "".join(lines))
        self.txt_log.see("end")
        self.txt_log.configure(state="disabled")

    def on_save_config(self) -> None:
        cfg = self._collect_config()
        save_config(cfg)
        self._schedule_auto_timer()
        self.lbl_status.configure(text=f"設定を保存しました: {CONFIG_PATH}")

    def on_export_html(self) -> None:
        cfg = self._collect_config()
        out_root = Path(cfg["output_root"])
        files = export_viewer_files(out_root)
        self.lbl_status.configure(text=f"HTML書き出し完了 ({', '.join(files)}) -> {out_root}")
        self._append_log_lines([f"[INFO] Exported {files} -> {out_root}\n"])

    def on_write_cfg(self) -> None:
        cfg = self._collect_config()
        cfg_path = write_web_config(cfg)
        self.lbl_status.configure(text=f"web.config 出力完了: {cfg_path}")
        self._append_log_lines([f"[INFO] Wrote {cfg_path}\n"])

    def on_open_output(self) -> None:
        cfg = self._collect_config()
        out_root = Path(cfg["output_root"])
        out_root.mkdir(parents=True, exist_ok=True)
        subprocess.Popen(["explorer", str(out_root)])

    def on_show_schtasks(self) -> None:
        cfg = self._collect_config()
        cmd = build_schtasks_command(cfg)
        messagebox.showinfo("タスクスケジューラ登録コマンド（管理者PowerShell/cmd向け）", cmd)

    def on_run_once(self) -> None:
        if self.worker_running:
            return
        cfg = self._collect_config()
        save_config(cfg)
        self._set_busy(True)
        self.lbl_status.configure(text="変換パイプライン実行中...")
        log_file = get_daily_log_path()

        def worker() -> None:
            rc = run_pipeline(cfg, log_file)

            def finish() -> None:
                self._refresh_log_preview()
                self._set_busy(False)
                self._schedule_auto_timer()
                self.lbl_status.configure(text=f"完了 (exit_code={rc}) / ログ: {log_file.name}")

            self.root.after(0, finish)

        threading.Thread(target=worker, daemon=True).start()

    def _schedule_auto_timer(self) -> None:
        self._cancel_auto_timer()
        if self._is_quitting:
            return

        cfg = self._collect_config()
        if not cfg.get("auto_interval_enabled", False):
            return

        interval_ms = max(1, int(cfg.get("interval_minutes") or 60)) * 60 * 1000
        self._auto_timer_id = self.root.after(interval_ms, self._on_auto_timer_tick)

    def _on_auto_timer_tick(self) -> None:
        self._auto_timer_id = None
        if self._is_quitting:
            return
        if not self.worker_running:
            stamp = datetime.datetime.now().strftime("%H:%M:%S")
            self._append_log_lines([f"[{stamp}] 自動更新タイマー発火\n"])
            self.on_run_once()
        else:
            self._schedule_auto_timer()


def main() -> int:
    parser = argparse.ArgumentParser(description="IIS Log Master Explorer")
    parser.add_argument("--scheduled", action="store_true", help="Run pipeline without GUI")
    parser.add_argument("--export-html", action="store_true", help="Export BASE_HTML files to output_root")
    args = parser.parse_args()

    cfg = load_config()
    if args.export_html:
        files = export_viewer_files(Path(cfg["output_root"]))
        print(f"Exported: {files}")
        return 0

    if args.scheduled:
        return run_pipeline(cfg, get_daily_log_path())

    root = tk.Tk()
    ManagerApp(root)
    root.mainloop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())