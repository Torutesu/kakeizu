import { mergeFieldEvidence } from './fieldEvidence'
import {
  FamilyTreeData,
  PersonData,
  FamilyData,
  RegistryData,
  UnreadableField,
} from './familyDataProcessor'
import type { ConsistencyIssue } from './consistency'
import { canonicalJson } from './mergeTreeChanges'
import { extractYear } from './age'

// ============================================================================
// 複数の戸籍書類にまたがる家系図データの名寄せマージ。
//
// 戸籍は改製・転籍などで同一人物が複数の書類に登場する。解析結果のIDは
// 「姓ローマ字_名ローマ字_生年」形式だが、ローマ字表記ゆれや生年の判読可否で
// 書類ごとにIDが変わり得るため、ID一致だけに頼ると同じ人が複数ノードになる。
// ここでは氏名＋生没年による保守的な同定を加え、家系図をMECEに保つ。
//
// 同定ルール（誤統合を避けるため保守的に判定する）:
//   1. IDが完全一致 → 同一人物
//   2. 氏名（姓・名）が一致 かつ 生年が一致 → 同一人物
//   3. 氏名が一致 かつ 双方の生年が不明 かつ 没年が一致 → 同一人物
//   4. 氏名が一致 かつ 片方の生年のみ不明 → 既存側にその氏名の人物が
//      1人だけの場合に限り同一人物（同姓同名の親子・襲名を誤統合しないため）
// ============================================================================

export interface MergeResult {
  data: FamilyTreeData
  /** 既存の人物と同一と判定して統合された人数 */
  mergedPersonCount: number
  /** 新規に追加された人数 */
  addedPersonCount: number
}

function nameKey(person: PersonData): string {
  const surname = (person.name?.surname ?? '').trim()
  const given = (person.name?.given_name ?? '').trim()
  return `${surname}|${given}`
}

function hasReadableFullName(person: PersonData): boolean {
  // 父母欄などの名前だけの記載を、姓が空欄という一致で同一人物にしない。
  return !!person.name?.surname?.trim() && !!person.name?.given_name?.trim() && !person.unreadable?.includes('name')
}

function fullBirthKey(person: PersonData): string | null {
  if (!hasReadableFullName(person) || person.unreadable?.includes('birth_date') || !/^\d{4}-\d{2}-\d{2}$/.test(person.birth?.date ?? '')) return null
  return `${nameKey(person)}|${person.birth.date}`
}

function isSamePerson(existing: PersonData, incoming: PersonData): boolean {
  if (nameKey(existing) !== nameKey(incoming)) return false
  if (existing.unreadable?.includes('birth_date') || incoming.unreadable?.includes('birth_date')) return false
  const existingBirth = extractYear(existing.birth?.date)
  const incomingBirth = extractYear(incoming.birth?.date)

  // ルール2: 生年が双方判明していれば生年の一致で判定
  if (existingBirth !== null && incomingBirth !== null) {
    return existingBirth === incomingBirth
  }

  // ルール3: 生年が双方不明なら没年の一致で判定
  const existingDeath = extractYear(existing.death?.date)
  const incomingDeath = extractYear(incoming.death?.date)
  if (existingBirth === null && incomingBirth === null) {
    if (existingDeath !== null && incomingDeath !== null) {
      return existingDeath === incomingDeath
    }
    // 生没年とも不明: 氏名のみでの断定はここではしない（ルール4に委ねる）
    return false
  }

  // 片方のみ生年不明: ここでは判定せず、ルール4（候補が一意の場合のみ）に委ねる
  return false
}

/** 片方の生年が不明でも、既存側にその氏名の人物が1人しかいなければ同一とみなせるか */
function findOnlyCandidateMatch(candidates: PersonData[], incoming: PersonData): PersonData | null {
  if (candidates.length !== 1) return null
  const candidate = candidates[0]
  if (candidate.unreadable?.includes('birth_date') || incoming.unreadable?.includes('birth_date')) return null
  const existingBirth = extractYear(candidate.birth?.date)
  const incomingBirth = extractYear(incoming.birth?.date)
  // 生年が双方判明している場合はここに来る前に判定済み（不一致なら別人）
  if (existingBirth !== null && incomingBirth !== null) return null
  // 没年が双方判明していて食い違う場合は別人
  const existingDeath = extractYear(candidate.death?.date)
  const incomingDeath = extractYear(incoming.death?.date)
  if (existingDeath !== null && incomingDeath !== null && existingDeath !== incomingDeath) {
    return null
  }
  return candidate
}

