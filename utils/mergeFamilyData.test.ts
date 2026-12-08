import { describe, it, expect } from 'vitest'
import { mergeFamilyTreeData } from './mergeFamilyData'
import { FamilyTreeData, PersonData, FamilyData } from './familyDataProcessor'

function makePerson(overrides: Partial<PersonData> & { id: string }): PersonData {
  return {
    generation: 1,
    sex: null,
    name: { surname: '阿吹', given_name: '軍一' },
    birth: { original_date: null, date: null, place: null },
    death: { original_date: null, date: null, place: null },
    ...overrides,
  }
}

function makeFamily(overrides: Partial<FamilyData> & { id: string; parents: string[] }): FamilyData {
  return {
    children: [],
    marriage_date: { original_date: null, date: null },
    divorce_date: { original_date: null, date: null },
    relation_type: 'blood',
    ...overrides,
  }
}

const empty: FamilyTreeData = { people: [], families: [] }

describe('日付原文と換算値を同じ記載として保持する', () => {
  const raw = { date: null, original_date: '昭和二十年四月不詳', place: null }
  const clear = { date: '1947-04-25', original_date: '昭和二十二年四月二十五日', place: null }
  it.each(['birth', 'death'] as const)('%sの空欄補完で古い原文と新しい日付を組み合わせない', field => {
    const a: FamilyTreeData = { people: [makePerson({ id: 'p', [field]: raw })], families: [] }
    const b: FamilyTreeData = { people: [makePerson({ id: 'p', [field]: clear })], families: [] }
    const result = mergeFamilyTreeData(a, b).data
    expect(result.people[0][field]).toEqual(clear)
    expect(result.crossCheckIssues?.[0].message).toContain(raw.original_date)
    expect(mergeFamilyTreeData(result, b).data.crossCheckIssues).toEqual(result.crossCheckIssues)
    expect(a.people[0][field]).toEqual(raw)
  })
  it('既存の確定日と異なる候補の原文を結び付けず、双方を照合対象に残す', () => {
    const a: FamilyTreeData = { people: [makePerson({ id: 'p', birth: { date: '1945-04-25', original_date: null, place: null } })], families: [] }
    const b: FamilyTreeData = { people: [makePerson({ id: 'p', birth: clear })], families: [] }
    const result = mergeFamilyTreeData(a, b).data
    expect(result.people[0].birth).toEqual(a.people[0].birth)
    expect(result.crossCheckIssues?.[0].message).toContain(clear.original_date)
    const equal = mergeFamilyTreeData(a, { ...b, people: [makePerson({ id: 'p', birth: { ...clear, date: '1945-04-25', original_date: '昭和二十年四月二十五日' } })] }).data
    expect(equal.people[0].birth.original_date).toBe('昭和二十年四月二十五日')
    expect(equal.crossCheckIssues ?? []).toEqual([])
  })
  it.each(['marriage_date', 'divorce_date'] as const)('%sでも原文と日付を一緒に補完し、古い原文を照合用に残す', field => {
    const a: FamilyTreeData = { people: [makePerson({ id: 'p' })], families: [makeFamily({ id: 'f', parents: ['p'], [field]: raw })] }
    const b: FamilyTreeData = { people: [makePerson({ id: 'p' })], families: [makeFamily({ id: 'f', parents: ['p'], [field]: clear })] }
    const result = mergeFamilyTreeData(a, b).data
    expect(result.families[0][field]).toEqual({ date: clear.date, original_date: clear.original_date })
    expect(result.crossCheckIssues?.[0].message).toContain(raw.original_date)
    expect(mergeFamilyTreeData(result, b).data.crossCheckIssues).toEqual(result.crossCheckIssues)
  })
  it('双方が換算不能でも原文の違いを消さない', () => {
    const a: FamilyTreeData = { people: [makePerson({ id: 'p', birth: raw })], families: [] }
    const b: FamilyTreeData = { people: [makePerson({ id: 'p', birth: { ...raw, original_date: '大正年不詳' } })], families: [] }
    const result = mergeFamilyTreeData(a, b).data
    expect(result.people[0].birth).toEqual(raw)
    expect(result.crossCheckIssues?.[0].message).toContain('大正年不詳')
  })
})

