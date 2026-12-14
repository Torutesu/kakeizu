# 引き継ぎ：公開して、実機で確かめて、触れる状態にする

**対象:** Codex（Computer Use を使って、ブラウザと管理画面を操作できるエージェント）
**作成:** 2026-09-29（2026-10-20 更新）　**ブランチ:** `claude/charming-dijkstra-rdoe0o`（最新コミットから続ける）

先に [AGENTS.md](../AGENTS.md) を読むこと（守ること・コマンド・構成）。

**2026-12-14 納品前の公開確認** 本番は codex/delivery-20261214 の edfc5fa。未採用のAI変更を含む作業ブランチと区別する。見本で再課金取消後にPDF・Excelの実出力を確認。人物24人・保存版数7。正式運用の保留点と再確認手順は[納品確認記録](./DELIVERY_2026-12-14.md)、利用者向けは[手引き](./CLIENT_GUIDE.pdf)。追加AI費用なし。

**2026-12-14 生年月日** AIの月の誤読を確認。説明と輪郭補正で生年月日は4/6→5/6、全体8/11、81.600秒、0.126860 USD。婚姻日の確定と総トークンが未達で未公開。本番191c65f、残枠0.358599 USD。[試験記録](./READING_MD_EVALUATION.md)。

**2026-12-14 同時試験** 高速版＋婚姻日補完は実資料4ページで7/11、91.574秒、0.127384 USD。条件未達で本番は191c65fのまま。氏名欄併記の届出日を要確認に戻す修正は未公開。承認枠残り0.612519 USD。[比較記録](./READING_MD_EVALUATION.md)。

**2026-12-14 公開** 通信改善 191c65f は本番Ready。Chrome見本24人・保存版数7。婚姻日を根拠原文から補う変更は別コミットで未公開。高速版の保存回答で届出日を3件要確認に残し、うち1件は前回の取りこぼしと日付が一致。確定値8/11、追加AI費用0。[記録](./READING_MD_EVALUATION.md)。

**2026-12-14** VercelのチームはPro有効、Fluid Compute有効を確認。契約変更なし。新規解析で計画後に同じ原本から読取を開始し、進捗照会で受信済み下書きの再転送を省く変更を追加。MD候補とJSON整形省略の比較は8/11、83.269秒、0.127104 USD。生年月日1件改善、婚姻日1件悪化で指示は未採用。承認枠残り0.739903 USD。[比較記録](./READING_MD_EVALUATION.md)。

**共通MD候補の実資料比較:** 4ページ11項目で現行8/11→候補9/11一致。ただし時間149.594→244.801秒、費用0.167148→0.173492 USD、総トークン17,271→17,657で条件未達のため不採用。未使用資料への追加送信と本番切替は行わない。追加費用0.173492 USD、承認枠残り0.867007 USD（未反映分も加算）。[条件と証跡](./READING_MD_EVALUATION.md)。下記「未検証」は共通MD作成時点の記録。

**共通の読取MD:** [KOSEKI_READING_RULES.md](./KOSEKI_READING_RULES.md) を指示の編集元として追加。`pnpm reading:generate` で生成し、読取コードは採用済みactiveだけを使用する。現行送信文はSHA-256で完全一致を検査し、未採用の候補は送信しない。出来事と日付の対応を重視する候補を用意したが、実資料での精度改善・汎化は未検証。追加の有料解析は行っていない。

**2026-12-11精度向上の追加試験:** 縦書き・数字転記の指示を変えた案は、同じ7ページで現行10/13→8/13一致、費用・時間も増えて不採用。6ページ時点で採用条件に到達不能となり、実行中の7ページ目を保存後に残りの送信を停止。本番はG-137を維持。追加0.299336 USD、反映待ちの費用も含め承認枠残り1.040499 USD。精度向上は未達。[条件・結果・限界](./READING_ACCURACY_TRIAL.md)。

**2026-12-11速度・費用の最適化:** G-137を `7ee06ec` で公開。538ユニット・55 E2Eほか全検査成功、Chrome見本24人・保存版数7を確認。新規ページ計画だけ回答のキーを短くし、原文・関係・判読不能を保持して従来形式へ戻す。同じ10ページで15/19一致を維持、リクエスト時間合計約13%減・API費用約12%減。2項目改善・2項目悪化のため、精度向上とは扱わない。旧ジョブ・キャッシュ・人物IDを維持。詳細と公開状態は [READING_OPTIMIZATION.md](./READING_OPTIMIZATION.md)。

**2026-12-11モデル使い分けの比較:** Hydrogenを同じ10ページで各1回比較し、11/19一致・0.289833 USD・378.019秒。Carbonの15/19・0.462728 USD・392.895秒に対して精度が下がったため切替不採用。判読不能だけ／確認事項ありでCarbonへ昇格する案も、保存済み出力の再構成では費用・時間が増えた。本番は変更せず、用途別の方針と未検証領域を [MODEL_ROUTING.md](./MODEL_ROUTING.md) に記録。

