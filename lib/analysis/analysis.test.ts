import { describe, it, expect, vi } from 'vitest'
import { resolveProviderChain, resolveCrossCheckCandidate, DEFAULT_MODELS } from './chain'
import { KOSEKI_RESPONSE_SCHEMA, KOSEKI_SYSTEM_INSTRUCTION } from '../koseki-prompt'
import { kosekiResultSchema } from './schema'
import { sanitizeFamilyTreeData } from './sanitize'
import { FamilyTreeData } from '../../utils/familyDataProcessor'

describe('resolveProviderChain', () => {
  it('APIキーが1つもなければ空チェーン', () => {
    expect(resolveProviderChain({})).toEqual([])
  })

  it('Geminiキーのみ: 最新 → 同世代preview → 旧世代 の順に落ちる', () => {
    const chain = resolveProviderChain({ GEMINI_API_KEY: 'k' })
    expect(chain).toEqual([
      { provider: 'gemini', model: 'gemini-3.1-pro' },
      { provider: 'gemini', model: 'gemini-3.1-pro-preview' },
      { provider: 'gemini', model: 'gemini-2.5-pro' },
    ])
  })

  it('全キーあり: Gemini既定 → Gemini安定版 → Claude → GPT の順', () => {
    const chain = resolveProviderChain({
      GEMINI_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'k',
      OPENAI_API_KEY: 'k',
    })
    expect(chain).toEqual([
      { provider: 'gemini', model: DEFAULT_MODELS.gemini },
      { provider: 'gemini', model: 'gemini-3.1-pro-preview' },
      { provider: 'gemini', model: 'gemini-2.5-pro' },
      { provider: 'anthropic', model: DEFAULT_MODELS.anthropic },
      { provider: 'openai', model: DEFAULT_MODELS.openai },
    ])
  })

  it('ANALYSIS_PROVIDERで第一候補を切り替えられる', () => {
    const chain = resolveProviderChain({
      GEMINI_API_KEY: 'k',
      ANTHROPIC_API_KEY: 'k',
      ANALYSIS_PROVIDER: 'anthropic',
    })
    expect(chain[0]).toEqual({ provider: 'anthropic', model: 'claude-opus-5' })
    // 他プロバイダへのフォールバックも維持される
    expect(chain).toContainEqual({ provider: 'gemini', model: 'gemini-3.1-pro' })
  })

  it('ANALYSIS_MODELは第一候補プロバイダのモデルを上書きする', () => {
    const chain = resolveProviderChain({
      ANTHROPIC_API_KEY: 'k',
      ANALYSIS_PROVIDER: 'anthropic',
      ANALYSIS_MODEL: 'claude-sonnet-5',
    })
    expect(chain[0]).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5' })
  })

  it('キーのないプロバイダをANALYSIS_PROVIDERに指定しても、キーのあるプロバイダへ倒れる', () => {
    const chain = resolveProviderChain({
      GEMINI_API_KEY: 'k',
      ANALYSIS_PROVIDER: 'openai', // キーなし
    })
    expect(chain[0].provider).toBe('gemini')
  })

  it('後方互換: GEMINI_MODELがGeminiのモデル指定として効く', () => {
    const chain = resolveProviderChain({
      GEMINI_API_KEY: 'k',
      GEMINI_MODEL: 'gemini-3-pro-preview',
    })
    expect(chain[0]).toEqual({ provider: 'gemini', model: 'gemini-3-pro-preview' })
  })

  it('同一候補は重複しない', () => {
    const chain = resolveProviderChain({
      GEMINI_API_KEY: 'k',
      ANALYSIS_MODEL: 'gemini-2.5-pro', // フォールバック候補と同一
    })
    // 2.5 Proは第一候補として1回だけ現れ、フォールバック側では重複しない
    expect(chain.filter(c => c.model === 'gemini-2.5-pro')).toHaveLength(1)
    expect(chain[0]).toEqual({ provider: 'gemini', model: 'gemini-2.5-pro' })
  })
})

