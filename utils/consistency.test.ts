import { describe, it, expect } from 'vitest'
import { checkConsistency, parseBirthOrder, yearOf, buildUncertaintyMap } from './consistency'
import { FamilyTreeData, PersonData, FamilyData } from './familyDataProcessor'

const NOW = new Date('2026-09-05T00:00:00Z')

function person(overrides: Partial<PersonData> & { id: string }): PersonData {
  return {
    generation: 1,
    sex: null,
    name: { surname: '阿吹', given_name: overrides.id },
    birth: { original_date: null, date: null, place: null },
    death: { original_date: null, date: null, place: null },
    ...overrides,
  }
}

function family(overrides: Partial<FamilyData> & { id: string }): FamilyData {
  return {
    parents: [],
    children: [],
    marriage_date: { original_date: null, date: null },
    divorce_date: { original_date: null, date: null },
    relation_type: 'blood',
    ...overrides,
  }
}

function tree(people: PersonData[], families: FamilyData[] = []): FamilyTreeData {
  return { people, families }
}

const codesOf = (data: FamilyTreeData) => checkConsistency(data, NOW).map(i => i.code)

describe('yearOf', () => {
  it('YYYY-MM-DD から西暦年を取り出す', () => {
    expect(yearOf('1881-06-29')).toBe(1881)
  })

  it('null・空・不正な形式ではnullを返す', () => {
    expect(yearOf(null)).toBeNull()
    expect(yearOf('')).toBeNull()
    expect(yearOf('明治十四年')).toBeNull()
  })
})

describe('parseBirthOrder', () => {
  it('続柄から出生順を取り出す', () => {
    expect(parseBirthOrder('長男')).toBe(1)
    expect(parseBirthOrder('二男')).toBe(2)
    expect(parseBirthOrder('次男')).toBe(2)
    expect(parseBirthOrder('三女')).toBe(3)
  })

  it('出生順を持たない続柄ではnullを返す', () => {
    expect(parseBirthOrder('夫')).toBeNull()
    expect(parseBirthOrder('妻')).toBeNull()
    // 養子は実子と採番系列が異なるため対象外
    expect(parseBirthOrder('養子')).toBeNull()
    expect(parseBirthOrder(null)).toBeNull()
  })
})

