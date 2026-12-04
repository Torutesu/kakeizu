# AIデータ利用ポリシー（学習に使わせないためのルール）

戸籍は極めて機微な個人情報です。解析のためにAIプロバイダへ送信する以上、
**入力データがモデルの学習に使われない**ことを、運用の心がけではなく
**動く仕掛け**として担保します。

## ルールの全体像

| 層 | 何をするか | 破られた場合 |
|---|---|---|
| 1. コードでの担保 | 設定できるものはコードで固定（OpenAIの応答非保存） | デプロイに含まれるため常に有効 |
| 2. 確認フラグの必須化 | 本番では `AI_NO_TRAINING_CONFIRMED=true` が無いと**解析を実行しない** | 未設定なら機微情報を送る前にエラーで停止 |
| 3. 契約・設定の確認 | 各社ごとの要件（下表）を満たす | 人が確認し、フラグを立てることで表明する |

つまり **「確認していないなら送らない」** が既定動作です。フラグを立てる行為が、
下表を満たしたという表明になります。

## プロバイダ別の要件

### Google Gemini（既定プロバイダ）

- **要件**: 課金が有効な**有料APIキー**を使うこと
- **理由**: 無料枠（AI Studioの無償利用）は、入力がサービス品質の改善に利用され得ます
- **設定**: Google Cloud / AI Studio でプロジェクトに請求先を紐付け、有料ティアのキーを発行して `GEMINI_API_KEY` に設定する
- **注意**: 無料キーと有料キーは見た目で区別できません。**キーの発行元プロジェクトに課金が有効かを必ず確認**してください

### Anthropic Claude

- **要件**: 通常のAPI利用（APIの入出力はモデルの学習に使用されません）
- **設定**: Anthropic Console で発行したキーを `ANTHROPIC_API_KEY` に設定する
- **追加対策**: 保持期間そのものを短くしたい場合は、ゼロデータ保持（ZDR）の適用を申請できます

### OpenAI GPT

- **要件**: API経由の利用（既定で学習に使用されません）＋ 組織設定でデータ共有をオフのままにする
- **設定**: Platform で発行したキーを `OPENAI_API_KEY` に設定する
- **コード側の担保**: リクエストに `store: false` を指定し、**応答がOpenAI側に保存されないように**しています（`lib/analysis/providers/openai.ts`）

## 本番での設定手順

1. 上記のうち、**使うプロバイダの要件をすべて満たす**（有料キーの発行、組織設定の確認）
2. Vercelの環境変数に以下を追加する:

```
AI_NO_TRAINING_CONFIRMED=true
```

3. デプロイ後、`/api/health` の `noTrainingConfirmed` が `true` になっていることを確認する

未設定のまま解析しようとすると、次のエラーで**送信前に停止**します:

> AIプロバイダのデータ利用ポリシーが未確認のため解析を実行できません。

手元の開発サーバー（`pnpm dev`）だけは警告ログのみで続行します。テストデータでの検証を妨げないためです。
Vercel の Preview や、手元で本番ビルドを動かす場合は止めます（Preview も本番と同じDB・鍵に
つながりうるため。以前は Preview が素通りしていた）。

## 定期的な確認

- **キーをローテーションしたとき**: 新しいキーが有料ティアのものかを再確認する
- **プロバイダを追加したとき**: 上表に要件を追記し、`lib/analysis/dataPolicy.ts` の `AI_DATA_POLICIES` にも追加する（テストで定義漏れを検出します）
- **契約や規約が変わったとき**: 各社の最新のデータ利用条件を確認する

## 関連する実装

| ファイル | 役割 |
|---|---|
| `lib/analysis/dataPolicy.ts` | 要件の定義と、本番での確認フラグ必須化 |
| `lib/analysis/index.ts` | 解析実行前のゲート（未確認なら送信しない） |
| `lib/analysis/providers/openai.ts` | `store: false` による応答の非保存 |
| `app/api/health/route.ts` | 確認状態の可視化 |

## 2026-12-04: OpenRouterの実設定確認（実データ送信は未許可）

ChromeのPersonalアカウント・Default Workspaceで確認した。

