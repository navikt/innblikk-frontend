import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.route('**/api/bigquery/**', (route) => route.fulfill({ json: { data: [] } }))
  await page.route('**/api/bigquery/websites', (route) =>
    route.fulfill({
      json: {
        data: [{ id: 'site-1', name: 'Test Site', domain: 'test.nav.no', teamId: 'team-1' }],
      },
    }),
  )
  await page.route('**/api/backend/user-settings', (route) => route.fulfill({ json: { settings: {} } }))
  await page.route('**/api/user/me', (route) =>
    route.fulfill({ status: 401, json: { message: 'Not authenticated in this test' } }),
  )
})

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
  { width: 320, height: 568 },
]) {
  test(`period selection works within a ${viewport.width}px viewport`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto('/trafikkanalyse?websiteId=site-1&period=last_7_days')
    const trigger = page.getByRole('button', { name: /^Periode:/ })
    await trigger.click()
    const editor = page.getByRole('dialog', { name: 'Velg periode', exact: true })
    await expect(editor).toBeVisible()
    const bounds = await editor.boundingBox()
    expect(bounds).not.toBeNull()
    expect(bounds!.x).toBeGreaterThanOrEqual(0)
    expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width)
    expect(bounds!.y).toBeGreaterThanOrEqual(0)
    expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height)

    const selected = editor.getByRole('button', { pressed: true })
    await expect(selected).toHaveText('Siste 7 dager')
    await expect(selected.locator('svg')).toHaveCount(1)
    await expect(selected).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(editor).not.toContainText('Fra første svar')
    await expect(editor).not.toContainText('slettes')
    await expect(editor).not.toContainText('90 dager')
    await expect(editor.getByRole('button', { name: 'Avbryt', exact: true })).toHaveCount(0)
    await expect(editor.getByRole('textbox', { name: 'Fra', exact: true })).toHaveValue('')
    await expect(editor.getByRole('textbox', { name: 'Til', exact: true })).toHaveValue('')
    const apply = editor.getByRole('button', { name: 'Velg periode', exact: true })
    await expect(apply).toBeEnabled()
    await apply.focus()
    await page.keyboard.press('Enter')
    await expect(editor.getByRole('textbox', { name: 'Fra', exact: true })).toBeFocused()
    await expect(editor.getByRole('textbox', { name: 'Fra', exact: true })).toHaveAttribute('aria-invalid', 'true')
    await expect(editor.getByRole('textbox', { name: 'Til', exact: true })).toHaveAttribute('aria-invalid', 'true')
    await expect(editor).toContainText('Velg en fra-dato.')
    await expect(editor).toContainText('Velg en til-dato.')
    await expect(page).toHaveURL(/period=last_7_days/)
    await editor.getByRole('button', { name: 'Siste 3 måneder', exact: true }).click()
    await expect(editor).not.toBeVisible()
    await expect(trigger).toHaveText('Siste 3 måneder')
    await expect(trigger).toBeFocused()
    await expect(page).toHaveURL(/period=last_90_days/)
    await trigger.click()
    await expect(editor.getByRole('button', { pressed: true })).toHaveText('Siste 3 måneder')
    await expect(editor).toContainText('3 måneder tilsvarer 90 dager.')

    await editor.getByRole('textbox', { name: 'Fra', exact: true }).fill('06.12.2026')
    await editor.getByRole('textbox', { name: 'Til', exact: true }).fill('06.12.2026')
    await editor.getByRole('button', { name: 'Velg periode', exact: true }).click()
    await expect(trigger).toHaveText('06.12.2026 – 06.12.2026')
    await expect(trigger).toBeFocused()
    await expect(page).toHaveURL(/period=custom/)
    const params = new URL(page.url()).searchParams
    expect(params.get('websiteId')).toBe('site-1')
    expect(params.get('from')).toBe('2026-12-06')
    expect(params.get('to')).toBe('2026-12-06')
    await trigger.click()
    await expect(editor.getByRole('textbox', { name: 'Fra', exact: true })).toHaveValue('06.12.2026')
    await expect(editor.getByRole('textbox', { name: 'Til', exact: true })).toHaveValue('06.12.2026')
  })
}

test('calendar Escape preserves the period editor and a second Escape closes it', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/trafikkanalyse?websiteId=site-1&period=last_7_days')
  const trigger = page.getByRole('button', { name: /^Periode:/ })
  await trigger.click()
  const editor = page.getByRole('dialog', { name: 'Velg periode', exact: true })
  const calendarTrigger = editor.getByRole('button', { name: 'Åpne datovelger' }).first()
  await calendarTrigger.click()
  await expect(page.getByRole('dialog')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(editor).toBeVisible()
  await expect(calendarTrigger).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(editor).not.toBeVisible()
  await expect(trigger).toBeFocused()
})
