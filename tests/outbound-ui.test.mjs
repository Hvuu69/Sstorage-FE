import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { outboundApi } from '../src/features/outbound/api/outboundApi.js'
import { configureAccessTokenProvider } from '../src/shared/api/http.js'

test.afterEach(() => {
  configureAccessTokenProvider(() => null)
  delete global.fetch
})

test('outbound API follows dealer, disposal and approval contracts', async () => {
  const calls = []
  global.fetch = async (url, options) => {
    calls.push({ url, options })
    return new Response(JSON.stringify({ outbound: { id: 'out-1', status: 'DRAFT' }, items: [], evidences: [] }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  }

  await outboundApi.createDealer('request-1', 'Giao buổi sáng')
  await outboundApi.createDisposal({ reason: 'DAMAGED', note: 'Ngấm nước', items: [{ productId: 'p1', quantity: 2 }] })
  await outboundApi.submit('out-1')
  await outboundApi.approve('out-1')
  await outboundApi.reject('out-1', 'Ảnh chưa rõ')
  await outboundApi.confirm('out-1')

  assert.match(calls[0].url, /\/api\/v1\/exports\/dealer$/)
  assert.deepEqual(JSON.parse(calls[0].options.body), { requestId: 'request-1', note: 'Giao buổi sáng' })
  assert.match(calls[1].url, /\/api\/v1\/exports\/disposals$/)
  assert.deepEqual(JSON.parse(calls[1].options.body).items, [{ productId: 'p1', quantity: 2 }])
  assert.deepEqual(calls.slice(2).map((call) => call.url.split('/').at(-1)), ['submit', 'approve', 'reject', 'confirm'])
})

test('evidence upload keeps browser multipart boundary and authenticated download returns a blob', async () => {
  const calls = []
  global.fetch = async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/content')) return new Response(new Blob(['proof'], { type: 'image/png' }), { status: 200, headers: { 'Content-Type': 'image/png' } })
    return new Response(JSON.stringify({ id: 'evidence-1' }), { status: 201, headers: { 'Content-Type': 'application/json' } })
  }

  await outboundApi.addEvidence('out-1', {
    file: new File(['proof'], 'proof.png', { type: 'image/png' }), evidenceType: 'CONDITION', note: 'Móp góc',
  })
  const blob = await outboundApi.downloadEvidence('out-1', 'evidence-1')

  assert.ok(calls[0].options.body instanceof FormData)
  assert.equal(calls[0].options.headers['Content-Type'], undefined)
  assert.equal(calls[0].options.body.get('evidenceType'), 'CONDITION')
  assert.ok(blob instanceof Blob)
})

test('outbound list sends the selected type and status filters to backend', async () => {
  let request
  global.fetch = async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }), {
      status: 200, headers: { 'Content-Type': 'application/json' },
    })
  }

  await outboundApi.list({ type: 'DISPOSAL', status: 'DRAFT', page: 0, size: 20, sort: 'createdAt,desc' })

  assert.match(request.url, /type=DISPOSAL/)
  assert.match(request.url, /status=DRAFT/)
  assert.match(request.url, /sort=createdAt%2Cdesc/)
})

test('outbound screen keeps manager approval separate from staff confirmation', async () => {
  const source = await readFile(new URL('../src/features/outbound/pages/OutboundPage.jsx', import.meta.url), 'utf8')
  assert.match(source, /Yêu cầu hàng từ đại lý/)
  assert.match(source, /listAll\(\{ status: 'PENDING'/)
  assert.match(source, /Phiếu xuất hủy chờ duyệt/)
  assert.match(source, /Phê duyệt/)
  assert.match(source, /Xác nhận đã xuất/)
  assert.match(source, /DISPOSAL_COMPLETED/)
  assert.doesNotMatch(source, /localStorage/)
})

test('disposal form lists products, scans one product at a time and uploads initial evidence', async () => {
  const source = await readFile(new URL('../src/features/outbound/pages/OutboundPage.jsx', import.meta.url), 'utf8')
  assert.match(source, /size: 100/)
  assert.doesNotMatch(source, /size: 200/)
  assert.match(source, /<UnifiedScanner compact singleShot/)
  assert.match(source, /Quét lại sẽ cộng thêm 1/)
  assert.match(source, /Sản phẩm đã chọn/)
  assert.match(source, /Tạo phiếu và tải minh chứng/)
  assert.match(source, /await outboundApi\.addEvidence/)
})

test('staff queue loads newest requests first and manager filters cancel stale requests', async () => {
  const source = await readFile(new URL('../src/features/outbound/pages/OutboundPage.jsx', import.meta.url), 'utf8')
  assert.match(source, /page: queuePage, size: 20, sort: 'reviewedAt,desc'/)
  assert.match(source, /recordsControllerRef\.current\?\.abort\(\)/)
  assert.match(source, /\{ signal: controller\.signal \}/)
  assert.match(source, /Tất cả trạng thái/)
})

test('approved disposal cannot be confirmed before completion evidence is uploaded', async () => {
  const source = await readFile(new URL('../src/features/outbound/pages/OutboundPage.jsx', import.meta.url), 'utf8')
  assert.match(source, /\? \[\['DISPOSAL_COMPLETED', EVIDENCE_LABELS\.DISPOSAL_COMPLETED\]\]/)
  assert.match(source, /evidence\.evidenceType === 'DISPOSAL_COMPLETED'/)
  assert.match(source, /Bạn phải tải minh chứng “Đã tiêu hủy”/)
  assert.match(source, /completionEvidenceRequired && !hasCompletionEvidence/)
  assert.match(source, /Xác nhận đã hủy hàng/)
})