describe('原本で人物を特定できないときの名寄せ', () => {
  const dated = (id: string, name = { surname: '甲野', given_name: '太郎' }) => makePerson({ id, name, extraction_mode: 'facts', birth: { date: '1927-10-06', original_date: '昭和二年十月六日', place: null } })
  it.each([{ surname: '', given_name: '太郎' }, { surname: '甲野', given_name: ' ' }])('氏名の一部が空欄なら、同じ生年月日でも別人として出典を残す', name => {
    const a: FamilyTreeData = { people: [{ ...dated('a', name), source_file_ids: ['file-a'] }], families: [] }
    const b: FamilyTreeData = { people: [{ ...dated('b', name), source_file_ids: ['file-b'] }], families: [] }
    const result = mergeFamilyTreeData(a, b).data
    expect(result.people.map(p => p.source_file_ids)).toEqual([['file-a'], ['file-b']])
    expect(mergeFamilyTreeData(result, b).data.people).toHaveLength(2)
  })
  it('今回側に同名同生日の候補が複数あれば、別々の関係を一人へまとめない', () => {
    const a: FamilyTreeData = { people: [dated('a')], families: [] }
    const b: FamilyTreeData = { people: [dated('b'), dated('c'), dated('child', { surname: '甲野', given_name: '子' })], families: [makeFamily({ id: 'f', parents: ['b'], children: ['child'] }), makeFamily({ id: 'g', parents: ['c'], children: [], relation_type: 'adoption' })] }
    for (const people of [b.people, [...b.people].reverse()]) {
      const result = mergeFamilyTreeData(a, { ...b, people }).data
      expect(result.people).toHaveLength(4)
      expect(result.families.map(f => f.parents)).toEqual([['b'], ['c']])
    }
  })
  it('旧形式でも既存候補が複数なら配列の先頭で同一人物を決めない', () => {
    const legacy = (id: string) => ({ ...dated(id), extraction_mode: undefined })
    const result = mergeFamilyTreeData({ people: [legacy('a'), legacy('b')], families: [] }, { people: [legacy('c')], families: [] })
    expect(result.data.people).toHaveLength(3)
  })
  it('氏名が不完全でも、利用者が統合した人物の再取込は復活させない', () => {
    const a = { ...dated('a', { surname: '', given_name: '太郎' }), merged_from_ids: ['b'] }
    expect(mergeFamilyTreeData({ people: [a], families: [] }, { people: [dated('b')], families: [] }).data.people.map(p => p.id)).toEqual(['a'])
  })
})

