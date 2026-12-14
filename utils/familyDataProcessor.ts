import type { FieldEvidence } from './fieldEvidence'
import { DATA_CONFIG } from '../constants/config'
import { toWarekiLabel } from './wareki'
import { checkConsistency, buildUncertaintyMap, ConsistencyIssue } from './consistency'

// family-info-sep.jsonのデータ構造に対応する型定義
/**
 * 記載はあるが判読できなかった項目のキー（要件v1.1 4.4）。
 * 「記載が無い」と「読めなかった」を区別するために持つ。両方を null のままにすると、
 * 空欄の理由が分からず、読み取り失敗を画面に出せない。
 */
export type UnreadableField =
  | 'name'
  | 'sex'
  | 'birth_date'
  | 'death_date'
  | 'birth_place'
  | 'death_place'
  | 'relation_to_family_head'

export const UNREADABLE_FIELD_LABELS: Record<UnreadableField, string> = {
  name: '氏名',
  sex: '性別',
  birth_date: '生年月日',
  death_date: '没年月日',
  birth_place: '出生地',
  death_place: '死亡地',
  relation_to_family_head: '続柄',
}

export interface PersonData {
  id: string
  generation: number | null
  sex: 'male' | 'female' | null
  name: {
    surname: string
    given_name: string
  }
  // 戸籍上の氏名の原文表記（旧字体・異体字）。現代字体に直した場合のみ入る
  name_original?: string | null
  // 記載はあるが判読できなかった項目。v1形式のデータには無いため省略を許容する
  unreadable?: UnreadableField[]
  // 読み取り元の戸籍ファイルのid。記載の根拠にあたるための手掛かり
  source_file_ids?: string[]
  /** 人が統合した元ID。後続ページの途中結果で同じ人物を復活させない。 */
  merged_from_ids?: string[]
  extraction_mode?: 'facts'
  extraction_notes?: string[]
  extracted_evidence?: string[]
  field_evidence?: FieldEvidence[]
  source_pages?: Array<{ fileId: string; page: number }>
  birth: {
    original_date: string | null
    date: string | null
    place: string | null
  }
  death: {
    original_date: string | null
    date: string | null
    place: string | null
  }
  // 戸籍上の続柄表記（例: "夫", "妻", "長男", "二女", "養子"）。戸籍PDF解析結果にのみ含まれる。
  relation_to_family_head?: string | null
  // 手動調整されたレイアウト位置。未調整（自動レイアウト対象）の場合はnullまたは省略。
  // v1形式のデータには存在しないフィールドのため、読み込み時は省略を許容する。
  position?: { x: number; y: number } | null
}

export interface FamilyData {
  id: string
  parents: string[]
  children: string[]
  marriage_date: {
    original_date: string | null
    date: string | null
  }
  divorce_date: {
    original_date: string | null
    date: string | null
  }
  relation_type: 'blood' | 'adoption'
}

/**
 * 戸籍そのもの。本籍は人物ではなく戸籍に属する情報で、
 * 1人が生涯に複数の戸籍（出生時・婚姻後・転籍後・改製後）に登場するため、
 * 人物に本籍を1つだけ持たせると履歴が失われる。
 */
export interface RegistryData {
  id: string
  /** 本籍の原文表記 */
  registered_domicile: string | null
  /** 筆頭者（戦前は戸主）の氏名。本籍と組で戸籍を特定する */
  head_of_family: string | null
  /** current=現在戸籍 / removed=除籍 / revised=改製原戸籍 */
  registry_type: 'current' | 'removed' | 'revised' | null
  /** この戸籍に記載されている人物のid */
  member_ids: string[]
  /** 読み取り元の戸籍ファイルのid */
  source_file_ids?: string[]
}

export interface FamilyTreeData {
  people: PersonData[]
  families: FamilyData[]
  /**
   * この家系図の元になった戸籍。v1形式のデータには存在しないため省略を許容する。
   * 人物の本籍はここから引く（人物データには本籍を持たせない）。
   */
  registries?: RegistryData[]
  // 2モデル照合で見つかった食い違い（lib/analysis/ensemble.ts）。
  // 保存対象のJSONに含めることで、再読み込み後も要確認マークが残る。
  // 照合が無効・食い違いなしの場合は省略される。
  crossCheckIssues?: ConsistencyIssue[]
}

// 処理された人物データの型
export interface ProcessedPerson extends PersonData {
  x: number
  y: number
  generation: number  // nullを許可しない（処理時に必ずnumberが設定される）
  displayName: string
  // 論理矛盾が検出された人物にtrueが立つ（utils/consistency.ts）。処理時に必ずbooleanが設定される
  isUncertain: boolean
  // 要確認になった理由。画面上で「何がおかしいのか」を示すために使う
  uncertaintyReasons: string[]
  // trueの場合、x/yはユーザーが手動で決めた位置（自動レイアウトで上書きしない・保存対象）
  manualPosition: boolean
}