/**
 * 2人分のデータを統合する。既存側の値を優先し、既存側がnull/未設定の
 * フィールドのみ新しいデータで補完する（手動編集やレイアウト位置を守るため）。
 */
function unionIds(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
  const merged = [...new Set([...(a ?? []), ...(b ?? [])])]
  return merged.length > 0 ? merged : undefined
}

type DatePair = { date: string | null; original_date: string | null }
function mergeDatePair(existing: DatePair = { date: null, original_date: null }, incoming: DatePair = { date: null, original_date: null }): DatePair {
  // 原文と換算値は一つの記載。別々に補完すると、別の日付を根拠として表示してしまう。
  if (existing.date != null) return {
    date: existing.date,
    original_date: existing.original_date ?? (existing.date === incoming.date ? incoming.original_date : null),
  }
  if (incoming.date != null) return { date: incoming.date, original_date: incoming.original_date }
  return { date: null, original_date: existing.original_date ?? incoming.original_date }
}

function datePairConflict(a: DatePair = { date: null, original_date: null }, b: DatePair = { date: null, original_date: null }): boolean {
  if (a.date && b.date) return a.date !== b.date
  // 換算できない原文も照合対象。採用されなかった記載を失わないよう指摘に残す。
  if (a.original_date && a.original_date === b.original_date) return false
  return !!(a.date || a.original_date) && !!(b.date || b.original_date)
}
function describeDatePair(value: DatePair): string {
  return [value.original_date, value.date].filter(Boolean).join(' / ') || '記載なし'
}

function mergeUnreadable(existing: PersonData, incoming: PersonData): UnreadableField[] {
  const blank = (field: unknown) => field == null || (typeof field === 'string' && !field.trim())
  const value = (person: PersonData, key: UnreadableField) => {
    switch (key) {
      case 'name': return person.name.surname || person.name.given_name || null
      case 'birth_date': return person.birth?.date
      case 'death_date': return person.death?.date
      case 'birth_place': return person.birth?.place
      case 'death_place': return person.death?.place
      case 'sex': return person.sex
      case 'relation_to_family_head': return person.relation_to_family_head
    }
  }
  // 記載のない書類は「読めた」証拠にならない。実際に採用される値の判読状態で解消する。
  return [...new Set([...(existing.unreadable ?? []), ...(incoming.unreadable ?? [])])].filter(key => {
    // 氏名はfillPersonでも既存値を維持する。他の項目だけnullを補完する。
    if (key === 'name') return !!existing.unreadable?.includes(key) || blank(value(existing, key))
    const selected = value(existing, key) != null ? existing : value(incoming, key) != null ? incoming : null
    return selected === null || blank(value(selected, key)) || !!selected.unreadable?.includes(key)
  })
}

function fillPerson(existing: PersonData, incoming: PersonData): PersonData {
  return {
    ...existing,
    merged_from_ids: [...new Set([...(existing.merged_from_ids ?? []), ...(incoming.merged_from_ids ?? []), ...(existing.id !== incoming.id ? [incoming.id] : [])])],
    generation: existing.generation ?? incoming.generation,
    sex: existing.sex ?? incoming.sex,
    birth: {
      ...mergeDatePair(existing.birth, incoming.birth),
      place: existing.birth?.place ?? incoming.birth?.place ?? null,
    },
    death: {
      ...mergeDatePair(existing.death, incoming.death),
      place: existing.death?.place ?? incoming.death?.place ?? null,
    },
    relation_to_family_head:
      existing.relation_to_family_head ?? incoming.relation_to_family_head,
    name_original: existing.name_original ?? incoming.name_original ?? null,
    // 出典は合算する。同じ人物が複数の書類に登場するため、1つに絞ると根拠が欠ける
    source_file_ids: unionIds(existing.source_file_ids, incoming.source_file_ids),
    extraction_mode: existing.extraction_mode ?? incoming.extraction_mode,
    extraction_notes: unionIds(existing.extraction_notes, incoming.extraction_notes),
    field_evidence: mergeFieldEvidence(existing.field_evidence, incoming.field_evidence),
    extracted_evidence: unionIds(existing.extracted_evidence, incoming.extracted_evidence),
    source_pages: [...new Map([...(existing.source_pages ?? []), ...(incoming.source_pages ?? [])].map(page => [`${page.fileId}:${page.page}`, page])).values()],
    // 読み取り失敗は、片方でも読めていれば解消したものとして扱う。
    // 改製・転籍で同じ人物が複数の書類に出るため、読めた書類の値が既に入っている
    unreadable: mergeUnreadable(existing, incoming),
    // positionは既存（手動レイアウト）を維持する
  }
}