**2026-12-08最新の実読取改善:** G-135〜G-136を `85cd58a` で公開。532ユニット・55 E2Eほか全検査成功、Chrome見本24人・保存版数7を再確認。訂正済みの同じ10ページ19項目で現行12件→採用案15件一致、取得済みトークン約52%減。新規ジョブに限りGemini 4 Carbonの低思考と、罫線を検出した場合の下段拡大を採用する。二重記載整理の1件と実読取の純増2件を区別。旧3/7・3/6は正解/評価の誤りがあり撤回。既存ジョブ・成功キャッシュ・先方案件は維持。詳細と公開状態は [改善記録](./HOBBY_IMPROVEMENTS.md) の末尾。

**2026-12-08実読取の追加比較:** 画像の地紋補助・高解像度の重なり付き領域・出力上限を比較。8,192上限は固定6ページ中3ページ未完了で不採用。拡大方式も難読ページの時間切れと追加項目でのコスト増があり、本番既定は変更していない。旧固定7日付のうち2件に正解の再判読が必要なため、以前の3/7を確定した正答率として再利用しない。元の採点を保存し、訂正候補は別に記録。[詳細](./HOBBY_IMPROVEMENTS.md)。

**2026-12-08日付補完:** G-134を `dc3c15e` で公開。日付原文と西暦を別書類から混ぜて補完する不具合を修正し、異なる原文も照合用に残す。架空データで再現・検証。保存済み76ページの日付変更0件、読取正答率の向上を実証したものではない。追加AI費用0。522ユニット・55 E2Eほか全検査成功、Chrome見本24人・保存版数7を確認。[詳細](./HOBBY_IMPROVEMENTS.md)。

**2026-12-08人物同定:** G-133を `acc30d6` で公開。氏名不完全・複数候補での曖昧な自動統合を保留する。保存済み76ページの再集約で4人分を別候補として保持、参照切れ0。原本に対する正答率の改善は未測定。追加AI費用0。516ユニット・55 E2Eほか全検査成功、Chrome見本24人・保存版数7を確認。[詳細](./HOBBY_IMPROVEMENTS.md)。

**2026-12-08時間短縮・トークン削減:** G-130〜G-132を `fabbc78` で公開。新規は残枠に余裕があれば2ページ並行、時間切れページだけ罫線で再読取する。通常成功・旧ジョブ・成功キャッシュは維持。511ユニット・55 E2Eほか全検査成功。同一6ページの再構成で再読取部分の取得済みトークン約45%減、固定7項目は3/7のままで精度向上は未達。出来事形式は不採用。費用・公開識別子・測定の限界は [改善記録](./HOBBY_IMPROVEMENTS.md) を参照。

**2026-12-08項目別照合:** G-127〜G-129を `b4e91d3` で公開。人物詳細から原本を拡大し、範囲を指定して氏名・生没年月日・続柄だけを再読取できる。候補は出典・範囲付きで保存し、現在値を自動で変えない。480ユニット・55 E2Eほか全検査成功。Chromeの見本で実AI応答・保存版数7・再読込後の記録保持を確認。全ページ範囲の実資料比較は1/7で改善せず、不採用。精度の限界と費用は [改善記録](./HOBBY_IMPROVEMENTS.md) を参照。

**2026-12-08汎用改善:** G-121〜G-126を `4aa32cc` で公開。判読不能・不正日付の確定防止、要確認の保持、料金・認証エラーでの停止、失敗を除外しない評価を追加。459ユニット・54 E2Eほか全検査成功。元のChromeで見本24人・版数6の保存を確認。指定32通76ページの比較と限界は [改善記録](./HOBBY_IMPROVEMENTS.md) を参照。共通指示の変更と縦分割の既定化は不採用。

**Hobby内の改善:** G-119で難読ページの一度だけの4分割、G-120で原本・根拠の比較と手動統合後の重複復活防止を追加。モデル・思考・送信条件・プランは変更なし。最新の検証・公開状態は [Hobby内の改善記録](./HOBBY_IMPROVEMENTS.md)。

**下書き優先の最新状態:** 完成図を入力にせず、ページに書かれた人物・関係・日付の原文から先に下書きを作るG-116〜G-118を公開済み（アプリ `31c59f3`）。見本B全3ページとA追加、途中表示、原本・根拠表示、再読み込み後の保存をChromeで確認。型/lint/426ユニット/54 E2E/DB/build成功。難読実資料の260秒タイムアウトと、ページをまたぐ重複候補の照合は残る。詳細は [下書き優先の記録](./DRAFT_FIRST.md)。モデル・思考・学習不使用条件・先方の案件は変更していない。

**2026-12-04下書き改善:** 多数ファイルの先行保存・部分失敗からの再開・結果キャッシュ・日付不一致の要確認を追加（G-112〜G-115）。0018・0019を既存kakeizuへ適用し、`1e22e1f`を公開済み。現行VercelはHobbyで300秒上限。プランは変更せず、長い解析は領域単位で再開する。公開と検証の最新状態は [下書き生成の記録](./DRAFT_PIPELINE_2026-12-04.md) を参照。先方の案件・モデル・思考設定は変更しない。

**2026-12-04本番化:** 利用者の明示依頼で、保持は許容・学習不使用を必須にしたGemini 4 Carbonの本番経路を追加（G-110）。AI_SAMPLE_ONLY=falseへ切り替え、OpenRouter→Google Vertexだけを許可。他社への代替送信なし。実データは作業中に送らず、先方の案件も開かない。詳細・検証範囲は [本番化記録](./PRODUCTION_AI_2026-12-04.md) を参照。以下の過去の「見本限定を維持」は、この最新依頼で更新された。qa:live・ログアウト・パスワード変更は禁止のまま。