describe('mergeFamilyTreeData: 人物の名寄せ', () => {
  it('手動統合後の途中結果を再受信しても統合元を復活させず関係を統合先へ向ける', () => {
    const existing: FamilyTreeData = { people: [makePerson({ id: 'keep', merged_from_ids: ['drop'] })], families: [] }
    const incoming: FamilyTreeData = { people: [makePerson({ id: 'drop', name: { surname: '', given_name: '別表記' }, death: { date: '2000-01-01', original_date: null, place: null } }), makePerson({ id: 'child', name: { surname: '甲野', given_name: '子' } })], families: [makeFamily({ id: 'relation', parents: ['drop'], children: ['child'] })] }
    const result = mergeFamilyTreeData(existing, incoming).data
    expect(result.people.map(p => p.id)).toEqual(['keep', 'child'])
    expect(result.people[0].death.date).toBe('2000-01-01')
    expect(result.people[0].merged_from_ids).toContain('drop')
    expect(result.families[0].parents).toEqual(['keep'])
    expect(mergeFamilyTreeData(result, incoming).data.people).toHaveLength(2)
  })
  it('IDが一致する人物は統合され、欠けているフィールドが補完される', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'p1', birth: { original_date: null, date: '1881-06-29', place: null } })],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [
        makePerson({
          id: 'p1',
          sex: 'male',
          death: { original_date: '昭和四十三年', date: '1968-01-15', place: '福山市' },
        }),
      ],
      families: [],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.people).toHaveLength(1)
    expect(result.mergedPersonCount).toBe(1)
    expect(result.addedPersonCount).toBe(0)
    const person = result.data.people[0]
    expect(person.birth.date).toBe('1881-06-29') // 既存を維持
    expect(person.death.date).toBe('1968-01-15') // 欠けていた没年が補完される
    expect(person.sex).toBe('male')
  })

  it('IDが違っても氏名と生年が一致すれば同一人物として統合される', () => {
    const existing: FamilyTreeData = {
      people: [
        makePerson({
          id: 'abuki_gunichi_1881',
          birth: { original_date: null, date: '1881-06-29', place: null },
          position: { x: 100, y: 200 },
        }),
      ],
      families: [],
    }
    const incoming: FamilyTreeData = {
      // 別書類でローマ字表記が変わりIDが違う
      people: [
        makePerson({
          id: 'abuki_gunniti_1881',
          birth: { original_date: null, date: '1881-06-XX', place: '広島県' },
        }),
      ],
      families: [],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.people).toHaveLength(1)
    expect(result.mergedPersonCount).toBe(1)
    // 既存IDと手動レイアウト位置が維持され、出生地が補完される
    expect(result.data.people[0].id).toBe('abuki_gunichi_1881')
    expect(result.data.people[0].position).toEqual({ x: 100, y: 200 })
    expect(result.data.people[0].birth.place).toBe('広島県')
  })

  it('同姓同名でも生年が異なれば別人として扱う（襲名・親子の同名）', () => {
    const existing: FamilyTreeData = {
      people: [
        makePerson({ id: 'a1', birth: { original_date: null, date: '1850-01-01', place: null } }),
      ],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [
        makePerson({ id: 'a2', birth: { original_date: null, date: '1880-01-01', place: null } }),
      ],
      families: [],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.people).toHaveLength(2)
    expect(result.addedPersonCount).toBe(1)
  })

  it('片方の生年が不明でも、その氏名の候補が1人だけなら統合する', () => {
    const existing: FamilyTreeData = {
      people: [
        makePerson({ id: 'a1', birth: { original_date: null, date: '1881-06-29', place: null } }),
      ],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'a_unknown' })], // 生年不明
      families: [],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.people).toHaveLength(1)
    expect(result.mergedPersonCount).toBe(1)
  })

  it('同姓同名の候補が複数いる場合、生年不明の人物は統合しない（誤統合の防止）', () => {
    const existing: FamilyTreeData = {
      people: [
        makePerson({ id: 'a1', birth: { original_date: null, date: '1850-01-01', place: null } }),
        makePerson({ id: 'a2', birth: { original_date: null, date: '1880-01-01', place: null } }),
      ],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'a_unknown' })],
      families: [],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.people).toHaveLength(3)
    expect(result.addedPersonCount).toBe(1)
  })

  it('生年が双方不明でも没年が一致すれば統合する', () => {
    const existing: FamilyTreeData = {
      people: [
        makePerson({ id: 'a1', death: { original_date: null, date: '1968-01-15', place: null } }),
        // 同名の別人（没年が異なる）がいても正しい方に統合される
        makePerson({ id: 'a2', death: { original_date: null, date: '1900-05-05', place: null } }),
      ],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [
        makePerson({ id: 'b1', death: { original_date: null, date: '1968-01-XX', place: '福山市' } }),
      ],
      families: [],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.people).toHaveLength(2)
    const merged = result.data.people.find(p => p.id === 'a1')!
    expect(merged.death.place).toBe('福山市')
  })
})