/** 親の集合（順不同）と関係種別が同じ家族は同一ユニットとみなすためのキー */
function familyKey(family: FamilyData): string {
  // 親が未特定の家族を、全員が同じ親のきょうだいとしてまとめない。
  if (!family.parents.length) return canonicalJson([family.relation_type, [...family.children].sort()])
  const parents = [...family.parents].sort().join(',')
  return `${parents}|${family.relation_type}`
}

/**
 * 既存の家系図データに、新しく解析・読み込みされたデータを名寄せしながらマージする。
 */
export function mergeFamilyTreeData(
  existing: FamilyTreeData,
  incoming: FamilyTreeData
): MergeResult {
  const people: PersonData[] = existing.people.map(p => ({ ...p }))
  const byId = new Map(people.flatMap(p => [p.id, ...(p.merged_from_ids ?? [])].map(id => [id, p] as const)))
  const byName = new Map<string, PersonData[]>()
  people.forEach(p => {
    const key = nameKey(p)
    const list = byName.get(key)
    if (list) list.push(p)
    else byName.set(key, [p])
  })

  // 取り込みデータのid → マージ後のid
  const idMap = new Map<string, string>()
  let mergedPersonCount = 0
  let addedPersonCount = 0

  const replaceInPlace = (target: PersonData, merged: PersonData) => {
    const index = people.findIndex(p => p.id === target.id)
    if (index !== -1) people[index] = merged
    for (const id of [merged.id, ...(merged.merged_from_ids ?? [])]) byId.set(id, merged)
    const list = byName.get(nameKey(merged))
    if (list) {
      const nameIndex = list.findIndex(p => p.id === merged.id)
      if (nameIndex !== -1) list[nameIndex] = merged
    }
  }

  const pending: PersonData[] = []
  // 既存側だけが一意でも、今回側に同じ候補が複数あれば対応先は確定できない。
  // 順番で最初の人物を選ばず、原本で確かめるまで別々の人物として保持する。
  const incomingBirthCounts = new Map<string, number>()
  for (const person of incoming.people) {
    const key = fullBirthKey(person)
    if (key) incomingBirthCounts.set(key, (incomingBirthCounts.get(key) ?? 0) + 1)
  }
  incoming.people.forEach(incomingPerson => {
    // ルール1: ID一致
    const byIdMatch = byId.get(incomingPerson.id)
    if (byIdMatch) {
      const merged = fillPerson(byIdMatch, incomingPerson)
      replaceInPlace(byIdMatch, merged)
      idMap.set(incomingPerson.id, merged.id)
      mergedPersonCount++
      return
    }

    // ルール2・3: 氏名＋生没年による一致
    // 判読不能な氏名の候補値で別書類の人物を確定しない。ID一致・手動統合は既存の扱いを保つ。
    const candidates = !hasReadableFullName(incomingPerson) ? []
      : (byName.get(nameKey(incomingPerson)) ?? []).filter(hasReadableFullName)
    const strictMatches = candidates.filter(candidate => isSamePerson(candidate, incomingPerson))
    // ルール4: 片方の生年不明でも候補が一意なら同一とみなす
    const factual = incomingPerson.extraction_mode === 'facts' || candidates.some(p => p.extraction_mode === 'facts')
    const fullDateMatches = candidates.filter(p => !p.unreadable?.includes('birth_date') && !incomingPerson.unreadable?.includes('birth_date') && /^\d{4}-\d{2}-\d{2}$/.test(p.birth?.date ?? '') && p.birth.date === incomingPerson.birth?.date && (!p.sex || !incomingPerson.sex || p.sex === incomingPerson.sex))
    const incomingKey = fullBirthKey(incomingPerson)
    const match = factual
      ? (fullDateMatches.length === 1 && incomingKey && incomingBirthCounts.get(incomingKey) === 1 ? fullDateMatches[0] : null)
      : (strictMatches.length === 1 ? strictMatches[0] : strictMatches.length > 1 ? null : findOnlyCandidateMatch(candidates, incomingPerson))

    if (match) {
      const merged = fillPerson(match, incomingPerson)
      replaceInPlace(match, merged)
      idMap.set(incomingPerson.id, merged.id)
      mergedPersonCount++
      return
    }

    pending.push(incomingPerson)
  })

  // 旧姓の人は配偶者の同定が済んでから調べる。入力配列の順番では結果を変えない。
  // 同名だけでは統合せず、確定した配偶者と年月日まで一致する婚姻を根拠にする。
  const surnameCandidates = (person: PersonData) => existing.people.filter(candidate => {
    if (!hasReadableFullName(person) || !hasReadableFullName(candidate)) return false
    if (!person.name.given_name?.trim() || person.name.given_name.trim() !== candidate.name.given_name?.trim()) return false
    if (person.name.surname === candidate.name.surname) return false
    if (person.sex && candidate.sex && person.sex !== candidate.sex) return false
    for (const field of ['birth', 'death'] as const) {
      const a = person[field]?.date, b = candidate[field]?.date
      if (a && b && a !== b) return false
    }
    return incoming.families.some(f => {
      const date = f.marriage_date?.date
      if (f.parents.length !== 2 || !f.parents.includes(person.id) || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false
      const partner = idMap.get(f.parents.find(id => id !== person.id)!)
      if (!partner || partner === candidate.id) return false
      return existing.families.some(e => e.parents.length === 2 && e.parents.includes(candidate.id) && e.parents.includes(partner) && e.marriage_date?.date === date && e.relation_type === f.relation_type)
    })
  })
  const matches = new Map(pending.map(p => [p.id, surnameCandidates(p)]))
  const claimed = new Set(idMap.values())
  pending.forEach(incomingPerson => {
    const candidates = matches.get(incomingPerson.id)!
    const target = candidates.length === 1 ? candidates[0] : undefined
    // 同じ既存人物に複数の候補が対応するときも断定しない。
    const unique = target && !claimed.has(target.id) && [...matches.values()].filter(list => list.some(p => p.id === target.id)).length === 1
    if (target && unique) {
      replaceInPlace(target, fillPerson(byId.get(target.id)!, incomingPerson))
      idMap.set(incomingPerson.id, target.id)
      mergedPersonCount++
      return
    }
    const added = { ...incomingPerson }
    people.push(added)
    byId.set(added.id, added)
    idMap.set(incomingPerson.id, added.id)
    addedPersonCount++
  })

  // 家族関係: id参照をマージ後のidへ書き換えてから、同じ親の組み合わせの家族を統合する
  const families: FamilyData[] = existing.families.map(f => ({
    ...f,
    parents: [...f.parents],
    children: [...f.children],
  }))
  const familyByKey = new Map(families.map(f => [familyKey(f), f]))
  const familyById = new Map(families.map(f => [f.id, f]))

  const dateIssues: ConsistencyIssue[] = []
  incoming.families.forEach(incomingFamily => {
    const remapped: FamilyData = {
      ...incomingFamily,
      parents: [...new Set(incomingFamily.parents.map(id => idMap.get(id) ?? id))],
      children: [...new Set(incomingFamily.children.map(id => idMap.get(id) ?? id))],
    }
    if (!remapped.parents.length && !remapped.children.length) return

    // AIの家族IDは書類ごとの連番になり得る。同じIDでも親が違えば別家族。
    const target = familyByKey.get(familyKey(remapped))
    if (target) {
      for (const [field, label] of [['marriage_date', '婚姻日'], ['divorce_date', '離婚日']] as const) {
        const a = target[field], b = remapped[field]
        if (datePairConflict(a, b)) dateIssues.push({ severity: 'warning', code: 'source_date_conflict',
          personIds: [...target.parents], message: `${label}に異なる記載があります（保存済み: ${describeDatePair(a)} / 今回: ${describeDatePair(b)}）。出典を照合してください。` })
      }
      // 子は和集合、日付は既存優先で補完
      target.children = [...new Set([...target.children, ...remapped.children])]
      target.marriage_date = mergeDatePair(target.marriage_date, remapped.marriage_date)
      target.divorce_date = mergeDatePair(target.divorce_date, remapped.divorce_date)
      return
    }

    const originalId = remapped.id
    let suffix = 2
    while (familyById.has(remapped.id)) remapped.id = `${originalId}_${suffix++}`
    families.push(remapped)
    familyByKey.set(familyKey(remapped), remapped)
    familyById.set(remapped.id, remapped)
  })

  // 戸籍のマージ。本籍と筆頭者の組で同一の戸籍とみなす。
  // 同じ戸籍が複数のファイルに現れる（連続した謄本など）ため、
  // まとめないと同じ本籍が何件も並ぶことになる。
  const registryKey = (r: RegistryData): string =>
    `${(r.registered_domicile ?? '').trim()}|${(r.head_of_family ?? '').trim()}`

  const registries: RegistryData[] = (existing.registries ?? []).map(r => ({
    ...r,
    member_ids: [...r.member_ids],
  }))
  const registryByKey = new Map<string, RegistryData>()
  const usedRegistryIds = new Set<string>()
  registries.forEach(r => {
    usedRegistryIds.add(r.id)
    // 本籍も筆頭者も不明な戸籍は互いに区別できないため、名寄せの対象にしない
    if (registryKey(r) !== '|') registryByKey.set(registryKey(r), r)
  })

  ;(incoming.registries ?? []).forEach(incomingRegistry => {
    const memberIds = incomingRegistry.member_ids
      .map(id => idMap.get(id) ?? id)
      .filter(id => byId.has(id))
    const key = registryKey(incomingRegistry)
    const target = key === '|' ? undefined : registryByKey.get(key)

    if (target) {
      // 構成員は和集合。既存側が空欄の項目のみ補完する（手動修正を守る方針と揃える）
      target.member_ids = [...new Set([...target.member_ids, ...memberIds])]
      target.registry_type = target.registry_type ?? incomingRegistry.registry_type
      target.registered_domicile = target.registered_domicile ?? incomingRegistry.registered_domicile
      target.head_of_family = target.head_of_family ?? incomingRegistry.head_of_family
      target.source_file_ids = unionIds(target.source_file_ids, incomingRegistry.source_file_ids)
      return
    }

    // id衝突を避ける（別の戸籍が同じidを持っている場合）
    let id = incomingRegistry.id
    let suffix = 2
    while (usedRegistryIds.has(id)) {
      id = `${incomingRegistry.id}_${suffix++}`
    }
    usedRegistryIds.add(id)
    const added: RegistryData = { ...incomingRegistry, id, member_ids: memberIds }
    registries.push(added)
    if (key !== '|') registryByKey.set(key, added)
  })

  // 2モデル照合の食い違いは両側から引き継ぐ。
  // 取り込み側のpersonIdsは名寄せでidが変わりうるため、マージ後のidに読み替える。
  // 既存値を守るだけでは、別の原本との食い違いが消える。候補値を指摘として残す。
  for (const candidate of incoming.people) {
    const kept = existing.people.find(p => p.id === idMap.get(candidate.id))
    if (!kept) continue
    for (const [field, label] of [['birth', '生年月日'], ['death', '没年月日']] as const) {
      const a = kept[field], b = candidate[field]
      if (datePairConflict(a, b)) dateIssues.push({ severity: 'warning', code: 'source_date_conflict',
        personIds: [kept.id], message: `${label}に異なる記載があります（保存済み: ${describeDatePair(a)} / 今回: ${describeDatePair(b)}）。出典を照合してください。` })
    }
  }
  const remappedIncomingIssues = (incoming.crossCheckIssues ?? []).map(issue => ({
    ...issue,
    personIds: issue.personIds.map(id => idMap.get(id) ?? id),
  }))
  const crossCheckIssues = [...new Map([...(existing.crossCheckIssues ?? []), ...remappedIncomingIssues, ...dateIssues].map(issue => [canonicalJson(issue), issue])).values()]

  return {
    data: {
      people,
      families,
      ...(registries.length > 0 ? { registries } : {}),
      ...(crossCheckIssues.length > 0 ? { crossCheckIssues } : {}),
    },
    mergedPersonCount,
    addedPersonCount,
  }
}