**2026-12-04仕上げ:** G-105〜G-109を `1d8e348` まで公開済み。全検査成功。Chromeで見本A→Bの取り込み、16人・7家族・春子1人、再読み込みの保存維持、PDF全5ページ（233,362バイト）を確認。確認用案件をデモ用に保持。詳細は [仕上げ記録](./DEMO_FINISH_2026-12-04.md)。先方の案件は開かず、既存重複の自動修正は行わない。

**2026-12-04追記:** OpenRouter経由でGemini 4 Carbonを同梱見本だけに使う経路を追加（G-103）。思考の深さは未指定、他社へのフォールバックなし。結果と費用の区別は [見本確認記録](./OPENROUTER_DEMO_2026-12-04.md) を参照。

**2026-12-03追記:** 納品前のローカル品質確認でG-101（AI例外本文のログ残留）・G-102（比較CLIの送信条件迂回）を修正。公開環境への反映は未実施。結果と未確認事項は [納品前の品質確認](./DELIVERY_QUALITY_2026-12-03.md) を参照。既存確認用案件は利用者の指示で保持する。

**2026-11-18追記:** 見本Bが回答上限で解析失敗するG-99を `8dbea95` で修正し公開済み。ChromeでA→Bの取り込みと再読み込み後の保存を確認。モデル・思考設定・見本限定は変更なし。結果と既知の姓の統合課題は [見本Bの修正記録](./SAMPLE_B_FIX_2026-11-18.md) を参照。

**いま頼んでいるのは下の「今回の作業」。**確認用の環境は既にあるので、作り直さずに最新へ更新する。
「作業の手順」（手順1〜6）は新しく作るときの手順で、今回は必要な箇所だけ参照する。

### Codex への依頼文（コピペ用）

```
このリポジトリ（https://github.com/Torutesu/kakeizu）の作業を引き継いでください。
ブランチは claude/charming-dijkstra-rdoe0o（main ではない）。最新を取得してから始める。

最初に AGENTS.md と docs/HANDOFF.md を読み、HANDOFF の「今回の作業」を A から順に進めてください。
ブラウザと管理画面（Supabase・Vercel）の操作は Computer Use で行ってよい。

- 支払い情報の入力・プランの変更・利用規約への同意・2段階認証・CAPTCHA・メールの確認コードは、
  その画面で止まって私に代わってください（入力しない）
- 鍵やトークンは管理画面から .env.qa.local に直接貼る。チャット・コミット・ログ・報告の画面写しに出さない
- 本物の戸籍は使わない。見本（e2e/live/fixtures/koseki-sample/、架空の甲野家）だけを使う
- モデル・思考の深さの既定は変えない
- 確認を弱めて通さない。落ちたら、アプリの不具合か確認手順の誤りかを見極めて直す
- アプリを直したら typecheck / lint / test / e2e / verify:db / build をすべて通してから、
  日本語で理由を書いてコミットし、同じブランチに push する
- 終わったら HANDOFF の「今回の作業」F の形式で報告する
```

---

## ゴール

**依頼者（開発者本人）が、ブラウザで実際に触れる URL を手にしている状態。**その手前で、
自動の実機確認（`pnpm qa:live`、32件）を本物の環境で通し、落ちた項目を直してある。

完了の条件（すべて満たすこと）:

- [ ] 公開した URL の `/api/health` が `supabaseConfigured: true` / `noTrainingConfirmed: true` /
      `realtimeEnabled: true` / `region: "hnd1"`
- [ ] `pnpm qa:live` が**失敗0件**。skip が残る場合は、その理由（足りない環境変数など）を報告に書く
- [ ] [HANDS_ON_TEST.md](./HANDS_ON_TEST.md) を、ブラウザ2つで通しで実施し、結果を記録した
- [ ] 見つけた不具合を直し、push した（typecheck / lint / test / e2e / verify:db / build がすべて通る状態で）
- [ ] [QA_CHECKLIST.md](./QA_CHECKLIST.md) 末尾の「結果の記録」に1行追加した
- [ ] 依頼者に「URL・テスト用アカウントのメールアドレス・結果の要約・残った課題」を渡した
- [ ] 構築に使ったトークン（Supabase アクセストークン・Vercel トークン）を失効させるよう依頼者に伝えた

---

## いまの状態（ここまでで済んでいること）

**2026-10-20 時点**

- 要件定義書 v1.2 の全項目を実装済み（対応表: [ACCEPTANCE_CHECKLIST.md](./ACCEPTANCE_CHECKLIST.md)）
- 自動の確認はすべて通る: ユニット344件 / E2E 52件 / RLS 30件 / 型・lint・ビルド
- **確認用の公開環境:** https://kakeizu-five.vercel.app（東京 hnd1・Realtime 有効）。
  **見本限定（`AI_SAMPLE_ONLY=true`）**で、同梱の見本（全バイトのハッシュで照合）以外はAIへ送らない。
  無料の Gemini キーのため `noTrainingConfirmed: false`。**本物の戸籍は入れない**