describe('mergeFamilyTreeData: 家族関係の統合', () => {
  it('家族のid参照が統合後のidへ書き換えられる', () => {
    const existing: FamilyTreeData = {
      people: [
        makePerson({ id: 'father_1881', birth: { original_date: null, date: '1881-01-01', place: null } }),
      ],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [
        makePerson({ id: 'father_alt', birth: { original_date: null, date: '1881-01-01', place: null } }),
        makePerson({
          id: 'child_1910',
          name: { surname: '阿吹', given_name: '太郎' },
          birth: { original_date: null, date: '1910-01-01', place: null },
        }),
      ],
      families: [makeFamily({ id: 'f1', parents: ['father_alt'], children: ['child_1910'] })],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.families).toHaveLength(1)
    // 親の参照が既存の父のidに書き換わっている
    expect(result.data.families[0].parents).toEqual(['father_1881'])
    expect(result.data.families[0].children).toEqual(['child_1910'])
  })

  it('同じ親の組み合わせの家族は1つに統合され、子が和集合になる', () => {
    const father = makePerson({
      id: 'f',
      name: { surname: '山田', given_name: '父' },
      birth: { original_date: null, date: '1880-01-01', place: null },
    })
    const mother = makePerson({
      id: 'm',
      name: { surname: '山田', given_name: '母' },
      birth: { original_date: null, date: '1885-01-01', place: null },
    })
    const child1 = makePerson({
      id: 'c1',
      name: { surname: '山田', given_name: '一郎' },
      birth: { original_date: null, date: '1910-01-01', place: null },
    })
    const child2 = makePerson({
      id: 'c2',
      name: { surname: '山田', given_name: '二郎' },
      birth: { original_date: null, date: '1912-01-01', place: null },
    })

    const existing: FamilyTreeData = {
      people: [father, mother, child1],
      families: [
        makeFamily({
          id: 'fam1',
          parents: ['f', 'm'],
          children: ['c1'],
          marriage_date: { original_date: null, date: '1908-01-01' },
        }),
      ],
    }
    const incoming: FamilyTreeData = {
      people: [father, mother, child2],
      // 親の順序が逆・idも違うが同じ夫婦の家族
      families: [makeFamily({ id: 'fam_x', parents: ['m', 'f'], children: ['c1', 'c2'] })],
    }

    const result = mergeFamilyTreeData(existing, incoming)
    expect(result.data.families).toHaveLength(1)
    expect([...result.data.families[0].children].sort()).toEqual(['c1', 'c2'])
    expect(result.data.families[0].marriage_date.date).toBe('1908-01-01')
  })

  it('空データへのマージは取り込みデータそのものになる', () => {
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'p1' })],
      families: [makeFamily({ id: 'f1', parents: ['p1'] })],
    }
    const result = mergeFamilyTreeData(empty, incoming)
    expect(result.data.people).toHaveLength(1)
    expect(result.data.families).toHaveLength(1)
    expect(result.addedPersonCount).toBe(1)
    expect(result.mergedPersonCount).toBe(0)
  })
})

describe('mergeFamilyTreeData: 戸籍の統合', () => {
  const registry = (
    id: string,
    domicile: string | null,
    head: string | null,
    memberIds: string[]
  ) => ({
    id,
    registered_domicile: domicile,
    head_of_family: head,
    registry_type: null,
    member_ids: memberIds,
  })

  it('本籍と筆頭者が一致する戸籍は1件にまとまり、記載人物は和集合になる', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'a', name: { surname: '阿吹', given_name: '軍一' } })],
      families: [],
      registries: [registry('r1', '広島県福山市一丁目1番地', '阿吹 軍一', ['a'])],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'b', name: { surname: '阿吹', given_name: '美則' } })],
      families: [],
      registries: [registry('rX', '広島県福山市一丁目1番地', '阿吹 軍一', ['b'])],
    }

    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.registries).toHaveLength(1)
    expect(data.registries![0].member_ids.sort()).toEqual(['a', 'b'])
  })

  it('本籍が異なる戸籍は別件として残る（転籍を1件にまとめない）', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      registries: [registry('r1', '広島県福山市一丁目1番地', '阿吹 軍一', ['a'])],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      registries: [registry('r2', '東京都千代田区一番地', '阿吹 軍一', ['a'])],
    }

    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.registries).toHaveLength(2)
  })

  it('本籍も筆頭者も不明な戸籍は互いに区別できないため名寄せしない', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      registries: [registry('r1', null, null, ['a'])],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      registries: [registry('r2', null, null, ['a'])],
    }

    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.registries).toHaveLength(2)
  })

  it('取り込み側のidが名寄せで変わった場合、記載人物のidも読み替えられる', () => {
    // 同姓同名・同生年なので既存の 'a' に名寄せされる
    const person = {
      name: { surname: '阿吹', given_name: '軍一' },
      birth: { original_date: null, date: '1881-06-29', place: null },
    }
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'a', ...person })],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'zzz', ...person })],
      families: [],
      registries: [registry('r1', '広島県福山市一丁目1番地', '阿吹 軍一', ['zzz'])],
    }

    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.registries![0].member_ids).toEqual(['a'])
  })

  it('戸籍のidが衝突する場合は別idを振って両方残す', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      registries: [registry('r1', '広島県福山市一丁目1番地', '阿吹 軍一', ['a'])],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      // idは同じだが別の戸籍
      registries: [registry('r1', '東京都千代田区一番地', '遠藤 ハナ', ['a'])],
    }

    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.registries).toHaveLength(2)
    expect(new Set(data.registries!.map(r => r.id)).size).toBe(2)
  })

  it('戸籍がない側とマージしても落ちない', () => {
    const withRegistry: FamilyTreeData = {
      people: [makePerson({ id: 'a' })],
      families: [],
      registries: [registry('r1', '広島県福山市一丁目1番地', '阿吹 軍一', ['a'])],
    }
    expect(mergeFamilyTreeData(empty, withRegistry).data.registries).toHaveLength(1)
    expect(mergeFamilyTreeData(withRegistry, empty).data.registries).toHaveLength(1)
  })
})

