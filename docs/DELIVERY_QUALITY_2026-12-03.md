# 納品前の品質確認（2026-12-03）

対象: claude/charming-dijkstra-rdoe0o、開始版766fc74。

## 範囲と結果

- ローカルの型・lint・ユニット・Chromium E2E・一時Postgres 16のRLS検証・本番ビルドを実施。型・lint成功、ユニット373件（42ファイル）成功、E2E52件成功、DB検証30件成功。本番ビルド成功。
- 保存の直列化・保存中の編集の再マージ・相手の変更後のUndo、canonicalJsonによる比較、利用者別の下書き、権限/RLS・30日期限、AIの送信入口とPDF前処理を重点確認。全コード・全競合条件を網羅した監査ではない。
- G-101: 解析・照合のSDK例外本文がログに残る。修正前に再現テスト2件が失敗し、修正後に成功。外部APIなし。
- G-102: 比較CLIの送信条件がアプリの入口を迂回する。見本ハッシュと学習不使用の確認を追加。無料モデル固定・思考設定は変更なし。

## 納品判断に残ること

- 公開環境への今回の修正の反映と確認は未実施。依頼元が利用中のためqa:live・ログアウト・パスワード変更・既存案件の操作は行っていない。
- ローカルE2Eはフィクスチャを使う。実環境の認証・Storage・Realtime・メール到達の保証にはならない。
- Geminiの有料比較は課金設定の解決待ち。外部送信・費用発生なし。旧字体・手書き戸籍全般の精度は未確認。
- 見本A/Bの旧姓をまたぐ春子の人物統合は既知の課題。名前だけで自動統合する変更は行っていない。
- 比較CLIの予算上限自動停止は未実装。有料比較は承認済み3,000円枠を守る実行管理の準備後に行う。
- 壊れたlocalStorage下書きの形式検証は限定的。読込不能時の復旧UIと未保存変更を失わない扱いは追加検討が必要（今回の実環境での発生は未確認）。

今回のローカル確認だけで実戸籍を使う本番納品可とは判断しない。見本限定のレビューを継続し、課金・学習不使用の確認と公開環境の確認を別途完了させる。

## 再現と検証コマンド

- `pnpm exec vitest run lib/analysis/errorPrivacy.test.ts`: 修正前2件失敗、修正後2件成功。
- `pnpm exec vitest run lib/analysis/errorCategory.test.ts scripts/benchmark/dataPolicy.test.ts`: 案内の維持6件・送信条件4件。
- `pnpm typecheck` / `pnpm lint` / `pnpm test` / `pnpm e2e` / `env -u DATABASE_URL PG_BIN=/opt/homebrew/opt/postgresql@16/bin pnpm verify:db` / `pnpm build`。
- 実行ログは `/tmp/kakeizu-quality-*.log`、修正前の再現ログは `/tmp/kakeizu-privacy-before.log`（架空の検査文字列のみ）。一時ログは永続保存を保証しない。
- 一部の既存hookテストにReactのact警告がある。テスト失敗はないが、警告がないとは扱わない。
