import { createHmac } from 'node:crypto'
import { expect, test } from '@playwright/test'

const fixtureJson = process.env.BEP20_BROWSER_FIXTURE
const api = 'http://127.0.0.1:18120/api'

test('BEP20 checkout recovers from quota pressure and reflects signed approval', async ({ page, request }) => {
  test.skip(!fixtureJson, 'Requires the isolated BEP20 fixture.')
  test.setTimeout(60_000)
  const fixture = JSON.parse(fixtureJson!) as {
    txHash: string
    address: string
    token: string
  }

  await page.goto('/login')
  await page.locator('#email').fill('bep20-browser@cash4us.example')
  await page.locator('#password').fill('Synthetic-Bep20-Release2!')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await page.goto('/packages/bep20-release-qa')
  await page.getByRole('button', { name: 'Continue to Payment' }).click()
  await expect(page).toHaveURL(/\/payment$/)
  await expect(page.getByRole('option', { name: 'BEP20' })).toHaveCount(1)
  await expect(page.getByRole('option', { name: 'TRC20' })).toHaveCount(0)

  const submit = page.getByRole('button', { name: 'Get payment instructions' })
  await page.route('**/payments/submit/', (route) => route.fulfill({
    status: 503,
    headers: { 'Retry-After': '60', 'Access-Control-Allow-Origin': 'http://127.0.0.1:18121' },
    json: { detail: 'BEP20 monitoring capacity is temporarily full.' },
  }), { times: 1 })
  await submit.click()
  await expect(page.getByText('BEP20 monitoring capacity is temporarily full.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Copy address' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Check active payment' }).click()
  await submit.click()
  await expect(page.getByText('Pending verification')).toBeVisible()
  await expect(page.getByText(fixture.address, { exact: true })).toBeVisible()

  const payload = JSON.stringify({
    subscriptionType: 'INCOMING_FUNGIBLE_TX',
    chain: 'bsc-mainnet',
    to: fixture.address,
    contractAddress: fixture.token,
    txId: fixture.txHash,
  })
  const webhook = (signature: string) => request.post(api + '/payments/webhooks/tatum/', {
    data: payload,
    headers: { 'Content-Type': 'application/json', 'x-payload-hash': signature },
  })
  expect((await webhook('invalid')).status()).toBe(401)
  const signature = createHmac('sha512', 'only-for-isolated-cash4us-browser-tests').update(payload).digest('base64')
  const approved = await webhook(signature)
  expect(approved.status()).toBe(200)
  expect(await approved.json()).toMatchObject({ verified: true })
  expect(await (await webhook(signature)).json()).not.toMatchObject({ verified: true })
  await page.getByRole('button', { name: 'Refresh status' }).click()
  await expect(page.getByText('Approved', { exact: true })).toBeVisible()
  await expect(page.getByText(/blockchain payment has been verified/i)).toBeVisible()
})