// 家族グループの型
export interface FamilyGroup {
  id: string
  parents: ProcessedPerson[]
  children: ProcessedPerson[]
  marriageDate?: string
  divorceDate?: string
  // 戸籍上の原文表記（和暦）。要件4.4「元の表記も保持」のため往復で失わない
  marriageOriginalDate?: string | null
  divorceOriginalDate?: string | null
  relationType: 'blood' | 'adoption'
  marriageLines: Array<{x1: number, y1: number, x2: number, y2: number}>
  childrenLines: Array<{
    fromX: number,
    fromY: number,
    toX: number,
    toY: number,
    child: ProcessedPerson
  }>
}

/**
 * 姓・名から表示名を組み立てる（姓や名がnull/未入力でも「null」という文字列を出さない）
 */
export function buildDisplayName(name: { surname?: string | null, given_name?: string | null }): string {
  return [name?.surname, name?.given_name].filter(Boolean).join(' ') || '氏名不明'
}

/**
 * 生データを処理可能な形式に変換
 */
export function processFamilyData(data: FamilyTreeData): {
  // 検出された指摘。人物カードの印だけでは大きな家系図から探せないため、
  // 一覧として表示できるよう呼び出し側へ返す
  issues: ConsistencyIssue[]
  persons: ProcessedPerson[]
  families: FamilyGroup[]
} {
  if (!data.people || !Array.isArray(data.people)) {
    return { persons: [], families: [], issues: [] }
  }

  // OCRの誤読は論理矛盾として現れることが多いため、機械的に検出して要確認マークを付ける。
  // 2モデル照合の食い違い（サーバー側で検出済み）も同じ経路で扱う。
  const issues: ConsistencyIssue[] = [
    ...checkConsistency(data),
    ...(data.crossCheckIssues ?? []),
  ]
  const uncertaintyByPersonId = buildUncertaintyMap(issues)

  // 人物データを処理
  const processedPersons = data.people.map(person => {
    const hasValidPosition =
      person.position != null &&
      Number.isFinite(person.position.x) &&
      Number.isFinite(person.position.y)

    return {
      ...person,
      x: hasValidPosition ? person.position!.x : 0, // 未調整の場合はレイアウト計算で更新
      y: hasValidPosition ? person.position!.y : 0,
      generation: person.generation ?? DATA_CONFIG.defaultGeneration,
      displayName: buildDisplayName(person.name),
      isUncertain: uncertaintyByPersonId.has(person.id),
      uncertaintyReasons: uncertaintyByPersonId.get(person.id) ?? [],
      manualPosition: hasValidPosition
    }
  })

  // 家族関係を処理（id から人物を引く表を使う。家族ごとに全員を探すと家族数×人数になる）
  // 同じ id が重なっていた場合は、従来（find）と同じく先の人を使う
  const processedById = new Map<string, ProcessedPerson>()
  for (const person of processedPersons) if (!processedById.has(person.id)) processedById.set(person.id, person)
  const processedFamilies: FamilyGroup[] = []
  
  if (data.families && Array.isArray(data.families)) {
    data.families.forEach(family => {
      const parents = family.parents
        .map(parentId => processedById.get(parentId))
        .filter((p): p is ProcessedPerson => p !== undefined)
      
      const children = family.children
        .map(childId => processedById.get(childId))
        .filter((p): p is ProcessedPerson => p !== undefined)

      // 「親は未特定」と、存在しない親への参照が壊れた場合を区別する。
      if (parents.length > 0 || (family.parents.length === 0 && children.length > 0)) {
        processedFamilies.push({
          id: family.id,
          parents,
          children,
          marriageDate: family.marriage_date?.date || undefined,
          divorceDate: family.divorce_date?.date || undefined,
          marriageOriginalDate: family.marriage_date?.original_date ?? null,
          divorceOriginalDate: family.divorce_date?.original_date ?? null,
          relationType: family.relation_type,
          marriageLines: [], // レイアウト計算で設定
          childrenLines: []  // レイアウト計算で設定
        })
      }
    })
  }

  return { persons: processedPersons, families: processedFamilies, issues }
}

/**
 * 人物を検索
 */
export function searchPersons(persons: ProcessedPerson[], query: string): ProcessedPerson[] {
  const lowerQuery = query.toLowerCase()
  return persons.filter(person =>
    person.displayName.toLowerCase().includes(lowerQuery) ||
    (person.name.surname ?? '').toLowerCase().includes(lowerQuery) ||
    (person.name.given_name ?? '').toLowerCase().includes(lowerQuery) ||
    person.id.toLowerCase().includes(lowerQuery)
  )
}

/**
 * 一意なIDを生成する（人物・家族関係の新規追加用）
 */
export function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return `${prefix}_${crypto.randomUUID()}`
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

/**
 * データがFamilyTreeData形式として妥当かを検証
 */
export function isValidFamilyTreeData(data: unknown): data is FamilyTreeData {
  if (!data || typeof data !== 'object') return false
  const record = data as Record<string, unknown>
  return Array.isArray(record.people) && Array.isArray(record.families)
}

