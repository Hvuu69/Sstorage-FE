import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { aiForecastApi } from '../src/features/ai-forecast/api/aiForecastApi.js'
import { canAccessRoute, ROLES, routeByPath } from '../src/app/routeConfig.js'
import { configureAccessTokenProvider } from '../src/shared/api/http.js'
import {
  autoTitleFromMessage,
  createEmptyThread,
  extractSkuFromFilename,
  sortThreads,
} from '../src/features/ai-forecast/utils/chatThreads.js'

test.afterEach(() => {
  configureAccessTokenProvider(() => null)
  delete global.fetch
})

test('ai-forecast route is active and restricted to WAREHOUSE_MANAGER', () => {
  const route = routeByPath('/ai-forecast')
  assert.equal(route?.status, 'active')
  assert.equal(route?.module, 'ai-forecast')
  assert.equal(canAccessRoute(ROLES.WAREHOUSE_MANAGER, '/ai-forecast'), true)
  assert.equal(canAccessRoute(ROLES.DEALER, '/ai-forecast'), false)
})

test('aiForecastApi sends flexible horizon_days forecast, risk alerts, and chat to BE proxy', async () => {
  const calls = []
  configureAccessTokenProvider(() => 'manager-jwt')
  global.fetch = async (url, options) => {
    calls.push({ url, method: options.method ?? 'GET', body: options.body, auth: options.headers.Authorization })
    return new Response(JSON.stringify({ ok: true, items: [], daily_forecasts: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  await aiForecastApi.forecast({ sku_id: 'P0001', warehouse_id: 'S001', horizon_days: 45, lead_time_days: 7 })
  await aiForecastApi.listRiskAlerts({ risk_level: 'CRITICAL_STOCKOUT', limit: 20 })
  const fiftyContextSkus = Array.from({ length: 50 }, (_, idx) => ({
    sku_id: `SW-TEST-${String(idx + 1).padStart(3, '0')}`,
    warehouse_id: 'MAIN_WMS',
  }))
  await aiForecastApi.chat({
    message: 'Đề xuất xử lý cho 50 sản phẩm trên?',
    default_horizon_days: 14,
    context_skus: fiftyContextSkus,
  })

  assert.match(calls[0].url, /\/api\/v1\/ml\/forecast$/)
  assert.equal(calls[0].method, 'POST')
  assert.equal(calls[0].auth, 'Bearer manager-jwt')
  assert.equal(JSON.parse(calls[0].body).horizon_days, 45)

  assert.match(calls[1].url, /\/api\/v1\/ml\/risk-alerts\?/)
  assert.match(calls[1].url, /risk_level=CRITICAL_STOCKOUT/)

  assert.match(calls[2].url, /\/api\/v1\/ml\/chat$/)
  assert.equal(calls[2].method, 'POST')
  const chatPayload = JSON.parse(calls[2].body)
  assert.equal(chatPayload.message, 'Đề xuất xử lý cho 50 sản phẩm trên?')
  assert.equal(chatPayload.context_skus.length, 50)
  assert.deepEqual(chatPayload.context_skus[0], { sku_id: 'SW-TEST-001', warehouse_id: 'MAIN_WMS' })
  assert.deepEqual(chatPayload.context_skus[49], { sku_id: 'SW-TEST-050', warehouse_id: 'MAIN_WMS' })
})

test('FormattedChatMessage renders bold and markdown tables cleanly without raw ** or backticks and uses Smart WH labels', async () => {
  const server = await createServer({ server: { middlewareMode: true }, appType: 'custom' })
  try {
    const mod = await server.ssrLoadModule('/src/features/ai-forecast/components/WmsChatWidget.jsx')
    const fmtMod = await server.ssrLoadModule('/src/features/ai-forecast/components/chatFormat.js')
    const { FormattedChatMessage } = mod
    const { QUICK_PROMPT_POOL, QUICK_PROMPTS, pickQuickPrompts } = fmtMod

    // Ensure pool has 12-16 distinct operational prompts and excludes LightGBM/XGBoost comparisons
    assert.ok(QUICK_PROMPT_POOL.length >= 12 && QUICK_PROMPT_POOL.length <= 16)
    assert.equal(new Set(QUICK_PROMPT_POOL).size, QUICK_PROMPT_POOL.length)
    assert.ok(QUICK_PROMPT_POOL.every((q) => !/lightgbm|xgboost|so sánh|mae|rmse|wms/i.test(q)))
    assert.equal(QUICK_PROMPTS.length, 4)

    // Verify 3 consecutive open/close cycles return 4 unique prompts with zero immediate repetition
    const open1 = pickQuickPrompts([], 4)
    const open2 = pickQuickPrompts(open1, 4)
    const open3 = pickQuickPrompts(open2, 4)
    for (const batch of [open1, open2, open3]) {
      assert.equal(batch.length, 4)
      assert.equal(new Set(batch).size, 4)
    }
    assert.equal(open2.filter((q) => open1.includes(q)).length, 0)
    assert.equal(open3.filter((q) => open2.includes(q)).length, 0)

    const sample = [
      'Tổng quan rủi ro tồn kho (Smart WH)',
      '- Tổng gợi ý nhập bổ sung: **1,266** đơn vị',
      '',
      '| SKU | Kho | Gợi ý nhập |',
      '|---|---|---|',
      '| **SW-BEP-001** | `MAIN_WMS` | **+120** |',
    ].join('\n')

    const html = renderToStaticMarkup(createElement(FormattedChatMessage, { text: sample }))
    assert.match(html, /<strong>1,266<\/strong>/)
    assert.match(html, /<strong>SW-BEP-001<\/strong>/)
    assert.match(html, /<table class="wh-chat-table">/)
    assert.doesNotMatch(html, /\*\*/)
    assert.doesNotMatch(html, /`/)
  } finally {
    await server.close()
  }
})

test('chatThreads helpers manage threads, pin sorting, auto-titles, and SKU filename extraction', () => {
  const t1 = createEmptyThread('Luồng 1')
  const t2 = createEmptyThread('Luồng 2')
  t1.pinned = true
  t1.updatedAt = '2026-12-10T01:00:00Z'
  t2.updatedAt = '2026-12-16T01:00:00Z'
  const sorted = sortThreads([t2, t1])
  assert.equal(sorted[0].id, t1.id)

  assert.equal(autoTitleFromMessage('Dự báo mã SW-BEP-001 trong 14 ngày tới'), 'Dự báo mã SW-BEP-001 trong 14 ngày tới')
  assert.equal(autoTitleFromMessage('', [{ name: 'qr.png', detected_code: 'SW-BEP-001' }]), 'Tra cứu ảnh: SW-BEP-001')
  assert.equal(extractSkuFromFilename('anh_SW-CHAMSOC-004_kho.jpg'), 'SW-CHAMSOC-004')
  assert.equal(extractSkuFromFilename('photo.png'), null)
})

test('aiForecastApi persistent session and user memory endpoints call BE proxy with HTTP methods', async () => {
  const calls = []
  configureAccessTokenProvider(() => 'staff-jwt')
  global.fetch = async (url, options) => {
    calls.push({ url, method: options.method ?? 'GET', body: options.body, auth: options.headers.Authorization })
    return new Response(JSON.stringify({ ok: true, sessions: [], memories: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  await aiForecastApi.listChatSessions({ user_id: 'u-1', limit: 30 })
  await aiForecastApi.createChatSession({ user_id: 'u-1', title: 'Phiên sáng' })
  await aiForecastApi.getChatSession('sess-123', { user_id: 'u-1' })
  await aiForecastApi.updateChatSession('sess-123', { user_id: 'u-1', pinned: true })
  await aiForecastApi.deleteChatSession('sess-123', { user_id: 'u-1' })
  await aiForecastApi.listUserMemories({ user_id: 'u-1', active_only: true })
  await aiForecastApi.upsertUserMemory({ user_id: 'u-1', memory_key: 'k', memory_value: 'v' })
  await aiForecastApi.deleteUserMemory(9, { user_id: 'u-1' })

  assert.match(calls[0].url, /\/api\/v1\/ml\/chat\/sessions\?/)
  assert.equal(calls[0].method, 'GET')
  assert.match(calls[1].url, /\/api\/v1\/ml\/chat\/sessions$/)
  assert.equal(calls[1].method, 'POST')
  assert.match(calls[2].url, /\/api\/v1\/ml\/chat\/sessions\/sess-123\?/)
  assert.equal(calls[2].method, 'GET')
  assert.match(calls[3].url, /\/api\/v1\/ml\/chat\/sessions\/sess-123$/)
  assert.equal(calls[3].method, 'PATCH')
  assert.match(calls[4].url, /\/api\/v1\/ml\/chat\/sessions\/sess-123\?/)
  assert.equal(calls[4].method, 'DELETE')
  assert.match(calls[5].url, /\/api\/v1\/ml\/chat\/memories\?/)
  assert.equal(calls[5].method, 'GET')
  assert.match(calls[6].url, /\/api\/v1\/ml\/chat\/memories$/)
  assert.equal(calls[6].method, 'POST')
  assert.match(calls[7].url, /\/api\/v1\/ml\/chat\/memories\/9\?/)
  assert.equal(calls[7].method, 'DELETE')
})
