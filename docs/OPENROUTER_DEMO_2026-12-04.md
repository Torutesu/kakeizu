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
- AI Studio宛ての最初の確認は保持条件不一致でHTTP404、API消費0。保持条件を外さずVertex宛てへ変更した。

## 公開パッケージの修正

`22a9b3e` の初回デプロイは、PDF前処理の依存ファイルの明示トレースがpnpmのリンク配下を指していたため、Vercelの梱包で拒否された（G-104）。既存公開版は切り替わらなかった。
修正前の実ビルドのtraceにはリンク配下のファイルが223件、実体パスへ修正後は0件。文字コード表・フォント・PDFワーカー・canvasネイティブバイナリは引き続き含まれることを確認した。
診断スクリプト: `testdata/openrouter-2026-12-04/check-trace.mjs`（gitignore）。

## 公開版（確認済み）

- アプリ: `80f98bd`、デプロイ `dpl_GwSck9FPmTW73A5G9n9ruMDGygjB`、https://kakeizu-five.vercel.app 。
- 初回の環境変数登録に末尾改行が入っていたため、秘密値を表示せず末尾改行なしで更新し、同じコミットを再デプロイした。
- Chromeの `/api/health`: `ok=true / supabaseConfigured=true / realtimeEnabled=true / sampleOnly=true / noTrainingConfirmed=false / region=hnd1 / sampleModel=google/gemini-4-carbon`。OpenRouter有効。
- 確認用案件: `7c9d6690-e648-4c62-87d3-2dd7692d89b8`（【確認用】Gemini 4 Carbon 見本A・B 2026-12-04）。既存の依頼元案件は変更しない。
- Chromeのファイル選択APIは拡張機能のfile URL許可不足で使えなかったため、通常のMacファイル選択画面から同梱A・Bを選択した。
- ローカル2回の消費額はAPI上で$0.268436、残り$4.731564（公開版確認前）。

## 公開版での結果と残課題

- ChromeでA・Bの両方が成功。人物17人・家族関係8件・PDF2件。保存状態saved/version2を再読み込み後にも確認。
- 画面と書き出したPDFで、愛子/健一「婚姻 昭和60年4月1日（1985-04-01）」、太郎/春子「婚姻 昭和30年6月1日（1955-06-01）」を確認。生没年月日も元号と西暦を表示し、婚姻日がカードと重ならない。
- 次郎の没年月日は「判読不能」。推測で日付を確定しない。
- 春子が甲野姓と乙野姓で別人として残った。旧姓を含む人物統合は未解決で、完全な自動家系図とは説明しない。
- PDFはA3横1枚で出力成功。全体を縮小するため文字が小さく、約53.6MiBと大きい。印刷の読みやすさ・容量改善は残課題。
- APIの最終確認: 累計$0.571572、上限$5、残り$4.428428。購入残高$30とは別。自動チャージはOFF。
- 確認用案件は翌日のデモ用に保持。削除承認は求めておらず、削除していない。依頼元の案件・パスワード・セッションは操作していない。
- 証跡（gitignore）: `testdata/openrouter-2026-12-04/production-tree.jpg`、`production-tree.pdf`、`production-pdf.png`、`usage-final.json`。
- `.env.qa.local`は作業終了時に削除。Vercel Productionの暗号化環境変数はデモ用に維持。新しいVercelトークンは作成していない。

これは見本2件のデモ確認であり、本物の戸籍の利用可否、古文書全般のOCR精度、複数モデル間の優劣は未確認。
