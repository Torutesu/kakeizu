import { describe, it, expect } from 'vitest'
import {
  buildDisplayName,
  processFamilyData,
  toFamilyTreeData,
  searchPersons,
  isValidFamilyTreeData,
  marriageLabels,
  FamilyTreeData,
  PersonData,
} from './familyDataProcessor'

function makePerson(overrides: Partial<PersonData> & { id: string }): PersonData {
  return {
    generation: 1,
    sex: 'male',
    name: { surname: '山田', given_name: '太郎' },
    birth: { original_date: null, date: null, place: null },
    death: { original_date: null, date: null, place: null },
    ...overrides,
  }
}

describe('buildDisplayName', () => {
  it('姓と名を空白で結合する', () => {
    expect(buildDisplayName({ surname: '山田', given_name: '太郎' })).toBe('山田 太郎')
  })

  it('null/未入力でも「null」という文字列を出さない', () => {
    expect(buildDisplayName({ surname: null, given_name: '太郎' })).toBe('太郎')
    expect(buildDisplayName({ surname: '山田', given_name: null })).toBe('山田')
    expect(buildDisplayName({ surname: null, given_name: null })).toBe('氏名不明')
    expect(buildDisplayName({})).toBe('氏名不明')
  })
})

describe('processFamilyData', () => {
  it('v1形式（position無し）は自動レイアウト対象になる', () => {
    const data: FamilyTreeData = {
      people: [makePerson({ id: 'p1', generation: null })],
      families: [],
    }
    const { persons } = processFamilyData(data)
    expect(persons).toHaveLength(1)
    expect(persons[0].manualPosition).toBe(false)
    expect(persons[0].generation).toBe(1) // nullはデフォルト世代へ
  })

  it('v2形式のpositionを復元してmanualPositionを立てる', () => {
    const data: FamilyTreeData = {
      people: [makePerson({ id: 'p1', position: { x: 123, y: 456 } })],
      families: [],
    }
    const { persons } = processFamilyData(data)
    expect(persons[0].manualPosition).toBe(true)
    expect(persons[0].x).toBe(123)
    expect(persons[0].y).toBe(456)
  })

  it('不正なposition（非数値）は無視する', () => {
    const data: FamilyTreeData = {
      people: [
        makePerson({
          id: 'p1',
          position: { x: Number.NaN, y: 0 },
        }),
      ],
      families: [],
    }
    const { persons } = processFamilyData(data)
    expect(persons[0].manualPosition).toBe(false)
  })

  it('存在しない人物を参照する家族の参照は除外し、親0人の家族は落とす', () => {
    const data: FamilyTreeData = {
      people: [makePerson({ id: 'p1' })],
      families: [
        {
          id: 'f1',
          parents: ['ghost'],
          children: ['p1'],
          marriage_date: { original_date: null, date: null },
          divorce_date: { original_date: null, date: null },
          relation_type: 'blood',
        },
      ],
    }
    const { families } = processFamilyData(data)
    expect(families).toHaveLength(0)
  })
})

describe('toFamilyTreeData（エクスポート往復）', () => {
  it('手動位置・続柄がエクスポート→再読み込みで失われない', () => {
    const source: FamilyTreeData = {
      people: [
        makePerson({
          id: 'p1',
          relation_to_family_head: '長男',
          position: { x: 10, y: 20 },
        }),
        makePerson({ id: 'p2' }),
      ],
      families: [
        {
          id: 'f1',
          parents: ['p1', 'p2'],
          children: [],
          marriage_date: { original_date: null, date: '1950-01-01' },
          divorce_date: { original_date: null, date: null },
          relation_type: 'blood',
        },
      ],
    }

    const processed = processFamilyData(source)
    const exported = toFamilyTreeData(processed.persons, processed.families)

    const p1 = exported.people.find(p => p.id === 'p1')!
    expect(p1.position).toEqual({ x: 10, y: 20 })
    expect(p1.relation_to_family_head).toBe('長男')

    // 手動配置していない人物にはpositionを付けない（自動レイアウトのまま）
    const p2 = exported.people.find(p => p.id === 'p2')!
    expect(p2.position).toBeUndefined()

    // 家族関係・結婚日も維持される
    expect(exported.families).toHaveLength(1)
    expect(exported.families[0].parents).toEqual(['p1', 'p2'])
    expect(exported.families[0].marriage_date.date).toBe('1950-01-01')

    // 再読み込みしても位置が復元される
    const reprocessed = processFamilyData(exported)
    const rp1 = reprocessed.persons.find(p => p.id === 'p1')!
    expect(rp1.x).toBe(10)
    expect(rp1.y).toBe(20)
    expect(rp1.manualPosition).toBe(true)
  })
})

