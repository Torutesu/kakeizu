# Proへ変更しない下書き改善

完成図の自動再現ではなく、複数の戸籍から根拠を確認して仕上げられる下書きを作る。

## 変更

- 難読ページの時間切れ・出力上限時は、一度だけ4領域へ分割。成功分を保持し、失敗領域だけ再開する。
- 統合候補の原文・日付・関係根拠・原本へのリンクを並べる。姓不明は人の判断に残す。
- 手動統合で原本ページと根拠を失わない。途中結果の再受信で統合元の人物が復活しない。
- モデル、思考、学習不使用、送信先制限、Vercel Hobbyは維持。追加サービスなし、DB変更なし。

## 限界

4分割しても読める保証はない。領域をまたぐ記載は保留や重複になり得るので、人が原本で照合する。
分割は1ページにつき最大4回の追加呼出しとなり、時間とAI費用が増える。無制限再試行はしない。
ブラウザを閉じると開始済みの単位まで保存し、残りは再度開いて再開する。
閉じた後も全書類を無人処理する永続キューは未実装。Proへ変えるだけでも解決しない。

## 確認

修正前の回帰テストでは2件失敗（ページ時間切れの分割、手動統合の原本ページ保持）。修正後に成功。
typecheck / lint / 432ユニット / 54 E2E / verify:db / build成功。
DB検査はPG_BIN=/opt/homebrew/opt/postgresql@16/binでPostgres 16を指定した。
本番ビルド内のPDF.js前処理で見本Bの1ページをPNGへ変換できることも確認（240,762バイト）。

## 公開状態

- 公開コミット: `a3b13fa`（同じブランチへpush済み）
- デプロイ: `dpl_9o3iBsoynPUBLMVAgKr59DSSWh37`（Ready）
- URL: https://kakeizu-five.vercel.app
- health: ok / supabaseConfigured / realtimeEnabled / noTrainingConfirmed = true、sampleOnly=false、region=hnd1。
- productionAnalysis: google/gemini-4-carbon、google-vertex、trainingAllowed=false、fallbackAllowed=false、ready=true。
- Chromeで旧表示の見本専用案件25人・11家族は確認。公開後の再読み込みでComputer Useのページ取得が空になり、画面も単色となったため、新しい照合画面と公開保存の最終確認は未確認。
- 対象は既存の見本案件 `2912cbc7-5c5a-4440-9d18-c4eb76c5129c` のみ。人物の統合や案件削除はまだ実行していない。先方の案件は未操作。
- 難読実資料で4分割後に成功するかは未確認。分割・再開・成功分保持・送信条件維持は自動テストで確認。今回追加のAI呼出しなし。
- `.env.qa.local` は作成していない。構築用Vercelトークンの失効は利用者が行う。
