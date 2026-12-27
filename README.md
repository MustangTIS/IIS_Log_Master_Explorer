# IIS_Log_Master_Explorer

<img src="./Assets/icon.png" alt="タスクトレイアイコン" width="100">

Windows IIS アクセスログの JSON 変換・増分更新・ファイル走査と、タスクトレイ常駐管理（`log_manager.exe`）およびブラウザ向けコンソール（`BASE_HTML`）をまとめたツールセットです。

> **配布物（ビルド済み ZIP）**：[GitHub Releases](https://github.com/MustangTIS/IIS_Log_Master_Explorer/releases) の最新リリースから `IIS_Log_Master_Explorer_v1.0.0.zip` をダウンロードしてください。

*マニュアル*：[note記事](https://note.com/mustang_tis/m/m8c203feb221f)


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
* **アプリ内自動実行**：GUI の「アプリ内自動実行」を有効にすると、起動中／トレイ格納中でも「更新間隔(分)」ごとにパイプラインを実行できます（実行中の重複はスキップ）。
* **定期実行（JSON変換・走査・`web.config` 更新）**：GUI なしの `--scheduled` モード（`log_manager.exe --scheduled`）または `run_log_json.bat` をタスクスケジューラへ登録します。
* **二重実行の注意**：タスクスケジューラ側でも同じ出力先・状態ファイルを定期実行する場合は、アプリ内自動実行をオフにするか間隔をずらしてください。
* **権限・セッション注意**：タスクスケジューラ側で「ユーザーがログオンしているかどうかにかかわらず実行」や `SYSTEM` 権限を使うと、セッション分離によりトレイアイコンは画面に表示されません。常駐 GUI はスタートアップ側に任せる方が安全です。
* **コマンド確認**：`build_schtasks_command()` が出力する `schtasks` コマンドは環境やエスケープ仕様に左右されるため、登録後にタスクスケジューラ側の「操作」欄と実行ユーザーを一度確認してください。

## 設定・`web.config` 出力の注意点

* **リポジトリに静的 `web.config` は同梱しない**：出力先 `web.config` の更新は `log_manager.exe` 側の機能（`write_web_config`）で行います。
* **更新対象はキャッシュ制御のみ**：既存の `web.config` がある場合は保持しつつ、`Cache-Control`（`no-store` 系）のみをマージします。IP 制限（`<ipSecurity>`）は階層継承や委任ロックとの衝突を避けるため本ツールからは出力しません。
* **IP アクセス制限の指定**：許可／拒否ルールの管理は IIS マネージャー（IP アドレスおよびドメインの制限）または上位レイヤー側で行ってください。

## ビルド方法

### 前提

* Windows 11 / Windows Server 系環境
* Python 3.11 以上（開発環境は 3.15 系で検証、`py` ランチャーから利用可能）および `pyinstaller`、`pystray`、`pillow`

```cmd
py -m pip install pyinstaller pystray pillow

```

### 実行

```powershell
Set-Location "<YOUR_REPO_ROOT>\Scripts\IIS-json_Changer"
cmd /d /c build_exe.bat

```

## セキュリティ・配置に関する注意

本ツールは静的 HTML・JSON の生成およびキャッシュ制御（`Cache-Control`）の補助を目的としており、**アクセス制御（IP 制限・認証設定など）の自動化は行いません**。IIS の階層継承や委任ロック、ホスティング環境ごとの仕様差による誤作動を防ぐためです。

* **配置場所の制限**：生成物を公開 Web 領域へそのまま配置せず、IIS 側の IP アドレス制限、認証機能、VPN、または前段プロキシによるアクセス制御下に置いてください。
* **ログデータの取り扱い**：出力される JSON や画面表示には、送信元 IP アドレスやアクセス履歴などの機微情報が含まれる場合があります。公開範囲・保存期間・法令遵守は利用者の責任で管理してください。

## 免責事項

MIT ライセンスの条項に加え、本ソフトウェアおよび生成物の利用・運用によって生じたいかなる損害（情報漏洩、アクセス遮断、ログ欠損、IIS 構成エラー、業務影響等）についても、作者は一切の責任を負いません。

## 備考・ライセンス

* IIS 専用として開発・運用しています（Apache / Nginx 等での実環境検証は行っていません）。JSON スキーマを流用した別サーバー向けパーサの追加やフォークは歓迎します。
* フィルタ設定（`filter_rules.csv`）やタスクスケジューラ連携時のカレントディレクトリ・権限設定は環境に合わせて調整してください。
* 本リポジトリは **MIT License** で公開しています（詳細は [LICENSE](https://www.google.com/search?q=./LICENSE) を参照）。