- 有料エンドポイントの学習利用: OFF（維持）。無料エンドポイントの学習利用: ONからOFFへ変更し、保存後の再読み込みでもOFF。
- 無料エンドポイントの入力公開、1%割引のためのデータ提供: OFF。
- Default WorkspaceのInput & output logging: OFF。Tracesの送信先は未設定。
- Google向けZDR制限: ONにして保存。既定のAllow Safety Retentionを維持し、AI Studioを除外。これは厳密な無保持ではない。
- モデル `google/gemini-4-carbon` のGoogle Vertex詳細: Prompt training=No、Retention=Safety Retention、ZDR compatible=Only with Safety Retention allowed、Region=global。
- 公式文書によるGoogleの保持条件: 通常は保持しないが、安全監視で検知した入力を最大90日保持する場合がある。保持された入力も学習には使用しない。OpenRouterの一般的なSafety Retention定義は、検知の有無にかかわらず不正利用防止目的の保持を許すため、全体を「最大90日・検知時のみ」と保証しない。法令上の保存例外もある。
- `AI_SAMPLE_ONLY=true` / `AI_NO_TRAINING_CONFIRMED=false` を維持。モデル、思考設定、プランは変更していない。実データを送信していない。
- `openrouterSample` / `sampleOnlyRunner` / `dataPolicy` の17テスト成功（fetchをモック、実データ送信なし）。

**利用者の最新指定:** 保持は許容し、現在のOpenRouter経路で学習不使用を必須とする。前の無保持必須の指定を更新。まだ本物の戸籍をアップロードしてはいけない。現在のOpenRouter経路は見本専用なので、設定フラグだけを変えて本番化しない。
厳密なZDRでは現在の共有Google Vertexエンドポイントは利用不可。自身のGoogle Cloud契約でZDRが適用されるBYOK等は別途契約・適用確認が必要で、未確認のままZDRを申告しない。

参照（2026-12-04確認）:
- https://openrouter.ai/settings/privacy
- https://openrouter.ai/workspaces/default/observability
- https://openrouter.ai/google/gemini-4-carbon
- https://openrouter.ai/docs/guides/features/zdr
- https://openrouter.ai/docs/guides/privacy/data-collection


### 無保持経路の調査結果

- Chromeで `openai/gpt-6.2-astra` のAzure（slug `azure`）詳細を確認: Prompt training=No、Retention=Zero retention、ZDR compatible=Yes。候補として確認しただけで、API疎通・PDF精度は未検証。公開版のモデルは変更していない。
- 本番候補の構成案: Azureだけを許可、フォールバックなし、学習利用禁止とZDRを要求、入出力ログなし、検索や外部OCRなし。アカウント/専用guardrailでもSafety Retentionを除外し、条件不一致時は送信前に停止する必要がある。現時点では未実装・未有効化。
- OpenRouter自身のCSAM確認・法令に伴う保存例外はZDRにも残る。「いかなる例外もない保存ゼロ」の要件は、この経路では保証できない。
- 既存Geminiの見本デモを止めないため、GoogleのAllow Safety Retentionは見本専用のまま残す。実データの送信は見本制限で停止を維持。新経路は既存デモの制限を流用せず、別途確認する。
- この代替経路の検討は、利用者が保持を許容する方針へ変更したため保留。現在のGemini経路を維持する。
- 候補詳細: https://openrouter.ai/openai/gpt-6.2-astra


### 保持許容へ方針更新後の再確認

Chromeで再読み込みし、有料/無料の学習利用、入力公開、1%データ割引、未審査プロバイダはすべてOFF、GoogleのZDR制限ON＋Safety Retention許容、Default Workspaceの入出力ログOFFを再確認した。
コードもGoogle Vertex限定・他社フォールバックなし・data_collection=deny・zdr=true・PDFネイティブ処理を維持。これらは提供元の利用条件とルーティング制限であり、提供元内部を技術的に監査した保証ではない。
実データの送信は未実施。見本限定の解除と本番用コード経路の有効化はまだ行っていない。

### 本番化の明示依頼と送信条件（G-110）

その後、利用者から今のGeminiのまま本物の戸籍を取り込めるよう本番化する明示依頼を受けた。実データを送る前に結果を報告し、作業中の検証は架空の見本だけで行う。
本番用の条件は次の4つをすべて必須とする（開発環境でも省略不可）。

```
AI_SAMPLE_ONLY=false
AI_NO_TRAINING_CONFIRMED=true
OPENROUTER_SAFETY_RETENTION_ACCEPTED=true
OPENROUTER_PRODUCTION_MODEL=google/gemini-4-carbon
```

既存のOpenRouterキーを利用し、Google Vertex以外へのフォールバックと2社照合を禁止。別モデルを指定した再解析は拒否するため、画面では「既定（自動選択）」を選ぶ（実際にはCarbonに固定）。見本専用の設定OPENROUTER_SAMPLE_MODELはロールバック用に残せるが、本番時は本番モデルのみを使う。
この経路の学習不使用はOpenRouterの有料Google Vertexエンドポイントの条件を確認したものであり、残っている直接Gemini APIキーが有料化されたという意味ではない。そのキーに送信を迂回させない。
本番停止時はAI_SAMPLE_ONLY=trueで見本限定に戻すか、AI_NO_TRAINING_CONFIRMED=falseで実データ解析を停止して再デプロイする。
