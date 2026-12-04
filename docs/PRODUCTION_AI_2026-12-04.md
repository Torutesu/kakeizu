# 学習不使用を条件にした本番化（2026-12-04）

## 依頼と範囲

今のGeminiを維持し、本物の戸籍を取り込めるようにする明示依頼を受けた。利用者は安全監視目的の保持を許容している。実データ送信前に結果を報告するため、今回の操作は架空の見本に限定した。先方の案件は開かず、ログアウト・パスワード変更・qa:live・案件削除を行っていない。

## 確認済みの送信条件

- モデル: `google/gemini-4-carbon`。思考の深さは未指定のまま。
- OpenRouter→Google Vertexのみ。`data_collection=deny`、`zdr=true`、`allow_fallbacks=false`、`require_parameters=true`。
- 学習利用（有料/無料）、入力公開、データ割引、未審査プロバイダをOFF。Google ZDR制限ON＋Safety Retention許容。Default Workspaceの入出力ログOFF、外部トレース連携なしをChromeで確認。
- 本番用モデル、学習不使用の確認、保持条件への同意、見本限定の明示解除がすべて揃わない場合は送信しない。直接Gemini APIのキーが残っていても、そこへ逃がさない。
- PDFはGeminiのネイティブ処理。別のOCR会社への転送を禁止。
- エラー本文は入力を含む可能性があるため読まず、分類したエラーだけを表示。
- 取り込み画面にOpenRouter経由で送信することと保持の可能性を追加（G-111）。

提供条件と設定を確認したもので、提供元内部を技術的に監査した保証ではない。Safety Retentionでは学習に利用しないが、安全監視目的の保存はありうる。Google Vertexで検知された入力には最大90日の保持があり、OpenRouterには別途CSAMや法令上の保存例外がある。推論リージョンはglobalで、日本国内限定ではない。

参照: https://openrouter.ai/docs/guides/features/zdr / https://openrouter.ai/docs/guides/privacy/data-collection

## 公開設定

```
AI_SAMPLE_ONLY=false
AI_NO_TRAINING_CONFIRMED=true
OPENROUTER_SAFETY_RETENTION_ACCEPTED=true
OPENROUTER_PRODUCTION_MODEL=google/gemini-4-carbon
```

G-110コミット: `9d9b7f4`。初回反映: `dpl_8y8JKEXkgSjzpdNpitPVb4896d4a`。
G-111コミット: `488babe`。送信の説明を追加した最終版: `dpl_3R8kiXR8AtVxXKTiXGc2e1fG9x3n`。
公開先: https://kakeizu-five.vercel.app

health確認値: supabaseConfigured=true、realtimeEnabled=true、region=hnd1、sampleOnly=false、noTrainingConfirmed=true、productionAnalysis.ready=true、trainingAllowed=false、fallbackAllowed=false、safetyRetentionAccepted=true。

## 検証範囲

- typecheck / lint / test 398件 / e2e 53件 / verify:db 30件 / buildを実施。追加した送信ゲートの9件はネットワークをモックし、架空の入力だけを使用。
- 新規空案件「【確認用】本番経路・学習不使用 2026-12-04」（2788dee7-0ecd-4e3a-a15d-37aae5c208d3）を作成。Chrome拡張のファイルアクセス制約とネイティブ操作のnoWindowsAvailableにより、新規ファイル選択は未完了。権限を勝手に広げていない。空案件は削除せず保持。
- 代わりに自分で作った「【確認用】春子統合・PDF改善 2026-12-04」（ed1f11b2-100e-46bd-935c-854cd90a48cc）の架空の見本A・Bを本番経路で再解析した。OpenRouterの処理記録で15:25のA（0.0503 USD）、15:27のB（0.175 USD）のCarbon→Google Vertex、finish reason=stopを確認。画面はA9人/B11人抽出、統合16人・7家族・春子1人を維持し、再読み込み後も保存済みversion=3。保存versionは再解析前の3から増えていない。
- 実データの読み取り精度、提供元内部の保存状況は未確認。AI出力は相続関係の確定を代行せず、原文との照合を要する。
- .env.qa.localは作成していない。既存の認証で反映し、秘密情報の取得・表示を行っていない。

## 記録

`testdata/production-ai-2026-12-04/`（gitignore）に見本画面sample-tree.png、取り込み前の説明upload-notice.png、公開health.jsonを保存。最終公開版のhealthと送信説明もChromeで再確認済み。API提供元の入出力本文は記録せず、上記の利用日時・送信先・利用額だけを確認。

## 停止と戻し方

AI_SAMPLE_ONLY=trueで見本限定へ戻して再デプロイするか、AI_NO_TRAINING_CONFIRMED=falseで実データ解析を停止して再デプロイする。モデルやGoogleの保持条件が変わった場合は再確認する。
再解析メニューでは「既定（自動選択）」を選ぶ。名称にかかわらずCarbon固定で、他のモデル指定は送信前に拒否する。
