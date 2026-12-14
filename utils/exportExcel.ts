import type { ConsistencyIssue } from './consistency'
import type { KosekiFile } from '../lib/db/kosekiFiles'
import * as XLSX from 'xlsx'
import {
  ProcessedPerson,
  FamilyGroup,
  RegistryData,
  UNREADABLE_FIELD_LABELS,
} from './familyDataProcessor'
import { formatKyonen } from './age'

// Excelエクスポート。
// 「人物一覧」「家族関係」「戸籍」の3シート構成で、行政書士業務等での
// 確認・納品資料としてそのまま使える形にする。
//
// 本籍は戸籍に属する情報で、1人が複数の戸籍に登場するため、
// 人物一覧では所属する戸籍の本籍を列挙する（1つに絞らない）。

const SEX_LABELS: Record<string, string> = {
  male: '男性',
  female: '女性',
}

const REGISTRY_TYPE_LABELS: Record<string, string> = {
  current: '現在戸籍',
  removed: '除籍',
  revised: '改製原戸籍',
}

/** ワークブックを組み立てる（純関数: テスト用にファイル保存と分離） */
// 人物一覧の列の幅（文字数）。列名で引く
const PEOPLE_COLUMN_WIDTHS: Record<string, number> = {
  '氏名': 16,
  '氏名（原文）': 16,
  '姓': 10,
  '名': 10,
  '性別': 6,
  '世代': 5,
  '続柄（戸籍上）': 14,
  '生年月日': 12,
  '生年月日（原文）': 20,
  '出生地': 24,
  '没年月日': 12,
  '没年月日（原文）': 20,
  '没地': 24,
  '享年': 8,
  '本籍': 32,
  '読み取り失敗': 20,
}

