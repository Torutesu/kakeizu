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
