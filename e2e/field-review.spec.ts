import { expect, test } from '@playwright/test'
import path from 'node:path'
test('選択範囲だけ再確認し、候補が違っても現在値を自動で変えない',async({page})=>{
 let requestBody:any
 await page.route('**/api/review-koseki-field**',async route=>{
  if(route.request().method()==='GET')return route.fulfill({path:path.join(process.cwd(),'e2e/live/fixtures/koseki-sample/a_zenbu_jiko.png'),contentType:'image/png'})
  requestBody=route.request().postDataJSON()
  await route.fulfill({json:{success:true,evidence:{id:'review-1',fileId:'sample',page:1,field:'birth_date',kind:'review',region:requestBody.region,value:null,uncertain:true,result:{candidates:[{subject:'架空の人物',value:'明治三十年六月二十九日',quote:'明治三十年六月二十九日出生',uncertain:false}],note:'原本との照合が必要です'}}}})
 })
 await page.goto('/e2e-fixture?review=1')
 await page.locator('[data-field-review-open="birth_date"]').click()
 await expect(page.locator('[data-review-canvas] img')).toBeVisible()
 await expect(page.locator('[data-review-run]')).toBeDisabled()
 const current=await page.locator('[data-review-current]').textContent()
 await page.getByRole('spinbutton',{name:'範囲width',exact:true}).fill('40')
 await page.locator('[data-review-run]').click()
 await expect(page.locator('[data-field-evidence-entry]')).toHaveCount(1)
 expect(requestBody.region.width).toBe(0.4)
 expect(requestBody).not.toHaveProperty('currentValue')
 await expect(page.locator('[data-review-current]')).toHaveText(current!)
 await page.locator('[data-field-evidence-entry] button').click()
 await expect(page.getByRole('spinbutton',{name:'範囲width',exact:true})).toHaveValue('40')
})