describe('searchPersons', () => {
  const persons = processFamilyData({
    people: [
      makePerson({ id: 'yamada_taro', name: { surname: '山田', given_name: '太郎' } }),
      makePerson({ id: 'suzuki_hanako', name: { surname: '鈴木', given_name: '花子' } }),
    ],
    families: [],
  }).persons

  it('表示名・姓・名・IDで検索できる', () => {
    expect(searchPersons(persons, '山田')).toHaveLength(1)
    expect(searchPersons(persons, '花子')).toHaveLength(1)
    expect(searchPersons(persons, 'suzuki')).toHaveLength(1)
    expect(searchPersons(persons, '存在しない')).toHaveLength(0)
  })
})

describe('isValidFamilyTreeData', () => {
  it('people/families配列を持つオブジェクトのみ許可する', () => {
    expect(isValidFamilyTreeData({ people: [], families: [] })).toBe(true)
    expect(isValidFamilyTreeData({ people: [] })).toBe(false)
    expect(isValidFamilyTreeData(null)).toBe(false)
    expect(isValidFamilyTreeData('json')).toBe(false)
  })
})

describe('婚姻日・離婚日の原文表記（要件4.4）', () => {
  it('処理と書き戻しの往復で、原文表記が失われない', () => {
    const data: FamilyTreeData = {
      people: [
        {
          id: 'p1', generation: 1, sex: 'male',
          name: { surname: '阿吹', given_name: '軍一' },
          birth: { original_date: null, date: null, place: null },
          death: { original_date: null, date: null, place: null },
        },
        {
          id: 'p2', generation: 1, sex: 'female',
          name: { surname: '遠藤', given_name: 'ハナ' },
          birth: { original_date: null, date: null, place: null },
          death: { original_date: null, date: null, place: null },
        },
      ],
      families: [
        {
          id: 'f1', parents: ['p1', 'p2'], children: [],
          marriage_date: { original_date: '大正九年一月十日', date: '1920-01-10' },
          divorce_date: { original_date: '昭和十年三月三日', date: '1935-03-03' },
          relation_type: 'blood',
        },
      ],
    }

    const processed = processFamilyData(data)
    const back = toFamilyTreeData(processed.persons, processed.families)

    expect(back.families[0].marriage_date.original_date).toBe('大正九年一月十日')
    expect(back.families[0].divorce_date.original_date).toBe('昭和十年三月三日')
  })
})

describe('marriageLabels（家系図に添える婚姻日・離婚日）', () => {
  it('元号と西暦を並べて出す（元号は西暦から換算し、書き方をそろえる）', () => {
    expect(marriageLabels({ marriageDate: '1955-06-01', marriageOriginalDate: '昭和参拾年六月壱日' })).toEqual([
      '婚姻 昭和30年6月1日（1955-06-01）',
    ])
  })

  it('西暦に直せなかった日付は原文で出す（日付が無いことにしない）', () => {
    expect(marriageLabels({ marriageOriginalDate: '大正拾五年参月拾日' })).toEqual(['婚姻 大正拾五年参月拾日'])
  })

  it('離婚日があれば並べて出す', () => {
    expect(marriageLabels({ marriageDate: '1955-06-01', divorceDate: '1965-01-01' })).toEqual([
      '婚姻 昭和30年6月1日（1955-06-01）',
      '離婚 昭和40年1月1日（1965-01-01）',
    ])
  })

  it('どちらも無ければ何も出さない', () => {
    expect(marriageLabels({})).toEqual([])
    expect(marriageLabels({ marriageDate: undefined, marriageOriginalDate: null })).toEqual([])
  })
})

it('親未特定の家族は保存で消さず、別の家族と分けたまま要確認にする', async () => {
  const { mergeFamilyTreeData } = await import('./mergeFamilyData')
  const date = { date: null, original_date: null }
  const data: FamilyTreeData = {
    people: ['a','b'].map(id => makePerson({ id, name: { given_name: id, surname: '' } })),
    families: ['a','b'].map(id => ({ id, parents: [], children: [id], relation_type: 'blood', marriage_date: date, divorce_date: date })),
  }
  const { persons, families, issues } = processFamilyData(mergeFamilyTreeData({ people: [], families: [] }, data).data)
  expect(issues.filter(i => i.code === 'missing_parents')).toHaveLength(2)
  expect(toFamilyTreeData(persons, families).families.map(f => f.children)).toEqual([['a'], ['b']])
})
