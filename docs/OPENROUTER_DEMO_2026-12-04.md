# OpenRouter経由の見本確認（2026-12-04）

## 制約

- ユーザーがChromeでOpenRouterの規約同意・支払い登録を完了。残高$30、自動チャージOFFを確認。依頼していた$5を上回る購入のため追加購入はしない。
- 自動発行キーの累計上限を$100から$5へ下げ、リセットなしをUIとAPIで確認。残高全額は検証に使わない。購入額とAPI消費額は別で、合計3,000円以内の購入とは報告しない。
- 既存確認アカウントのログアウト・パスワード変更・qa:liveは実行しない。依頼元の案件は操作しない。
- 本物の戸籍は不可。OpenRouter経路は同梱見本と完全一致した入力しか受け付けない。PDFはそのままGeminiに渡し、外部OCRへ転送しない。

## 送信先と保持

モデルは `google/gemini-4-carbon`。Google Vertexだけに固定し、他社・他モデルへ自動転送しない。
`data_collection=deny`、`zdr=true` を指定しているが、OpenRouterのGoogle向け設定ではSafety Retentionが許可され得る。
安全対策で検出された内容が保持される例外があるため、完全無保持とは説明しない。`AI_NO_TRAINING_CONFIRMED` は変更しない。

参照:
- https://openrouter.ai/docs/guides/features/zdr
- https://openrouter.ai/docs/guides/routing/provider-selection
- https://openrouter.ai/docs/guides/overview/multimodal/pdfs

## ローカル確認

- ローカルの見本A: 26.358秒、9人・4家族、愛子/健一の1985-04-01と太郎/春子の1955-06-01を確認。
- 見本B: 141.296秒、11人・5家族関係。義太郎/梅子1926-03-10、太郎/春子1955-06-01、花子/正夫1953-11-03を抽出。
- 正解表に載っている人物について、氏名・生没年月日・続柄の差分なし。ただしBの正解表は主要人物のみで、全抽出の精度保証ではない。
- 型・lint・ユニット378件・E2E52件・DB30件・build成功。E2E起動前にGoogle FontsのURL処理が一度失敗し、同条件で再実行して成功。既存のReact act警告とPDF依存のビルド警告は残る。
- 公開反映、画面とPDFは完了後に追記する。
- AI Studio宛ての最初の確認は保持条件不一致でHTTP404、API消費0。保持条件を外さずVertex宛てへ変更した。

## 公開パッケージの修正

`22a9b3e` の初回デプロイは、PDF前処理の依存ファイルの明示トレースがpnpmのリンク配下を指していたため、Vercelの梱包で拒否された（G-104）。既存公開版は切り替わらなかった。
修正前の実ビルドのtraceにはリンク配下のファイルが223件、実体パスへ修正後は0件。文字コード表・フォント・PDFワーカー・canvasネイティブバイナリは引き続き含まれることを確認した。
診断スクリプト: `testdata/openrouter-2026-12-04/check-trace.mjs`（gitignore）。
