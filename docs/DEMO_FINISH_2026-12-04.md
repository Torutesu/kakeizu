# 見本デモの仕上げ（2026-12-04）

## 修正と検証

- `e1f84bf`: G-105 旧姓の名寄せ、G-106 PDFの等倍分割と無劣化圧縮。
- 春子は名・同定済み配偶者・婚姻年月日が一意に一致した場合のみ統合。生没年月日や性別の矛盾、複数候補がある場合は別人として残す。
- 既存案件を自動更新する処理は追加していない。依頼元の案件は開かない・変更しない。
- 保存済みの架空の見本A/B解析結果をA→B・B→Aの両順序で統合し、16人・7家族・春子1人を確認。
- typecheck / lint / test 384件 / e2e 53件 / verify:db 30件 / build 成功。実PDFのダウンロードと容量1MB未満、圧縮形式をE2Eで確認。
- `qa:live`・ログアウト・パスワード変更は実行していない。
- モデル・思考の深さ・AI送信条件・プランは変更していない。

## 公開確認

最初に接続したChromeでは未ログインだったが、現在のChromeのdevプロファイルに確認用管理者のログインが残っていた。パスワード操作なしで継続。

- 公開反映済み: `e1f84bf` / `dpl_E4miyNDUDFxCdms3Jzj6CAcQcF9J`、既存URLへのaliasとReadyを確認。
- `/api/health`: HTTP200、ok / supabaseConfigured / realtimeEnabled / sampleOnly はtrue、region=hnd1、sampleModel=google/gemini-4-carbon、noTrainingConfirmed=false（維持）。
- 公開版の新規案件 `ed1f11b2-100e-46bd-935c-854cd90a48cc`（【確認用】春子統合・PDF改善 2026-12-04）でA・B成功。16人・7家族・春子1人・PDF2件、再読み込み後もsaved/version2。
- 初回PDFは192,679バイトまで縮小したが、全6ページの視認で世代の重なりと婚姻日の下端だけの追加行を発見。G-107として追加修正し、改めて公開確認する。
- 前版の確認用案件も今回まだ開いていない。既存の重複は自動では修正されない。
- この作業では鍵を取得せず、`.env.qa.local`を作成していない。

## 追加で見つけた問題と対処

- `c35bdab` G-107: 相対世代を表示上で揃え、カードの重なりを解消。PDFの向きをページ数で選択。
- `0749f05` G-108: 名前・婚姻日がページ境界で割れないよう、カードと文字の手前へ分割位置を移動。
- `1d8e348` G-109: 世代補正が自動保存に混ざったため、描画専用コピーに限定。今回の確認用案件は検証中にversion2→3となった。先方の案件は開いていない。
- 最終コードの typecheck / lint / test 389件 / e2e 53件 / verify:db 30件 / build 成功。最初のE2Eは端末の空き容量不足でビルド失敗したため、このリポジトリの生成キャッシュだけ整理し、再実行で成功した。
- 等倍分割は全体を横に並べる方式で、関係線だけのページも含む。文字の読みやすさを優先する既定と、1枚に収める選択肢を両方残している。
- 次郎の没年月日「判読不能」など、見本の読み取り注意は残る。AI結果の全項目が正確という保証ではない。

## 最終公開結果（確認済み）

- アプリ `1d8e348`、Deployment `dpl_3QDRanHy7YFb9FVj3E5Sa7YkVYD7` がReady、既存公開URLに反映。
- Chromeでhealth確認: ok=true、supabaseConfigured=true、realtimeEnabled=true、sampleOnly=true、region=hnd1、sampleModel=google/gemini-4-carbon、noTrainingConfirmed=false。
- 上記の自作確認用案件だけ再読み込みし、16人・7家族・春子1人、saved/version3がPDF出力後も維持された。
- PDFはA3縦・100%・横5×縦1、233,362バイト。全5ページを画像化し、カード・名前・4件の婚姻日が途中で切れないことを視認。2ページ目は貼り合わせ用の関係線のみ。
- 記録: `testdata/demo-finish-2026-12-04/verified-screen.png`、`verified.pdf`、`verified-1.png`〜`verified-5.png`（gitignore対象）。
- 確認用案件は明日のデモ用に残す。依頼元の案件を開く・編集する操作、削除、ログアウト、qa:live、パスワード変更はしていない。
- 実プリンターでの印刷と、本物の戸籍による精度は未確認。見本限定を維持。