describe('checkConsistency', () => {
  it('矛盾のないデータでは何も検出しない', () => {
    const data = tree(
      [
        person({ id: 'p', birth: { original_date: null, date: '1900-01-01', place: null },
                 death: { original_date: null, date: '1970-01-01', place: null } }),
        person({ id: 'c', birth: { original_date: null, date: '1930-01-01', place: null },
                 death: { original_date: null, date: '2000-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['p'], children: ['c'] })]
    )
    expect(checkConsistency(data, NOW)).toEqual([])
  })

  it('没年が生年より前なら error', () => {
    const data = tree([
      person({
        id: 'x',
        birth: { original_date: null, date: '1950-01-01', place: null },
        death: { original_date: null, date: '1940-01-01', place: null },
      }),
    ])
    const issues = checkConsistency(data, NOW)
    expect(issues.map(i => i.code)).toContain('death_before_birth')
    expect(issues[0].severity).toBe('error')
  })

  it('元号の読み違いで生じる「親が子より後に生まれている」を検出する', () => {
    // 明治30年(1897)を昭和30年(1955)と読み違えた想定
    const data = tree(
      [
        person({ id: 'oya', birth: { original_date: '明治三十年', date: '1955-01-01', place: null } }),
        person({ id: 'ko', birth: { original_date: null, date: '1925-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['oya'], children: ['ko'] })]
    )
    const issues = checkConsistency(data, NOW)
    const found = issues.find(i => i.code === 'parent_born_after_child')
    expect(found).toBeDefined()
    expect(found!.severity).toBe('error')
    // 親子の両方に要確認が付く
    expect(found!.personIds).toEqual(['oya', 'ko'])
  })

  it('現実的でない年（範囲外・未来）を error として検出する', () => {
    const data = tree([
      person({ id: 'past', birth: { original_date: null, date: '1400-01-01', place: null } }),
      person({ id: 'future', birth: { original_date: null, date: '2099-01-01', place: null } }),
    ])
    expect(codesOf(data).filter(c => c === 'year_out_of_range')).toHaveLength(2)
  })

  it('親の死後に生まれた実子を検出する（1年の猶予を持つ）', () => {
    const late = tree(
      [
        person({ id: 'chichi', birth: { original_date: null, date: '1900-01-01', place: null },
                 death: { original_date: null, date: '1940-01-01', place: null } }),
        person({ id: 'ko', birth: { original_date: null, date: '1945-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['chichi'], children: ['ko'] })]
    )
    expect(codesOf(late)).toContain('child_born_after_parent_death')

    // 父の死の翌年までは実在しうるので検出しない
    const posthumous = tree(
      [
        person({ id: 'chichi', birth: { original_date: null, date: '1900-01-01', place: null },
                 death: { original_date: null, date: '1940-06-01', place: null } }),
        person({ id: 'ko', birth: { original_date: null, date: '1941-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['chichi'], children: ['ko'] })]
    )
    expect(codesOf(posthumous)).not.toContain('child_born_after_parent_death')
  })

  it('養子は親の死後に縁組されうるため、死後出生を検出しない', () => {
    const data = tree(
      [
        person({ id: 'oya', birth: { original_date: null, date: '1900-01-01', place: null },
                 death: { original_date: null, date: '1940-01-01', place: null } }),
        person({ id: 'yoshi', birth: { original_date: null, date: '1950-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['oya'], children: ['yoshi'], relation_type: 'adoption' })]
    )
    expect(codesOf(data)).not.toContain('child_born_after_parent_death')
  })

  it('親子の年齢差が極端な場合は warning に留める', () => {
    const young = tree(
      [
        person({ id: 'oya', birth: { original_date: null, date: '1900-01-01', place: null } }),
        person({ id: 'ko', birth: { original_date: null, date: '1910-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['oya'], children: ['ko'] })]
    )
    const issues = checkConsistency(young, NOW)
    const found = issues.find(i => i.code === 'parent_too_young')
    expect(found?.severity).toBe('warning')
  })

  it('続柄の出生順と生年の矛盾を検出する', () => {
    const data = tree(
      [
        person({ id: 'oya', birth: { original_date: null, date: '1890-01-01', place: null } }),
        person({ id: 'a', relation_to_family_head: '長男',
                 birth: { original_date: null, date: '1925-01-01', place: null } }),
        person({ id: 'b', relation_to_family_head: '二男',
                 birth: { original_date: null, date: '1920-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['oya'], children: ['a', 'b'] })]
    )
    expect(codesOf(data)).toContain('birth_order_mismatch')
  })

  it('長男と長女は別系列の採番なので比較しない', () => {
    const data = tree(
      [
        person({ id: 'oya', birth: { original_date: null, date: '1890-01-01', place: null } }),
        person({ id: 'son', relation_to_family_head: '長男',
                 birth: { original_date: null, date: '1925-01-01', place: null } }),
        person({ id: 'daughter', relation_to_family_head: '長女',
                 birth: { original_date: null, date: '1920-01-01', place: null } }),
      ],
      [family({ id: 'f', parents: ['oya'], children: ['son', 'daughter'] })]
    )
    expect(codesOf(data)).not.toContain('birth_order_mismatch')
  })

  it('西暦に変換できなかった日付を warning として拾う', () => {
    const data = tree([
      person({ id: 'x', birth: { original_date: '判読不能', date: null, place: null } }),
    ])
    const issues = checkConsistency(data, NOW)
    expect(issues.map(i => i.code)).toContain('unreadable_date')
    expect(issues[0].message).toContain('判読不能')
  })

  it('生年も没年も不明な人物では何も検出しない（情報がないだけで矛盾ではない）', () => {
    const data = tree([person({ id: 'x' })])
    expect(checkConsistency(data, NOW)).toEqual([])
  })

  it('存命扱いで数え120歳を超える場合は warning', () => {
    const data = tree([
      person({ id: 'x', birth: { original_date: null, date: '1880-01-01', place: null } }),
    ])
    expect(codesOf(data)).toContain('implausible_age')
  })

  it('未知のidを参照する家族があっても落ちない', () => {
    const data = tree(
      [person({ id: 'a', birth: { original_date: null, date: '1900-01-01', place: null } })],
      [family({ id: 'f', parents: ['missing'], children: ['a', 'also-missing'] })]
    )
    expect(() => checkConsistency(data, NOW)).not.toThrow()
  })
})

describe('buildUncertaintyMap', () => {
  it('人物idごとに理由をまとめ、重複を除く', () => {
    const map = buildUncertaintyMap([
      { severity: 'error', code: 'a', message: '理由1', personIds: ['p1', 'p2'] },
      { severity: 'warning', code: 'b', message: '理由2', personIds: ['p1'] },
      { severity: 'warning', code: 'b', message: '理由2', personIds: ['p1'] },
    ])
    expect(map.get('p1')).toEqual(['理由1', '理由2'])
    expect(map.get('p2')).toEqual(['理由1'])
  })
})

describe('読み取り失敗の明示（要件v1.1 4.4）', () => {
  it('unreadableに項目があれば、確認をうながす指摘を出す', () => {
    const issues = checkConsistency({
      people: [person({ id: 'p', unreadable: ['birth_date', 'name'] })],
      families: [],
    })
    const issue = issues.find(i => i.code === 'unreadable_field')
    expect(issue).toBeDefined()
    expect(issue!.severity).toBe('warning')
    expect(issue!.message).toContain('生年月日')
    expect(issue!.message).toContain('氏名')
    expect(issue!.personIds).toEqual(['p'])
  })

  it('記載が無いだけの人物には出さない（空欄と読み取り失敗は別）', () => {
    const issues = checkConsistency({ people: [person({ id: 'p' })], families: [] })
    expect(issues.some(i => i.code === 'unreadable_field')).toBe(false)
  })
})

describe('和暦の機械換算による検算（要件v1.1 4.4）', () => {
  it('元号の読み違いで西暦が食い違う場合はerror', () => {
    const issues = checkConsistency({
      people: [
        person({
          id: 'p',
          // 「明治三十年」を「明治二十年」と読み違えた場合、親子の前後関係は崩れないため
          // 論理矛盾では拾えない。機械換算との突き合わせで気づける
          birth: { original_date: '明治三十年五月一日', date: '1887-05-01', place: null },
        }),
      ],
      families: [],
    })
    const issue = issues.find(i => i.code === 'wareki_year_mismatch')
    expect(issue?.severity).toBe('error')
    expect(issue?.message).toContain('1897年')
  })

  it('換算が合っていれば指摘しない', () => {
    const issues = checkConsistency({
      people: [
        person({
          id: 'p',
          birth: { original_date: '明治四十三年一月十日', date: '1910-01-10', place: null },
        }),
      ],
      families: [],
    })
    expect(issues.some(i => i.code.startsWith('wareki_'))).toBe(false)
  })

  it('旧暦（明治5年12月2日以前）はwarningで知らせる', () => {
    const issues = checkConsistency({
      people: [
        person({
          id: 'p',
          birth: { original_date: '明治三年一月一日', date: '1870-01-01', place: null },
        }),
      ],
      families: [],
    })
    const issue = issues.find(i => i.code === 'wareki_lunar_calendar')
    expect(issue?.severity).toBe('warning')
  })
})

it('生年が違う同姓同名を誤読候補として示し、データ自体は統合しない', () => {
  const data = tree([
    person({ id: 'a', name: { surname: '甲野', given_name: '春子' }, birth: { date: '1945-04-25', original_date: null, place: null } }),
    person({ id: 'b', name: { surname: '甲野', given_name: '春子' }, birth: { date: '1947-04-25', original_date: null, place: null } }),
  ])
  expect(checkConsistency(data, NOW).find(i => i.code === 'possible_duplicate')?.personIds).toEqual(['a', 'b'])
  expect(data.people).toHaveLength(2)
})
