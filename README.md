# IIS_Log_Master_Explorer

<img src="./Assets/icon.png" alt="タスクトレイアイコン" width="300">

Windows IIS アクセスログの JSON 変換・増分更新・ファイル走査と、タスクトレイ常駐管理（`log_manager.exe`）およびブラウザ向けコンソール（`BASE_HTML`）をまとめたツールセットです。

> **配布物（ビルド済み ZIP）**：[GitHub Releases](https://github.com/MustangTIS/IIS_Log_Master_Explorer/releases) の最新リリースから `IIS_Log_Master_Explorer_v1.0.0.zip` をダウンロードしてください。

![ログ集計ダッシュボード](./Assets/dashboard-chart.jpg)

## 主な構成

- **タスクトレイ常駐管理**：`log_manager.exe`（`--windowed` / `icon.ico` 適用）
- **ブラウザコンソール**：`BASE_HTML/`（`Console.html`、`console.css`、`console.js`）
- **ログ処理サブツール**：`IIS-Log-Explorer/`
  - `iis_log_to_json/`（`iis_log_to_json.exe`）
  - `update_log_json/`（`update_log_json.exe`）
  - `scan_site_files/`（`scan_site_files.exe`）
  - `filter_rules.csv`、`run_log_json.bat`

## 配布フォルダ構成（`onedir`）

`build_exe.bat` 完了後は `dist\IIS_Log_Master_Explorer\` に集約されます（中間生成物の個別 `dist\<tool>` フォルダはバッチ側で自動削除）。

```text
IIS_Log_Master_Explorer/
├─ icon.ico
├─ log_manager.exe
├─ BASE_HTML/
│  ├─ Console.html
│  ├─ console.css
│  └─ console.js
├─ IIS-Log-Explorer/
│  ├─ filter_rules.csv
│  ├─ run_log_json.bat
│  ├─ iis_log_to_json/
│  ├─ scan_site_files/
│  └─ update_log_json/
└─ _internal/

```

## 起動・常駐と定期実行の使い分け

タスクトレイのアイコンを目視確認しながら運用したい場合は、**スタートアップ常駐**と**タスクスケジューラでの定期パイプライン実行**を分けるのが手堅い構成です。

* **トレイ常駐（GUI／目視確認向け）**：スタートアップ（`shell:startup`）に `log_manager.exe` のショートカットを配置します（開始フォルダー／作業ディレクトリは `log_manager.exe` と同じフォルダに設定）。
* **定期実行（JSON変換・走査・`web.config` 更新）**：GUI なしの `--scheduled` モード（`log_manager.exe --scheduled`）または `run_log_json.bat` をタスクスケジューラへ登録します。
* **注意点**：タスクスケジューラ側で「ユーザーがログオンしているかどうかにかかわらず実行」や `SYSTEM` 権限を使うと、セッション分離によりトレイアイコンは画面に表示されません。常駐GUIはスタートアップ側に任せる方が安全です。
* **コマンド確認**：`build_schtasks_command()` が出力する `schtasks` コマンドは環境やエスケープ仕様に左右されるため、登録後にタスクスケジューラ側の「操作」欄と実行ユーザーを一度確認してください。



## 設定・`web.config` 出力の注意点

* **リポジトリに静的 `web.config` は同梱しない**：出力先への `web.config` 生成は `log_manager.exe` 側の機能（`write_web_config`）で動的に行います。
* **許可 IP の書式**：`allowed_ips` の指定は IIS 側の仕様に合わせます。`192.168.0.2~255` のような範囲表記をそのまま渡すと弾かれるため、LAN 全体なら `192.168.0.0/24`（または `ipaddress` 側での範囲判定・分割）に揃えてください。

## ビルド方法

### 前提

* Windows 11 / Windows Server 系環境
* Python 3.15 系（`py` ランチャーから利用可能）および `pyinstaller`、`pystray`、`pillow`

```cmd
py -m pip install pyinstaller pystray pillow

```

### 実行

```powershell
Set-Location "<YOUR_REPO_ROOT>\Scripts\IIS-json_Changer"
cmd /d /c build_exe.bat

```

## 運用・リリース前の整理

1. **動作確認**：`dist\IIS_Log_Master_Explorer\log_manager.exe` を起動し、タスクトレイ表示とサブツール呼び出し（`BASE_HTML` / `filter_rules.csv` の参照）を確認します。
2. **作業ファイルの削除**：`build\`、`*.spec`、切り分け用の一時ファイル（残っていれば）を削除します。
3. **配布パッケージ化**：`dist\IIS_Log_Master_Explorer` をリリース用フォルダ名へ変更し、任意の手順で ZIP 化します。
4. **公開前チェック**：ソース・バッチ・README・スクリーンショットにローカル環境固有のパス、内部ホスト名、実環境の IP が残っていないか確認します。

## 備考・ライセンス

- フィルタ設定（`filter_rules.csv`）やタスクスケジューラ連携時のカレントディレクトリ・権限設定は環境に合わせて調整してください。
- 本リポジトリは **MIT License** で公開しています（詳細は [LICENSE](./LICENSE) を参照）。