export function buildWorkbook(
  persons: ProcessedPerson[],
  families: FamilyGroup[],
  now: Date = new Date(),
  registries: RegistryData[] = [],
  issues: ConsistencyIssue[] = [],
  files: Pick<KosekiFile, 'id' | 'fileName'>[] = [],
  warnings: string[] = []
): XLSX.WorkBook {
  // 人物 → その人が記載されている戸籍の本籍
  const domicilesByPersonId = new Map<string, string[]>()
  registries.forEach(registry => {
    const domicile = registry.registered_domicile
    if (!domicile) return
    registry.member_ids.forEach(id => {
      const list = domicilesByPersonId.get(id) ?? []
      if (!list.includes(domicile)) list.push(domicile)
      domicilesByPersonId.set(id, list)
    })
  })
  // 世代 → 生年月日順に並べる（家系図として自然な順序）
  const sortedPersons = [...persons].sort((a, b) => {
    if (a.generation !== b.generation) return a.generation - b.generation
    return (a.birth?.date ?? '9999').localeCompare(b.birth?.date ?? '9999')
  })

  const peopleRows = sortedPersons.map(person => ({
    '氏名': person.displayName,
    '氏名（原文）': person.name_original ?? '',
    '姓': person.name?.surname ?? '',
    '名': person.name?.given_name ?? '',
    '性別': person.sex ? (SEX_LABELS[person.sex] ?? '') : '不明',
    '世代': person.generation,
    '続柄（戸籍上）': person.relation_to_family_head ?? '',
    '生年月日': person.birth?.date ?? '',
    '生年月日（原文）': person.birth?.original_date ?? '',
    '出生地': person.birth?.place ?? '',
    '没年月日': person.death?.date ?? '',
    '没年月日（原文）': person.death?.original_date ?? '',
    '没地': person.death?.place ?? '',
    '享年': formatKyonen(person.birth?.date, person.death?.date) ?? '',
    '本籍': (domicilesByPersonId.get(person.id) ?? []).join(' / '),
    // 読み取りに失敗した項目（要件v1.1 4.4）。空欄の理由が書き出し先でも分かるようにする
    '読み取り失敗': (person.unreadable ?? [])
      .map(key => UNREADABLE_FIELD_LABELS[key] ?? key)
      .join('・'),
  }))

  const personName = (id: string) =>
    persons.find(p => p.id === id)?.displayName ?? id

  const familyRows = families.map(family => ({
    '親': family.parents.map(p => personName(p.id)).join('、'),
    '子': family.children.map(c => personName(c.id)).join('、'),
    '関係': !family.parents.length ? '親未特定' : !family.children.length ? '子の記載なし' : family.relationType === 'adoption' ? '養子縁組' : '実子',
    '婚姻日': family.marriageDate ?? '',
    '離婚日': family.divorceDate ?? '',
    '婚姻日（原文）': family.marriageOriginalDate ?? '',
    '離婚日（原文）': family.divorceOriginalDate ?? '',
  }))

  const workbook = XLSX.utils.book_new()

  const peopleSheet = XLSX.utils.json_to_sheet(peopleRows)
  // 列の幅は列名で決める。並び順で書くと、列を足したときに幅が1列ずつずれる
  // （「氏名（原文）」を足した後、16列に対して14列分の幅がずれたまま当たっていた）
  const peopleHeaders = Object.keys(peopleRows[0] ?? PEOPLE_COLUMN_WIDTHS)
  peopleSheet['!cols'] = peopleHeaders.map(header => ({ wch: PEOPLE_COLUMN_WIDTHS[header] ?? 12 }))
  XLSX.utils.book_append_sheet(workbook, peopleSheet, '人物一覧')

  const familySheet = XLSX.utils.json_to_sheet(familyRows)
  familySheet['!cols'] = [24, 40, 16, 12, 12, 24, 24].map(wch => ({ wch }))
  XLSX.utils.book_append_sheet(workbook, familySheet, '家族関係')

  // 戸籍シート。戸籍を追跡する起点になるため、本籍・筆頭者・記載人物を一覧にする
  if (registries.length > 0) {
    const registryRows = registries.map(registry => ({
      '本籍': registry.registered_domicile ?? '',
      '筆頭者': registry.head_of_family ?? '',
      '種別': registry.registry_type ? (REGISTRY_TYPE_LABELS[registry.registry_type] ?? '') : '',
      '記載人数': registry.member_ids.length,
      '記載されている人物': registry.member_ids.map(personName).join('、'),
    }))
    const registrySheet = XLSX.utils.json_to_sheet(registryRows)
    registrySheet['!cols'] = [{ wch: 36 }, { wch: 16 }, { wch: 12 }, { wch: 8 }, { wch: 48 }]
    XLSX.utils.book_append_sheet(workbook, registrySheet, '戸籍')
  }

  if (issues.length || warnings.length) {
    const fileNames = new Map(files.map(file => [file.id, file.fileName]))
    const byId = new Map(persons.map(person => [person.id, person]))
    const rows = issues.map(issue => {
      const people = issue.personIds.map(id => byId.get(id))
      const sources = people.flatMap(person => (person?.source_pages ?? []).map(({ fileId, page }) =>
        (fileNames.get(fileId) ?? '原本不明') + '（' + page + 'ページ）'))
      return {
        '区分': issue.severity === 'error' ? 'エラー' : '注意',
        '人物': people.map(person => person?.displayName).filter(Boolean).join('、'),
        '確認内容': issue.message,
        '人物の出典': [...new Set(sources)].join(' / '),
      }
    })
    if (warnings.length) rows.unshift({ '区分': '下書き', '人物': '', '確認内容': warnings.join(' / '), '人物の出典': '' })
    const sheet = XLSX.utils.json_to_sheet(rows)
    sheet['!cols'] = [12, 24, 78, 48].map(wch => ({ wch }))
    XLSX.utils.book_append_sheet(workbook, sheet, '要確認')
  }

  return workbook
}

/** ブラウザでExcelファイルとしてダウンロードする */
export function exportExcelFile(
  persons: ProcessedPerson[],
  families: FamilyGroup[],
  baseName: string,
  registries: RegistryData[] = [],
  issues: ConsistencyIssue[] = [],
  files: Pick<KosekiFile, 'id' | 'fileName'>[] = [],
  warnings: string[] = []
): void {
  const workbook = buildWorkbook(persons, families, new Date(), registries, issues, files, warnings)
  XLSX.writeFile(workbook, `${baseName}.xlsx`)
}
