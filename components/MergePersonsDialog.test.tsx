import { render, screen, fireEvent } from '@testing-library/react'
import { describe, it, expect, vi } from 'vitest'
import { MergePersonsDialog } from './MergePersonsDialog'
import { processFamilyData } from '../utils/familyDataProcessor'

describe('人物照合の根拠', () => {
  it('双方の原文と出典を提示し、利用者の操作まで統合しない', () => {
    const { persons } = processFamilyData({ people: ['a', 'b'].map((id, i) => ({ id, generation: 1, sex: null,
      name: { surname: i ? '' : '甲野', given_name: '太郎' },
      birth: { date: '1927-10-06', original_date: '昭和二年十月六日', place: null },
      death: { date: null, original_date: null, place: null }, extracted_evidence: ['父は甲野一郎'],
    })), families: [] })
    const onMerge = vi.fn()
    render(<MergePersonsDialog isOpen onClose={() => {}} persons={persons} candidates={[{keepId:'a',dropId:'b',reason:'姓未確定'}]} basePerson={null} onMerge={onMerge} renderSources={p => <button data-source={p.id}>原本</button>} />)
    expect(document.querySelectorAll('[data-merge-evidence]')).toHaveLength(2)
    expect(document.querySelectorAll('[data-source]')).toHaveLength(2)
    expect(screen.getAllByText(/昭和二年十月六日/)).toHaveLength(2)
    expect(onMerge).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'まとめる' }))
    expect(onMerge).toHaveBeenCalledWith('a', 'b')
  })
})