describe('読み取り失敗の引き継ぎ（要件v1.1 4.4）', () => {
  it('別書類に記載がないだけでは判読不能を解除しない', () => {
    const uncertain = makePerson({id:'p1',unreadable:['death_date','birth_place']})
    const absent = makePerson({id:'p1'})
    for(const [a,b] of [[uncertain,absent],[absent,uncertain]]) {
      const {data}=mergeFamilyTreeData({people:[a],families:[]},{people:[b],families:[]})
      expect(data.people[0].unreadable).toEqual(['death_date','birth_place'])
    }
  })
  it('旧結果の不確かな値を優先保持した場合は確認事項も保持する', () => {
    const uncertain=makePerson({id:'p1',birth:{original_date:'候補',date:'1900-01-01',place:null},unreadable:['birth_date']})
    const clear=makePerson({id:'p1',birth:{original_date:'確定',date:'1900-01-02',place:null}})
    const {data}=mergeFamilyTreeData({people:[uncertain],families:[]},{people:[clear],families:[]})
    expect(data.people[0].birth.date).toBe('1900-01-01')
    expect(data.people[0].unreadable).toContain('birth_date')
  })
  it('片方の書類で読めていれば、読み取り失敗は解消する', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'p1', unreadable: ['birth_date', 'death_date'] })],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [
        makePerson({
          id: 'p1',
          birth: { original_date: '明治十四年', date: '1881-06-29', place: null },
          unreadable: ['death_date'],
        }),
      ],
      families: [],
    }
    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.people).toHaveLength(1)
    // 生年は読めた書類の値が入り、失敗の記録も消える
    expect(data.people[0].birth.date).toBe('1881-06-29')
    expect(data.people[0].unreadable).toEqual(['death_date'])
  })
})

describe('出典の引き継ぎ', () => {
  it('同一人物が複数の書類に登場する場合、出典は合算される', () => {
    const existing: FamilyTreeData = {
      people: [makePerson({ id: 'p1', source_file_ids: ['file-a'] })],
      families: [],
    }
    const incoming: FamilyTreeData = {
      people: [makePerson({ id: 'p1', source_file_ids: ['file-b'] })],
      families: [],
    }
    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.people[0].source_file_ids).toEqual(['file-a', 'file-b'])
  })
})


describe('別の戸籍で同じ家族IDが再利用された場合', () => {
  it('祖父母と父母の家族を混ぜず、再取り込みしても増殖しない', () => {
    const [grandfather, grandmother, father, mother, child] = ['祖父', '祖母', '父', '母', '子'].map((name, i) =>
      makePerson({ id: `p${i}`, name: { surname: '甲野', given_name: name } }))
    const existing: FamilyTreeData = {
      people: [grandfather, grandmother, father, mother, child],
      families: [makeFamily({ id: 'family_1', parents: [father.id, mother.id], children: [child.id] })],
    }
    const incoming: FamilyTreeData = {
      people: [grandfather, grandmother, father],
      families: [makeFamily({ id: 'family_1', parents: [grandfather.id, grandmother.id], children: [father.id] })],
    }
    const { data } = mergeFamilyTreeData(existing, incoming)
    expect(data.families).toHaveLength(2)
    expect(new Set(data.families.map(f => f.id)).size).toBe(2)
    expect(data.families.find(f => f.parents.includes(father.id))?.children).toEqual([child.id])
    expect(data.families.find(f => f.parents.includes(grandfather.id))?.children).toEqual([father.id])
    expect(data.families.every(f => f.children.every(id => !f.parents.includes(id)))).toBe(true)
    expect(mergeFamilyTreeData(data, incoming).data.families).toEqual(data.families)
  })
  it('同じID・同じ親でも血縁と養子縁組は別々に残す', () => {
    const father = makePerson({ id: 'father' })
    const base: FamilyTreeData = { people: [father], families: [makeFamily({ id: 'f1', parents: [father.id] })] }
    const incoming: FamilyTreeData = { people: [father], families: [makeFamily({ id: 'f1', parents: [father.id], relation_type: 'adoption' })] }
    const { data } = mergeFamilyTreeData(base, incoming)
    expect(data.families).toHaveLength(2)
    expect(new Set(data.families.map(f => f.id)).size).toBe(2)
  })
})

