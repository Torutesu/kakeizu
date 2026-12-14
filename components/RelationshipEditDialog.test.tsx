import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { RelationshipEditDialog } from './RelationshipEditDialog'
import { processFamilyData } from '../utils/familyDataProcessor'

it('再婚時は誰の子かを選ぶまで追加せず、選んだ家族だけを更新する', () => {
  const date = { date: null, original_date: null, place: null }
  const { persons, families } = processFamilyData({
    people: ['a','b','c','d'].map(id => ({ id, generation: id === 'd' ? 2 : 1, sex: null,
      name: { surname: '', given_name: id }, birth: date, death: date })),
    families: ['b','c'].map(id => ({ id, parents: ['a', id], children: [], relation_type: 'blood',
      marriage_date: date, divorce_date: date })),
  })
  const update = vi.fn()
  render(<RelationshipEditDialog person={persons[0]} availablePersons={persons} families={families}
    isOpen onClose={vi.fn()} onUpdateFamily={update} onAddFamily={vi.fn()} onDeleteFamily={vi.fn()} />)
  fireEvent.change(document.querySelector('[data-child-person]')!, { target: { value: 'd' } })
  const add = document.querySelector<HTMLButtonElement>('[data-add-child]')!
  expect(add.disabled).toBe(true)
  fireEvent.change(document.querySelector('[data-child-target]')!, { target: { value: 'family:c' } })
  fireEvent.click(add)
  expect(update).toHaveBeenCalledOnce()
  expect(update).toHaveBeenCalledWith('c', { children: [expect.objectContaining({ id: 'd' })] })
})
