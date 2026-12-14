// 各社SDKへ渡す、時間と再試行の上限（予備の直接経路: Gemini / Claude / GPT）。
//
// SDKの既定は、失敗すると黙って書類全体を送り直す（Gemini は最大5回、Claude・GPT は3回）。
// 戸籍1通ごとに課金されるうえ、公開環境の関数は300秒で打ち切られるため、送り直しの多くは
// 結果を受け取れないまま課金だけが残る。再試行は解析の段階（step.ts の領域分割・候補の切り替え）で
// 原因を見てから行い、SDKには任せない。
// 時間の上限は OpenRouter 経路（openrouterSample.ts）と同じく、300秒の関数の中で結果を保存できる長さにする。
export const PROVIDER_TIMEOUT_MS = 260_000
export const PROVIDER_MAX_RETRIES = 0