- **2026-10-20: G-79〜G-91を公開環境へ反映済み。**0015〜0017適用、B-4の4検査一致、RealtimeのAllow public access OFF、Google無効を確認。
- 最新アプリ `bfce420` で **qa:live 32/32成功、失敗0・skip 0・再試行0（11.8分）**。
- Dia通常＋シークレットで在席・下書き・取消・別人物の編集・Undo・オフライン復帰・見本取り込み・出力を確認。ダブルクリック起動は確証を得られず編集ボタンで実施したため、全手順無条件合格とは扱わない。
- 読み取りは氏名誤り1件＋続柄表記差2件。既存の公開環境のモデル上書き `gemini-3-flash-preview` は変更していない。
- 更新手順の例外・試験の詳細: [2026-10-20の記録](./HANDS_ON_RESULT_2026-10-20.md)。CycleX2.0は未操作。依頼者の承認でai-concentrate-outcomes-qaを一時停止し、既存kakeizuを再開した。
- その後の調査で3件を直した（INTERNAL_SPEC G-92〜G-94。**公開環境には未反映**）:
  続柄の定義と正解表（原本の【続柄】欄は春子「長女」・義太郎「長男」で、正解表のほうが原本と違っていた）、
  押すたびに世代の帯がキャンバスを押し出す不具合（横のドラッグが80pxずれ、カードの左寄りではダブルクリックが届かない）、
  手ぶれでドラッグ扱いになる不具合。春子の姓「乙野」はAIの読みで、名寄せと合わせた設計が要るため見送った。
  モデルの違いは `AI_SAMPLE_ONLY=true` のときコードで `gemini-3-flash-preview` に固定しているためで、変更していない

- **2026-11-03: 依頼元の確認で、婚姻日が家系図の中に出ないと指摘があり、画面とPDFに出るようにした**
  （G-95。**公開環境は `d4da228` のままで未反映**。アプリだけの変更で、マイグレーションは無い）

- **2026-11-05: 依頼元の確認から2件を直した（公開環境には未反映）。**G-97: 子のいない夫婦（見本Aの愛子と丙山健一）の
  婚姻日が読み取られなかった（指示を直した）。G-98: 家系図の日付を元号と西暦の両方で出す（カードを高くした）

**残っていること**

- G-97・G-98 を公開環境へデプロイし、確かめる（依頼元が確認用の管理者・作業者を使っている最中。ログアウト・qa:live はしない）:
  見本Aを新しい確認用案件に取り込み、愛子と丙山健一が夫婦になって「婚姻 昭和60年4月1日（1985-04-01）」が出るか（AIの読み取り）、
  カードの生没年月日が元号と西暦の2行で出るか、PDFも同じか
- G-95 を公開環境へデプロイし、家系図とPDFの夫婦の線の下に婚姻日が出ることを確かめる
  （依頼元が使っている最中なので、同じ利用者での qa:live は流さない。確認は確認用のアカウントで）
- G-92〜G-94 を公開環境へ反映し、確かめる: 見本の続柄が原本どおり（春子「長女」・義太郎「長男」）になるか、
  人の操作でカードの左寄りをダブルクリックして編集が開くか、横にドラッグして離した位置に置かれるか
  （同じ利用者で qa:live を同時に流さない）
- 見本の読み取り差分を踏まえたモデル選定（モデル・思考の深さは今回変更なし）
- 本番化: Vercel・SupabaseのPro化、課金済みGeminiキーと `AI_NO_TRAINING_CONFIRMED=true`、`AI_SAMPLE_ONLY` を外す判断、独自ドメインとSMTP（招待メール到達・初回登録・再設定の確認）
- 依頼者の判断待ち: 実データのベンチマーク、要件定義書v1.3、費用説明書の相談事項
- 今回発行した構築用Supabase/Vercelトークンの失効

### 今回の作業：既存の確認用環境を最新にして、実機で確かめる（2026-10-20）

確認用の環境（https://kakeizu-five.vercel.app と、その Supabase プロジェクト）は既にある。
2026-10-20 時点で `/api/health` の `realtimeEnabled` が null（DBにつながっていない）。
Supabase の無料枠が使われない期間に止まったものと見ている。これを戻し、G-79〜G-91 を反映して確かめる。

**順序を守ること。**DB（0015〜0017）→ Realtime の設定 → アプリのデプロイ、の順。
アプリが先だと、private チャンネルの購読が拒まれて同時編集の配信が止まる（保存はできるため気づきにくい）。

#### A. 手元の準備（ターミナル）

```bash
git fetch origin claude/charming-dijkstra-rdoe0o && git checkout claude/charming-dijkstra-rdoe0o
git pull origin claude/charming-dijkstra-rdoe0o
pnpm install --frozen-lockfile
cp .env.qa.example .env.qa.local     # 値は B・C の途中で、管理画面から貼って埋める
```

#### B. Supabase（Computer Use）