describe('旧姓と配偶者・婚姻日による名寄せ', () => {
  const spouse = makePerson({ id: 'taro', name: { surname: '甲野', given_name: '太郎' } })
  const wife = makePerson({ id: 'haruko', sex: 'female', name: { surname: '甲野', given_name: '春子' }, birth: { date: '1930-01-20', original_date: null, place: null }, source_file_ids: ['a'] })
  const old = makePerson({ id: 'old', sex: 'female', name: { surname: '乙野', given_name: '春子' }, source_file_ids: ['b'] })
  const family = (id: string, wifeId: string) => makeFamily({ id, parents: ['taro', wifeId], marriage_date: { date: '1955-06-01', original_date: null } })
  const a: FamilyTreeData = { people: [spouse, wife], families: [family('a', wife.id)] }
  const b: FamilyTreeData = { people: [old, spouse], families: [family('b', old.id)], registries: [{ id: 'r', member_ids: ['old'], registry_type: null, registered_domicile: null, head_of_family: null }] }
  it('配列順に依存せず旧姓を統合し、家族・戸籍の参照と出典を維持する', () => {
    const result = mergeFamilyTreeData(a, b).data
    expect(result.people).toHaveLength(2)
    expect(result.families).toHaveLength(1)
    expect(result.registries![0].member_ids).toEqual(['haruko'])
    expect(result.people.find(p => p.id === 'haruko')!.source_file_ids).toEqual(['a', 'b'])
    expect(mergeFamilyTreeData(b, a).data.people).toHaveLength(2)
  })
  it.each(['birth', 'sex', 'marriage', 'spouse', 'ambiguous'] as const)('%sに矛盾・曖昧さがあれば統合しない', kind => {
    const input = structuredClone(b)
    if (kind === 'birth') input.people[0].birth.date = '1930-02-20'
    if (kind === 'sex') input.people[0].sex = 'male'
    if (kind === 'marriage') input.families[0].marriage_date.date = null
    if (kind === 'spouse') input.families[0].parents[0] = 'other'
    if (kind === 'ambiguous') {
      input.people.push({ ...old, id: 'old2' })
      input.families.push(family('c', 'old2'))
    }
    expect(mergeFamilyTreeData(a, input).data.people.filter(p => p.name.given_name === '春子')).toHaveLength(kind === 'ambiguous' ? 3 : 2)
  })
})

it('統合時の日付不一致を残し、同じ保存済み結果を取り込んでも指摘は増えない', () => {
  const a: FamilyTreeData = { people: [makePerson({ id: 'p', birth: { date: '1945-04-25', original_date: null, place: null }, source_file_ids: ['file-a'] })], families: [] }
  const b: FamilyTreeData = { people: [makePerson({ id: 'p', birth: { date: '1947-04-25', original_date: null, place: null }, source_file_ids: ['file-b'] })], families: [] }
  const merged = mergeFamilyTreeData(a, b).data
  expect(merged.people[0].birth.date).toBe('1945-04-25')
  expect(merged.people[0].source_file_ids).toEqual(['file-a', 'file-b'])
  expect(merged.crossCheckIssues?.[0].code).toBe('source_date_conflict')
  expect(mergeFamilyTreeData(merged, b).data.crossCheckIssues).toEqual(merged.crossCheckIssues)
})

it('空文字の既存値を読み取れた証拠にして判読不能を消さない', () => {
  const a: FamilyTreeData = { people: [makePerson({ id: 'p', birth: { date: null, original_date: null, place: ' ' } })], families: [] }
  const b: FamilyTreeData = { people: [makePerson({ id: 'p', birth: { date: null, original_date: null, place: null }, unreadable: ['birth_place'] })], families: [] }
  expect(mergeFamilyTreeData(a, b).data.people[0].unreadable).toContain('birth_place')
  expect(mergeFamilyTreeData(b, a).data.people[0].unreadable).toContain('birth_place')
})