describe('resolveCrossCheckCandidate', () => {
  const gemini = { provider: 'gemini' as const, model: 'gemini-3.1-pro' }

  it('キーが2つあっても、設定しなければ使わない（1社で読む）', () => {
    // 照合は読み取りの費用を数倍にするため、既定では有効にしない
    expect(
      resolveCrossCheckCandidate({ GEMINI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k' }, gemini)
    ).toBeNull()
  })

  it('ANALYSIS_ENSEMBLE=true で有効になる', () => {
    const candidate = resolveCrossCheckCandidate(
      { GEMINI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', ANALYSIS_ENSEMBLE: 'true' },
      gemini
    )
    expect(candidate?.provider).toBe('anthropic')
  })

  it('照合先を指定しただけでも有効になる（決めたのに動かない状態を作らない）', () => {
    const candidate = resolveCrossCheckCandidate(
      { GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'k', ANALYSIS_ENSEMBLE_PROVIDER: 'openai' },
      gemini
    )
    expect(candidate?.provider).toBe('openai')
  })

  it('ANALYSIS_ENSEMBLE=false は照合先の指定より優先して無効にする', () => {
    expect(
      resolveCrossCheckCandidate(
        {
          GEMINI_API_KEY: 'k',
          ANTHROPIC_API_KEY: 'k',
          ANALYSIS_ENSEMBLE: 'false',
          ANALYSIS_ENSEMBLE_PROVIDER: 'anthropic',
        },
        gemini
      )
    ).toBeNull()
  })

  it('キーが1つしかなければ照合しようがないので無効になる', () => {
    expect(
      resolveCrossCheckCandidate({ GEMINI_API_KEY: 'k', ANALYSIS_ENSEMBLE: 'true' }, gemini)
    ).toBeNull()
  })

  it('必ずprimaryと別のプロバイダを選ぶ', () => {
    // 同じモデルを2回呼んでも同じ誤読を再現するだけで照合にならない
    const candidate = resolveCrossCheckCandidate(
      { GEMINI_API_KEY: 'k', OPENAI_API_KEY: 'k', ANALYSIS_ENSEMBLE: 'true' },
      gemini
    )
    expect(candidate?.provider).not.toBe('gemini')
  })

  it('照合先を明示指定できる', () => {
    const candidate = resolveCrossCheckCandidate(
      {
        GEMINI_API_KEY: 'k',
        ANTHROPIC_API_KEY: 'k',
        OPENAI_API_KEY: 'k',
        ANALYSIS_ENSEMBLE_PROVIDER: 'openai',
        ANALYSIS_ENSEMBLE_MODEL: 'gpt-5.2',
      },
      gemini
    )
    expect(candidate).toEqual({ provider: 'openai', model: 'gpt-5.2' })
  })

  it('照合先にprimaryと同じプロバイダを指定した場合は無効になる', () => {
    expect(
      resolveCrossCheckCandidate(
        { GEMINI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', ANALYSIS_ENSEMBLE_PROVIDER: 'gemini' },
        gemini
      )
    ).toBeNull()
  })

  it('照合先に指定したプロバイダのキーがなければ無効になる', () => {
    expect(
      resolveCrossCheckCandidate(
        { GEMINI_API_KEY: 'k', ANTHROPIC_API_KEY: 'k', ANALYSIS_ENSEMBLE_PROVIDER: 'openai' },
        gemini
      )
    ).toBeNull()
  })
})

describe('kosekiResultSchema', () => {
  const validPerson = {
    id: 'abuki_gunichi_1881',
    generation: 1,
    sex: 'male',
    name: { surname: '阿吹', given_name: '軍一' },
    name_original: null,
    unreadable: [],
    birth: { original_date: '明治十四年', date: '1881-06-29', place: null },
    death: { original_date: null, date: null, place: null },
    relation_to_family_head: '夫',
  }

  const validRegistry = {
    id: 'r1',
    registered_domicile: '広島県福山市○○町一丁目1番地',
    head_of_family: '阿吹 軍一',
    registry_type: 'revised',
    member_ids: ['abuki_gunichi_1881'],
  }

  it('正しい解析結果を受理する', () => {
    const result = kosekiResultSchema.safeParse({
      registries: [validRegistry],
      people: [validPerson],
      families: [
        {
          id: 'f1',
          parents: ['abuki_gunichi_1881'],
          children: [],
          marriage_date: { original_date: null, date: null },
          divorce_date: { original_date: null, date: null },
          relation_type: 'blood',
        },
      ],
    })
    expect(result.success).toBe(true)
  })

  it('不正なenum値・欠損フィールドを拒否する', () => {
    expect(
      kosekiResultSchema.safeParse({
        registries: [],
        people: [{ ...validPerson, sex: 'unknown' }],
        families: [],
      }).success
    ).toBe(false)
    expect(
      kosekiResultSchema.safeParse({ registries: [], people: [{ id: 'x' }], families: [] }).success
    ).toBe(false)
    expect(kosekiResultSchema.safeParse({ people: [] }).success).toBe(false)
  })

  it('本籍が読み取れない戸籍も受理する（記載がないことは正常）', () => {
    const result = kosekiResultSchema.safeParse({
      registries: [{ ...validRegistry, registered_domicile: null, head_of_family: null, registry_type: null }],
      people: [validPerson],
      families: [],
    })
    expect(result.success).toBe(true)
  })

  it('読み取りに失敗した項目を受け取れる（要件v1.1 4.4）', () => {
    const result = kosekiResultSchema.safeParse({
      registries: [validRegistry],
      people: [
        {
          ...validPerson,
          name_original: '阿吹 軍一',
          unreadable: ['birth_date', 'relation_to_family_head'],
        },
      ],
      families: [],
    })
    expect(result.success).toBe(true)
  })

  it('読み取り失敗のキーが想定外なら拒否する', () => {
    expect(
      kosekiResultSchema.safeParse({
        registries: [validRegistry],
        people: [{ ...validPerson, unreadable: ['本籍'] }],
        families: [],
      }).success
    ).toBe(false)
  })

  it('戸籍の種別が想定外の値なら拒否する', () => {
    expect(
      kosekiResultSchema.safeParse({
        registries: [{ ...validRegistry, registry_type: '改製原戸籍' }],
        people: [validPerson],
        families: [],
      }).success
    ).toBe(false)
  })

  // registries が抜けると本籍が丸ごと落ちるため、必須であることを固定する
  it('registries が欠けていれば拒否する', () => {
    expect(
      kosekiResultSchema.safeParse({ people: [validPerson], families: [] }).success
    ).toBe(false)
  })
})

describe('sanitizeFamilyTreeData', () => {
  it('重複idの人物と未知idを参照する家族をクリーンアップする', () => {
    const data: FamilyTreeData = {
      people: [
        {
          id: 'p1',
          generation: 1,
          sex: null,
          name: { surname: 'a', given_name: 'b' },
          birth: { original_date: null, date: null, place: null },
          death: { original_date: null, date: null, place: null },
        },
        {
          id: 'p1', // 重複
          generation: 2,
          sex: null,
          name: { surname: 'c', given_name: 'd' },
          birth: { original_date: null, date: null, place: null },
          death: { original_date: null, date: null, place: null },
        },
      ],
      families: [
        {
          id: 'f1',
          parents: ['ghost'], // 未知id → 親0人になり家族ごと除外
          children: ['p1'],
          marriage_date: { original_date: null, date: null },
          divorce_date: { original_date: null, date: null },
          relation_type: 'blood',
        },
      ],
    }
    const result = sanitizeFamilyTreeData(data)
    // id が同じでも中身の違う別人は、id を付け直して残す（以前は2人目を捨て、人が黙って消えていた）
    expect(result.people.map(p => [p.id, p.name.surname])).toEqual([['p1', 'a'], ['p1_2', 'c']])
    expect(result.families).toHaveLength(0)
  })

  it('中身まで同じ重複は1人にまとめる', () => {
    const person = {
      id: 'kono_taro_unknown', generation: 1, sex: null, name: { surname: '甲野', given_name: '太郎' },
      birth: { original_date: null, date: null, place: null }, death: { original_date: null, date: null, place: null },
    }
    const result = sanitizeFamilyTreeData({ people: [person, { ...person }], families: [] })
    expect(result.people).toHaveLength(1)
  })
})

describe('sanitizeFamilyTreeData: 戸籍', () => {
  const person = {
    id: 'a',
    generation: 1,
    sex: null,
    name: { surname: '阿吹', given_name: '軍一' },
    birth: { original_date: null, date: null, place: null },
    death: { original_date: null, date: null, place: null },
  }

  it('未知の人物idを参照する戸籍から、その参照だけを除去する', () => {
    const result = sanitizeFamilyTreeData({
      people: [person],
      families: [],
      registries: [
        {
          id: 'r1',
          registered_domicile: '広島県福山市一丁目1番地',
          head_of_family: '阿吹 軍一',
          registry_type: 'current',
          member_ids: ['a', 'missing'],
        },
      ],
    })
    expect(result.registries).toHaveLength(1)
    expect(result.registries![0].member_ids).toEqual(['a'])
  })

  it('記載人物が0人になっても戸籍自体は残す（本籍だけでも情報として意味がある）', () => {
    const result = sanitizeFamilyTreeData({
      people: [person],
      families: [],
      registries: [
        {
          id: 'r1',
          registered_domicile: '広島県福山市一丁目1番地',
          head_of_family: null,
          registry_type: null,
          member_ids: ['missing'],
        },
      ],
    })
    expect(result.registries).toHaveLength(1)
    expect(result.registries![0].registered_domicile).toBe('広島県福山市一丁目1番地')
  })

  it('重複したidの戸籍を除外する', () => {
    const base = {
      registered_domicile: '広島県福山市一丁目1番地',
      head_of_family: null,
      registry_type: null,
      member_ids: [],
    }
    const result = sanitizeFamilyTreeData({
      people: [person],
      families: [],
      registries: [
        { id: 'r1', ...base },
        { id: 'r1', ...base },
      ],
    })
    expect(result.registries).toHaveLength(1)
  })

  it('戸籍がないデータ（v1形式）でも落ちない', () => {
    const result = sanitizeFamilyTreeData({ people: [person], families: [] })
    expect(result.registries).toBeUndefined()
    expect(result.people).toHaveLength(1)
  })
})

describe('sanitizeFamilyTreeData: ログに戸籍の中身を出さない', () => {
  it('除外した人物・戸籍の氏名・本籍・id をログに出さず、件数だけを出す', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const person = (id: string, given: string) => ({
      id,
      generation: 1,
      sex: null,
      name: { surname: '甲野', given_name: given },
      birth: { original_date: null, date: null, place: '東京都千代田区' },
      death: { original_date: null, date: null, place: null },
    })
    sanitizeFamilyTreeData({
      people: [person('', '太郎'), person('kono_hanako', '花子'), person('kono_hanako', '花子')],
      families: [
        {
          id: 'kono_family',
          parents: ['kono_ichiro'],
          children: ['kono_hanako'],
          marriage_date: { original_date: null, date: null },
          divorce_date: { original_date: null, date: null },
          relation_type: 'blood',
        },
      ],
      registries: [
        { id: '', registered_domicile: '東京都千代田区一番町1番地', head_of_family: '甲野 一郎', registry_type: null, member_ids: [] },
        { id: 'kono_reg', registered_domicile: '東京都千代田区一番町1番地', head_of_family: null, registry_type: null, member_ids: ['kono_jiro'] },
      ],
    })
    const logged = warn.mock.calls.map(call => call.map(part => (typeof part === 'string' ? part : JSON.stringify(part))).join(' ')).join('\n')
    expect(warn).toHaveBeenCalledTimes(1)
    for (const secret of ['甲野', '太郎', '花子', '一郎', '千代田', 'kono']) {
      expect(logged).not.toContain(secret)
    }
    expect(logged).toContain('idが空の人物 1件')
    expect(logged).toContain('idが空の戸籍 1件')
    warn.mockRestore()
  })
})

describe('続柄の定義が、指示・各社のスキーマで食い違わない', () => {
  // 続柄を「父母との続柄」と「夫婦・戸主としての立場」のどちらで読むかが曖昧だと、
  // 同じ書類でも人によって「長女」と「妻」に割れる（見本の甲野春子で実際に起きた）。
  // 指示文・Gemini 用スキーマ・共通スキーマ（Claude・GPT と検証に使う）の説明を揃える
  const geminiPeople = KOSEKI_RESPONSE_SCHEMA.properties?.people?.items?.properties
  const zodPerson = kosekiResultSchema.shape.people.element.shape

  it('Gemini 用と共通スキーマの説明が同じ', () => {
    expect(geminiPeople?.relation_to_family_head?.description).toBe(
      zodPerson.relation_to_family_head.description
    )
  })

  it('父母との続柄として定義し、夫・妻・筆頭者・戸主を例に挙げない', () => {
    const description = zodPerson.relation_to_family_head.description ?? ''
    expect(description).toContain('父母との続柄')
    const examples = description.match(/例:([^）]*)）/)?.[1] ?? ''
    for (const role of ['"夫"', '"妻"', '"筆頭者"', '"戸主"']) expect(examples).not.toContain(role)
    expect(KOSEKI_SYSTEM_INSTRUCTION).toContain('**relation_to_family_head**: 父母との続柄')
  })
})

describe('子のいない夫婦の婚姻日を落とさない', () => {
  // 家族を「親とその子の組み合わせ」とだけ定義していたため、子のいない夫婦（見本Aの愛子と丙山健一）の
  // 婚姻日（昭和60年4月1日）が、関係の編集にも家系図にも出なかった
  it('子のいない夫婦も family にすること、婚姻日をどちらの身分事項からも読むことを指示している', () => {
    expect(KOSEKI_SYSTEM_INSTRUCTION).toContain('子のいない夫婦も、婚姻の記載があれば family を作る')
    expect(KOSEKI_SYSTEM_INSTRUCTION).toContain('婚姻日・離婚日は、夫婦どちらの身分事項に書かれていても読み取り')
  })
})

describe('Gemini 用スキーマの必須項目が、共通スキーマの検査と一致する', () => {
  // 食い違うと、Gemini が省いてよい項目を省いた正しい回答を、共通スキーマの検査が丸ごと捨てる
  type Shape = { properties?: Record<string, Shape>; items?: Shape; required?: string[] }
  const gemini = KOSEKI_RESPONSE_SCHEMA as unknown as Shape
  const requiredOf = (shape: Shape | undefined) => [...(shape?.required ?? [])].sort()
  const zodKeys = (shape: { shape: Record<string, unknown> }) => Object.keys(shape.shape).sort()

  it('人物', () => {
    expect(requiredOf(gemini.properties?.people?.items)).toEqual(zodKeys(kosekiResultSchema.shape.people.element))
  })
  it('家族', () => {
    expect(requiredOf(gemini.properties?.families?.items)).toEqual(zodKeys(kosekiResultSchema.shape.families.element))
  })
})