1. https://supabase.com/dashboard で確認用のプロジェクト（既定の名前 `kakeizu`）を開く
   - 「Paused」なら **Restore project** を押し、状態が Healthy になるまで待つ（数分）
   - Restore が出ない・できない（長く止まっていた場合など）なら、**作り直さずに止めて報告する**
     （作り直すとテスト用の利用者・案件も作り直しになる。どうするかは依頼者が決める）
   - Pro にするかどうかは依頼者が決める。確認だけなら無料枠のままでよい（支払い画面は依頼者に代わる）
2. Project Settings → API の `Project URL`・`anon`・`service_role` を `.env.qa.local` の
   `SUPABASE_URL`・`SUPABASE_ANON_KEY`・`SUPABASE_SERVICE_ROLE_KEY` に貼る。
   Account → Access Tokens でトークンを発行し `SUPABASE_ACCESS_TOKEN` に貼る（有効期限は最短）
3. **SQL Editor で、次の3つを番号順に1つずつ実行する。**ファイルの中身をまるごと貼って Run。
   どれも何度流しても壊れない作り（`create or replace` / `drop ... if exists`）なので、
   途中で失敗したら、直してからそのファイルを最初から流し直してよい
   - `supabase/migrations/0015_immutable_columns.sql`
   - `supabase/migrations/0016_fixed_rate_limits.sql`
   - `supabase/migrations/0017_realtime_private_channels.sql`
   - 0014 より前が未適用の様子（関数やテーブルが無いという誤り）なら、止めて報告する
4. **適用できたかを SQL Editor で確かめる。**期待と違えば先へ進まない
   ```sql
   -- 3行（guard_project_columns / guard_tree_revision_columns / guard_koseki_file_columns）
   select tgname from pg_trigger where tgname like 'guard_%' order by tgname;
   -- 1行: 10 | 3600
   select * from public.rate_limit_config('invitation');
   -- 2行（project members can send realtime / project viewers can receive realtime）
   select policyname from pg_policies where schemaname = 'realtime' and tablename = 'messages' order by policyname;
   -- true（他の人の保存を配信する設定）
   select public.realtime_enabled_for_trees();
   ```
   最後が false なら、Database → Publications の `supabase_realtime` で `tree_revisions` を有効にする
5. **Realtime の設定で「Allow public access」を切る**（画面の場所は Realtime → Settings、
   または Project Settings → Realtime。見つからなければ画面の写しを添えて報告）
6. Authentication → Sign In / Providers で Google が無効であることを確かめる

#### C. Vercel（ターミナル＋Computer Use）

1. Vercel の Account Settings → Tokens でトークンを発行し（有効期限は最短）、`.env.qa.local` の `VERCEL_TOKEN` に貼る。
   `GEMINI_API_KEY` は依頼者から受け取るか、いま Vercel に入っている値を Project Settings → Environment Variables から写す
2. デプロイする。provision は既存のプロジェクトを再利用し、スキーマには触らず、
   環境変数を設定して**手元のこのブランチを**本番へデプロイする
   ```bash
   set -a; . ./.env.qa.local; set +a
   pnpm provision
   ```
   - `AI_SAMPLE_ONLY` は毎回この値で上書きされる。`.env.qa.local` で true のままにしておく（空だと false になり見本限定が外れる）
   - Vercel の Production Branch は `main` のまま。**main へのマージ・push はしない**（main はこのブランチより古い）
3. `https://<本番URL>/api/health` を開き、`supabaseConfigured: true` / `realtimeEnabled: true` / `region: "hnd1"` を確かめる。
   見本限定のままなら `noTrainingConfirmed: false` でよい（完了の条件のうち、この1項目だけは依頼者が課金済みのキーを用意するまで満たせない）
4. Project Settings → Deployment Protection で本番が公開になっていること（保護が有効だと401）

#### D. 実機確認（ターミナル）

```bash
set -a; . ./.env.qa.local; set +a
pnpm qa:accounts     # 既にいる利用者は飛ばす。パスワードは書き換えない
pnpm qa:live         # 32件。読み取りを含むので10分前後
```

今回特に見るところ（G-87 の private チャンネルが本物の環境で動くか）:
4-2〜4-5（編集中の表示・入力中の反映）、4-9（ほぼ同時の保存）、他の人の保存の反映。
ここが落ちて、トレースで購読が拒まれている（`CHANNEL_ERROR` など）なら、B-3〜B-5 の順序と適用を見直す。
落ちたときの進め方は「手順4」のとおり（確認を弱めて通さない）。

#### E. 人の目で触る（Computer Use）

[HANDS_ON_TEST.md](./HANDS_ON_TEST.md) を、通常のウィンドウ（管理者）とシークレットウィンドウ（作業者）の2つで通す。
在席表示と、相手が入力中の値がその場で見えること（private チャンネルの確認）を必ず含める。

#### F. 仕上げと報告

1. 見つけた不具合を直して push（「手順6」のとおり。INTERNAL_SPEC は **G-92** から追記）
2. `docs/QA_CHECKLIST.md` の「結果の記録」に1行追加し、このファイルの「いまの状態」を書き換える
3. `.env.qa.local` を消す
4. 依頼者に報告する

