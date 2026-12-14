import { expect, test } from '@playwright/test'
test('後続ページが未完了でも人物カードを表示し、失敗後も下書きを残す', async ({page})=>{
  let finish=false
  const person={id:'sample-person',generation:null,sex:'male',name:{surname:'架空',given_name:'太郎'},birth:{original_date:null,date:null,place:null},death:{original_date:null,date:null,place:null}}
  const data={people:[person],families:[]}
  await page.route('**/api/analyze-koseki**', async route=>{
    if(finish) await route.fulfill({status:422,json:{success:false,data,fileIds:['sample'],error:'後続ページが未完了です'}})
    else await route.fulfill({status:202,json:{pending:true,data,fileIds:['sample'],progress:{completed:1,total:3}}})
  })
  await page.goto('/e2e-fixture?draft=1')
  await expect(page.locator('[data-hydrated="true"]')).toBeAttached()
  await page.locator('[data-resume-koseki-all]').click()
  await page.getByRole('button',{name:'順に取り込む',exact:true}).click()
  await expect(page.locator('[data-analysis-pages]')).toHaveAttribute('data-completed','1')
  await expect(page.locator('[data-person-card][data-person-id="sample-person"]')).toBeVisible()
  await expect(page.locator('[data-batch-progress]')).toHaveAttribute('data-completed','0')
  finish=true
  await expect(page.locator('[data-batch-progress]')).toHaveAttribute('data-failed','1')
  await expect(page.locator('[data-person-card]')).toHaveCount(1)
})

test('固定モデルの選択肢を限定し、再課金を取り消したら送信しない', async ({ page }) => {
  let requests = 0
  await page.route('**/api/analyze-koseki**', route => {
    requests++
    return route.abort()
  })
  await page.goto('/e2e-fixture?draft=1')
  await page.locator('[data-reanalyze-menu]').click()
  await expect(page.locator('[data-analysis-choice]')).toHaveCount(2)
  await expect(page.locator('[data-analysis-choice="resume"]')).toBeVisible()
  await page.locator('[data-analysis-choice="force"]').click()
  await page.locator('[data-confirm-cancel]').click()
  await expect(page.locator('[data-confirm-cancel]')).toHaveCount(0)
  // 確認を閉じた後も画面全体に操作ロックが残る不具合を検出する。
  await page.locator('[data-reanalyze-menu]').click({ timeout: 3500 })
  await expect(page.locator('[data-analysis-choice="resume"]')).toBeVisible()
  expect(requests).toBe(0)
})