/**
 * アプリ内部の処理済みデータを、可搬性のあるFamilyTreeData形式に変換する
 * （エクスポート・ローカル永続化に使用）
 */
export function toFamilyTreeData(
  persons: ProcessedPerson[],
  families: FamilyGroup[],
  // 人物・家族から再構築できない情報は、明示的に引き回して保存する
  crossCheckIssues?: ConsistencyIssue[],
  registries?: RegistryData[]
): FamilyTreeData {
  const people: PersonData[] = persons.map(person => ({
    id: person.id,
    generation: person.generation,
    sex: person.sex,
    name: person.name,
    birth: person.birth,
    death: person.death,
    // 続柄・手動レイアウト位置も往復で失われないように保持する
    ...(person.relation_to_family_head != null
      ? { relation_to_family_head: person.relation_to_family_head }
      : {}),
    // 原文表記と読み取り失敗の記録は、手で編集しても失われないよう往復させる
    ...(person.name_original != null ? { name_original: person.name_original } : {}),
    ...(person.unreadable && person.unreadable.length > 0
      ? { unreadable: person.unreadable }
      : {}),
    ...(person.source_file_ids && person.source_file_ids.length > 0
      ? { source_file_ids: person.source_file_ids }
      : {}),
    ...(person.merged_from_ids?.length ? { merged_from_ids: person.merged_from_ids } : {}),
    ...(person.extraction_mode ? { extraction_mode: person.extraction_mode, extraction_notes: person.extraction_notes, extracted_evidence: person.extracted_evidence } : {}),
    ...(person.field_evidence?.length ? { field_evidence: person.field_evidence } : {}),
    ...(person.source_pages?.length ? { source_pages: person.source_pages } : {}),
    ...(person.manualPosition ? { position: { x: person.x, y: person.y } } : {}),
  }))

  const familiesData: FamilyData[] = families.map(family => ({
    id: family.id,
    parents: family.parents.map(p => p.id),
    children: family.children.map(c => c.id),
    // 原文表記は手で直しても失わない（人物と同じ扱い。要件4.4）
    marriage_date: {
      original_date: family.marriageOriginalDate ?? null,
      date: family.marriageDate || null,
    },
    divorce_date: {
      original_date: family.divorceOriginalDate ?? null,
      date: family.divorceDate || null,
    },
    relation_type: family.relationType,
  }))

  return {
    people,
    families: familiesData,
    ...(crossCheckIssues && crossCheckIssues.length > 0 ? { crossCheckIssues } : {}),
    ...(registries && registries.length > 0 ? { registries } : {}),
  }
}

/**
 * 日付文字列を表示用にフォーマット
 */
export function formatDate(date: string | null): string {
  if (!date) return ''
  
  // YYYY-MM-DD形式の場合
  if (date.includes('-')) {
    const parts = date.split('-')
    if (parts.length === 3) {
      const [year, month, day] = parts
      if (month === 'XX' || day === 'XX') {
        return parts.filter(p => p !== 'XX').join('-')
      }
    }
  }
  
  return date
} 

/**
 * 家系図に出す日付。元号と西暦の両方（依頼元の求め。戸籍は元号で書かれており、
 * 原本と見比べるときに読み替えずに済むようにする）。
 * - 元号は西暦から換算する（書き方をそろえるため。原文の漢数字「昭和弐年」などはそのまま出さない）
 * - 西暦から元号が決まらないとき（旧暦の時期、切り替わりの年で月日不明）や、
 *   西暦に直せなかった日付は、原文をそのまま元号の欄に出す（日付が無いことにしない）
 */
export function dateDisplay(
  date: string | null | undefined,
  original: string | null | undefined
): { wareki: string | null; western: string | null } {
  const western = formatDate(date ?? null) || null
  const wareki = toWarekiLabel(date) ?? (original?.trim() || null)
  return { wareki, western }
}

/** 1行にまとめる書き方（"昭和2年10月6日（1927-10-06）"）。片方しか無ければその片方 */
export function dateDisplayInline(date: string | null | undefined, original: string | null | undefined): string {
  const { wareki, western } = dateDisplay(date, original)
  if (wareki && western) return `${wareki}（${western}）`
  return wareki ?? western ?? ''
}

/**
 * 家系図の夫婦の線に添える婚姻日・離婚日の表記（例: ["婚姻 昭和30年6月1日（1955-06-01）"]）。
 * 画面とPDFで同じ表記にするため、両方からここを呼ぶ。
 */
export function marriageLabels(
  family: Pick<FamilyGroup, 'marriageDate' | 'marriageOriginalDate' | 'divorceDate' | 'divorceOriginalDate'>
): string[] {
  const labels: string[] = []
  const marriage = dateDisplayInline(family.marriageDate, family.marriageOriginalDate)
  if (marriage) labels.push(`婚姻 ${marriage}`)
  const divorce = dateDisplayInline(family.divorceDate, family.divorceOriginalDate)
  if (divorce) labels.push(`離婚 ${divorce}`)
  return labels
}