```
■ URL: https://...
■ /api/health: supabaseConfigured / realtimeEnabled / region / noTrainingConfirmed の値
■ マイグレーション: 0015〜0017 の適用と B-4 の確認結果（「Allow public access」を切ったか）
■ 自動の実機確認: 32件中 成功N / 失敗0 / skip M（skip の理由）
■ 人の目での確認: HANDS_ON_TEST の結果（在席・入力中の反映が届いたか、見本の読み取りで正解と違った箇所 N件）
■ 直した不具合: …（コミット）
■ 残った課題・依頼者の判断が要ること: …
■ お願い: SUPABASE_ACCESS_TOKEN と VERCEL_TOKEN を失効させてください
```

### 次の作業：依頼元に触ってもらう前の準備（2026-10-20 夜）

**追記:** `d4da228` を既存公開環境へデプロイ済み（`dpl_EX2N5N9Nfgv2oPZJ6DfSBv1fXH71`）。
18:48の通し再実行は32成功・0失敗・0skip。その後Diaで左寄りのダブルクリック・横ドラッグ、
見本A/B取り込みと春子「長女」・義太郎「長男」を確認済み。今回の10案件と見本ファイル8個は依頼者の承認後に削除済み（以前からある37案件のIDはすべて維持）。
見本Bは初回のJSON解析失敗から再解析で成功したが、次郎の没年月日の誤読と春子の重複が残る。
画面・操作感のレビューとして渡し、AI結果は全件原文照合が必要。今回の直接指示によりアカウントは新設していない。
詳細と再開箇所は [準備結果](./CLIENT_PREPARATION_2026-10-20.md) を読むこと。

依頼元に、挙動と画面のイメージを確かめてもらう。案内は Google ドキュメント
「家系図システム 動作確認のお願い（見本版）」（`1gyCnr0a0ZuV5kMVwuD_3F3XBANJvx8xnMvcqJznMamo`）。
見本のPDF（A・B）は依頼者がこの案内に添えて送る。渡す前に次を済ませる。

1. **G-92〜G-94 を公開環境へデプロイする。**今回はアプリだけの変更で、マイグレーションは無い。
   前回（`HANDS_ON_RESULT_2026-10-20.md`）と同じ方法で、このブランチの最新を既存の Vercel プロジェクトへ。
   見本限定（`AI_SAMPLE_ONLY=true`）は外さない。デプロイ前の公開版（`bfce420`）は、カードの左寄りの
   ダブルクリックで編集が開かず、横のドラッグが80pxずれるため、**そのまま依頼元に渡さない**
2. `/api/health` を確かめ、手で次を見る（同じ利用者で qa:live を同時に流さない）
   - カードの**左寄り**をダブルクリックして編集が開く。押した瞬間に家系図が左右に動かない
   - カードを横にドラッグして、離した位置に置かれる
   - 新しい案件に見本 A・B を取り込み、春子の続柄が「長女」、義太郎が「長男」になるか（G-92。AIの読みなので、違っても記録だけする）
3. `pnpm qa:live` を通しで流す（32件）。終わったら、qa:live と手での確認で作った案件を一覧で確かめ、
   **消してよいか依頼者に聞いてから**整理する（依頼元の管理者には事務所の全案件が見えるため）
4. **依頼元専用のアカウントを2つ作る**（依頼者の決定。確認用のアカウントは渡さない）。
   確認用のアカウントを渡すと、qa:live のログアウト試験（画面のログアウトは同じ利用者のセッションを
   すべて切る）で依頼元がログアウトされ、以後の実機確認も流せなくなるため。
   - 管理者用 `selectdev111+kakeizu-kanri@gmail.com`、作業者用 `selectdev111+kakeizu-sagyo@gmail.com`
     （依頼者の Gmail の別名。再設定などのメールは依頼者に届く）
   - パスワードは依頼者から渡されるファイルの `CLIENT_*` の行を `.env.qa.local` に足して使う。
     チャット・報告・コミットに書かない
   - 作り方: 確認用の管理者（`LIVE_ADMIN_*`）で招待の行を作るため、`qa:accounts` の作業者・閲覧者の枠を借りる
     ```bash
     set -a; . ./.env.qa.local; set +a
     LIVE_WORKER_EMAIL="$CLIENT_WORKER_EMAIL" LIVE_WORKER_PASSWORD="$CLIENT_WORKER_PASSWORD" \
     LIVE_VIEWER_EMAIL="$CLIENT_ADMIN_EMAIL" LIVE_VIEWER_PASSWORD="$CLIENT_ADMIN_PASSWORD" \
     pnpm qa:accounts
     ```
     そのあと確認用の管理者でログインし、「メンバー管理」で `kakeizu-kanri` の役割を**管理者**に変える
     （招待メールが届かない環境のため、閲覧者として作ってから上げる。事務所は1つだけで、依頼元も確認用の事務所に入る）
   - 確認用の管理者のパスワードが分からなければ、確認用環境に限り、Supabase の管理API
     （`PUT /auth/v1/admin/users/{id}`、service_role）で新しい値にして `.env.qa.local` にだけ書く
   - 作った2つでログインできること、`kakeizu-kanri` が管理者・`kakeizu-sagyo` が作業者であることを確かめる
   - 依頼元が触っている間は qa:live を流さない（依頼元の管理者には事務所の全案件が見え、試験の案件が増えるため）
5. 依頼者に報告する: デプロイの版、2の結果、qa:live の結果、整理した案件。
   qa:live は依頼元に渡す**前**に終えておく

