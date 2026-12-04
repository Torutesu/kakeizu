import type { FamilyTreeData, ProcessedPerson, FamilyGroup } from './familyDataProcessor'

/** 戸籍ごとの相対世代を、親子・夫婦の関係に沿った表示世代へ揃える。原データは変更しない。 */
export function displayGenerations(data: { people: Pick<FamilyTreeData['people'][number], 'id' | 'generation'>[]; families: { parents: string[]; children: string[] }[] }): Map<string, number> {
  const root = new Map(data.people.map(p => [p.id, p.id]))
  const find = (id: string): string => {
    const parent = root.get(id)!
    if (parent === id) return id
    const result = find(parent)
    root.set(id, result)
    return result
  }
  for (const f of data.families) {
    const parents = f.parents.filter(id => root.has(id))
    for (const id of parents.slice(1)) root.set(find(id), find(parents[0]))
  }
  const levels = new Map<string, number>()
  for (const p of data.people) levels.set(find(p.id), Math.max(levels.get(find(p.id)) ?? 1, p.generation ?? 1))
  const edges = new Map([...levels.keys()].map(id => [id, new Set<string>()]))
  const degrees = new Map([...levels.keys()].map(id => [id, 0]))
  for (const f of data.families) {
    for (const p of f.parents.filter(id => root.has(id))) {
      for (const c of f.children.filter(id => root.has(id))) {
        const a = find(p), b = find(c)
        if (!edges.get(a)!.has(b)) {
          edges.get(a)!.add(b)
          degrees.set(b, degrees.get(b)! + 1)
        }
      }
    }
  }
  const queue = [...degrees.keys()].filter(id => degrees.get(id) === 0)
  let visited = 0
  for (let i = 0; i < queue.length; i++) {
    const a = queue[i]; visited++
    for (const b of edges.get(a)!) {
      levels.set(b, Math.max(levels.get(b)!, levels.get(a)! + 1))
      degrees.set(b, degrees.get(b)! - 1)
      if (degrees.get(b) === 0) queue.push(b)
    }
  }
  // 矛盾した循環から世代を捏造しない。従来値を維持して要確認の表示に委ねる。
  if (visited !== levels.size) return new Map(data.people.map(p => [p.id, p.generation ?? 1]))
  return new Map(data.people.map(p => [p.id, levels.get(find(p.id))!]))
}

/** 保存用の人物には触れず、描画専用のコピーだけ世代を揃える。 */
export function personsForDisplay(persons: ProcessedPerson[], families: FamilyGroup[]): ProcessedPerson[] {
  const generations = displayGenerations({ people: persons, families: families.map(f => ({
    parents: f.parents.map(p => p.id), children: f.children.map(p => p.id)
  })) })
  return persons.map(p => ({ ...p, generation: p.manualPosition ? p.generation : generations.get(p.id) ?? p.generation }))
}