### 決まっていること（変えないこと）

| 事項 | 決定 | 理由 |
|---|---|---|
| ホスティング | Vercel Pro ＋ Supabase Pro、どちらも東京 | Hobby は商用不可。Supabase Free は停止・バックアップ無し（[DEPLOY.md](./DEPLOY.md)「構成と費用」） |
| サーバーの場所 | `vercel.json` の `regions: ["hnd1"]` | DB（東京）と揃える |
| 読み取りAI | Gemini 3.1 Pro の1社。照合は `ANALYSIS_ENSEMBLE=true` のときだけ | 費用（[MODEL_RESEARCH.md](./MODEL_RESEARCH.md)） |
| 思考の深さ・軽量モデル | 既定は変えない | 精度への影響が未測定。実データのベンチマークで決める（下の「やらないこと」） |
| Jev（TypeSafe AI） | 使わない | 画像を読めず自由な値を返せない。データの扱いが未確認 |

---

## 作業の手順

### 手順1. アカウントと鍵（Computer Use・**人の操作が要る箇所あり**）

依頼者のブラウザで作業する。**次は必ず依頼者本人に代わってもらうこと**（エージェントは入力しない）:
支払い情報（カード）の入力、利用規約への同意、2段階認証・CAPTCHA、メールに届く確認コード。

| サービス | やること | 手順書 |
|---|---|---|
| Vercel | Pro にする（**確認だけなら Pro の無料トライアル14日で可**）。個人アカウントのままでよい。トークンを発行（有効期限は最短） | [KEYS_SETUP.md](./KEYS_SETUP.md) 2 |
| Supabase | 組織を Pro にする（**確認だけなら Free で可。その場合 `ALLOW_FREE_PLAN=true`**）。アクセストークンを発行 | KEYS_SETUP 1 |
| Google AI Studio | Gemini の API キーを発行し、**そのプロジェクトに課金を有効にする**（無料枠のキーは入力が学習に使われうる） | KEYS_SETUP 3 |

**本物の戸籍は、Free の確認用環境には入れない。**確認は同梱の見本（架空の甲野家）で行う。

取得した値は**環境変数として渡す**（チャット・コミット・ログに書かない）:

```
SUPABASE_ACCESS_TOKEN / VERCEL_TOKEN / GEMINI_API_KEY
AI_NO_TRAINING_CONFIRMED=true
ALLOW_FREE_PLAN=true            # 無料枠で確認用の環境を作る場合のみ
# 別のチームに置く場合のみ: VERCEL_TEAM_ID
```

招待メールの送信元（SMTP）は**確認用の環境では不要**（手順3でメールを経由せずに利用者を作る）。
本番公開の前には必要（独自ドメインが要る。[DEPLOY.md](./DEPLOY.md)「招待メールの送信元」）。

### 手順2. 構築（`pnpm provision`）

```bash
pnpm install --frozen-lockfile
pnpm provision
```

Supabase のプロジェクト作成 → スキーマ適用 → Vercel へ本番デプロイ → 認証URLの設定 → 疎通確認まで行う。
途中で失敗しても再実行すれば続きから進む。出力された**本番URL**を控える。

続けて Supabase の管理画面（Computer Use）で:

1. **Database → Replication で `tree_revisions` の配信を有効にする**（無効でも保存は動くため、
   「他の人の変更が入ってこない」形でしか現れない）
2. **Authentication → Providers で Google が無効**であることを確認
3. Settings → API で `Project URL`・`anon`・`service_role` を確認（手順3・4で使う。表示・記録はしない）
4. Vercel の Project Settings → Deployment Protection で、本番が公開になっていることを確認
   （保護が有効だと `/api/health` が401になる）

`https://<本番URL>/api/health` が完了の条件の4項目を満たすまで直す。
環境変数を変えたら Vercel で **Redeploy** が要る。

### 手順3. テスト用の利用者を作る（`pnpm qa:accounts`）

利用者のメールアドレスとパスワードは依頼者に決めてもらい、環境変数で受け取る。

```bash
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_ANON_KEY=... SUPABASE_SERVICE_ROLE_KEY=... \
LIVE_ADMIN_EMAIL=... LIVE_ADMIN_PASSWORD=... \
LIVE_WORKER_EMAIL=... LIVE_WORKER_PASSWORD=... \
LIVE_VIEWER_EMAIL=... LIVE_VIEWER_PASSWORD=... \
pnpm qa:accounts
```

管理者（最初の1人）→ 組織 → 作業者・閲覧者（招待の行を作ってから利用者を作る）の順に作る。
招待制の検査はそのまま通る。**このスクリプトは本物の Supabase ではまだ流れていない**
（見せかけの API でだけ流れを確かめた）。失敗したら、エラーの内容に合わせて直す。

> 公開直後に組織が無い間は、誰でも最初の1人として登録できてしまう。**手順2のあとすぐに流すこと。**

### 手順4. 実機確認を自動で流す（`pnpm qa:live`）

```bash
LIVE_BASE_URL=https://<本番URL> \
LIVE_ADMIN_EMAIL=... LIVE_ADMIN_PASSWORD=... \
LIVE_WORKER_EMAIL=... LIVE_WORKER_PASSWORD=... \
LIVE_VIEWER_EMAIL=... LIVE_VIEWER_PASSWORD=... LIVE_PROJECT_ID=<閲覧者を割り当てた案件のid> \
SUPABASE_URL=https://<ref>.supabase.co SUPABASE_SERVICE_ROLE_KEY=... \
pnpm qa:live
```

- 案件は既定で**その場で作り**、作業者・閲覧者を担当に割り当てる（既定は「担当案件のみ」のため）
- 取り込みは同梱の見本 `e2e/live/fixtures/koseki-sample/` を使う（読み取りに1〜2分かかる）
- 7-3（閲覧のみ）は `LIVE_PROJECT_ID` が要る。管理者で案件を1つ作り、閲覧者を割り当ててそのidを渡す
- 結果は `playwright-report-live/`（失敗時はトレース・動画つき）

**落ちたときの進め方:**

1. トレース（`npx playwright show-trace <zip>`）で、画面で何が起きたかを見る
2. **アプリの不具合か、確認手順の誤りか**を見極める。手順の誤り（目印の取り違え・待ち方）は
   `e2e/live/` を直す。アプリの不具合はアプリを直し、可能なら `pnpm test` / `pnpm e2e` に再発防止を足す
3. **確認を弱めて通さない**（期待値を緩める・skip にする・待ち時間を延ばすだけ、は不可。
   待ち時間は原因が「本当に遅い」と分かったときだけ）
4. 直したら、関係するテストをもう一度流す。最後に全32件を通しで流す

特に落ちやすいと見ている箇所:

| 箇所 | 見るところ |
|---|---|
| 4-2〜4-5（編集中の表示・入力中の反映） | Realtime の配信・在席が届いているか（手順2-1） |
| 4-9（別々の人物をほぼ同時に直す） | `andSave` が版数（`data-save-version`）の前進を待てているか |
| 3-5〜3-8（保管期間）・6章（出力） | 下ごしらえで見本を画面から取り込む（`uploadSample`）。AIの鍵と読み取り時間に左右される |
| 2-4（3枚を1回で読む） | 読み取りの待ち時間（最大4分）と、AIの鍵・`AI_NO_TRAINING_CONFIRMED` |
| 5-7（ログアウトで端末から消える） | 保存の送信（PATCH）だけを止める経路が、実際の保存の URL と合っているか |

### 手順5. 人の目で触る（Computer Use・[HANDS_ON_TEST.md](./HANDS_ON_TEST.md)）

通常のウィンドウ（管理者）とシークレットウィンドウ（作業者）の2つで、手順書を上から通す。
見本の戸籍の**正解の表**と読み取り結果を突き合わせ、**違った箇所の数**を記録する
（モデルを選ぶときの材料になる）。画面の写しを残す。

### 手順6. 仕上げと報告

1. 直した内容をコミット（日本語・理由を書く）して push
2. `docs/QA_CHECKLIST.md` の「結果の記録」に1行追加（日付・環境URL・qa:live の結果・手で見た結果）
3. `docs/INTERNAL_SPEC.md` に、見つけた不具合を G-92 から追記（何が起きたか・原因・どう直したか）
4. 依頼者に報告（下の形式）

```
■ URL: https://...
■ テスト用アカウント: 管理者 xxx@..., 作業者 yyy@..., 閲覧者 zzz@...（パスワードは環境変数のとおり）
■ 自動の実機確認: 32件中 成功N / 失敗0 / skip M（skip の理由）
■ 人の目での確認: HANDS_ON_TEST の結果（見本の読み取りで正解と違った箇所 N件、内訳）
■ 直した不具合: …（コミット）
■ 残った課題: …
■ お願い: SUPABASE_ACCESS_TOKEN と VERCEL_TOKEN を失効させてください
```

---

## やらないこと（依頼者の判断が要る・範囲外）

- **既定のモデル・思考の深さを変えない。**変えるのは実データ（依頼元の本物の戸籍）での
  ベンチマークの結果を見てから（`pnpm benchmark`、[BENCHMARK_GUIDE.md](./BENCHMARK_GUIDE.md)）。
  本物の戸籍は確認用の環境に入れない
- 要件定義書（Google ドキュメント）の改訂。v1.3 で直す予定の点: 6章「複数モデルによる照合」を選択式に
- 依頼元への確認事項（v1.2 付記の3点：同時編集の上書き・30日の起点・保管場所の切り分け、
  費用説明書の契約名義・月の件数）
- 本番公開（Pro への切り替え・独自ドメイン・SMTP）。確認用の環境での結果を依頼者が見てから

## 参考：依頼者向けに作った文書（Google ドキュメント）

| 文書 | id |
|---|---|
| 要件定義書 v1.2 | `1yL8vjG_XUsKqEwK2iibnBHmTiZOTAAvXkRpP-zL0SSc` |
| 運用費用（実費）のご説明（改訂版） | `1WGjbpwQx8xtpiRcoGdZAePda2jc8hUnL3pSsawcEHj0` |
| 動作確認のお願い（見本版）。依頼元に触ってもらうための案内 | `1gyCnr0a0ZuV5kMVwuD_3F3XBANJvx8xnMvcqJznMamo` |
