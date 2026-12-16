import test from 'node:test'
import assert from 'node:assert/strict'
import { canAccessRoute, ROLES, routeByPath } from '../src/app/routeConfig.js'
import { reportsApi } from '../src/features/reports/api/reportsApi.js'
import { configureAccessTokenProvider } from '../src/shared/api/http.js'
import {
  buildReportCsv,
  buildReportExcelHtml,
  filterReportItems,
  getDefaultApprovalForItem,
} from '../src/features/reports/utils/reportExport.js'

test.afterEach(() => {
  configureAccessTokenProvider(() => null)
  delete global.fetch
})

const SAMPLE_REPORT = {
  generated_at: '2026-12-09T15:30:00Z',
  system_name: 'Smart WH',
  warehouse_scope: 'MAIN_WMS',
  warehouse_scope_label: 'Kho chính (Smart WH)',
  horizon_days: 21,
  overview: {
    total_skus: 3,
    active_skus: 3,
    inactive_skus: 0,
    total_current_stock: 580,
    out_of_stock_count: 1,
    risk_distribution: {
      CRITICAL_STOCKOUT: 1,
      UNDERSTOCK: 0,
      OVERSTOCK: 1,
      HEALTHY: 1,
    },
    import_recommended_skus: 1,
    total_recommended_order_qty: 160,
    overstock_hold_skus: 1,
    total_overstock_units: 500,
    healthy_monitor_skus: 1,
    open_policy_alerts_count: 2,
  },
  forecast_summary: {
    horizon_days: 21,
    forecast_start_date: '2026-12-10',
    forecast_end_date: '2026-12-30',
    total_forecast_demand: 250,
    avg_daily_demand: 11.9,
    peak_daily_demand: 22.5,
    peak_demand_date: '2026-12-18',
  },
  flow_summary: {
    period_days: 21,
    inbound_qty: 300,
    outbound_qty: 210,
    net_stock_change: 90,
  },
  items: [
    {
      sku_id: 'SW-BEP-001',
      product_name: 'Nồi inox 3 đáy',
      category: 'Nhà bếp',
      warehouse_id: 'MAIN_WMS',
      warehouse_label: 'Kho chính (Smart WH)',
      current_stock: 0,
      is_out_of_stock: true,
      minimum_quantity: 20,
      maximum_quantity: 200,
      safety_stock: 15,
      lead_time_days: 7,
      days_of_supply: 0,
      total_forecast_demand: 145,
      avg_daily_forecast: 6.9,
      peak_daily_forecast: 12,
      period_inbound_qty: 50,
      period_outbound_qty: 90,
      period_stock_delta: -40,
      risk_level: 'CRITICAL_STOCKOUT',
      risk_label: 'Cạn hàng nghiêm trọng',
      recommended_order_qty: 160,
      recommended_action: 'Nhập khẩn cấp +160 đơn vị',
    },
    {
      sku_id: 'SW-DIEN-002',
      product_name: 'Ổ cắm thông minh',
      category: 'Điện gia dụng',
      warehouse_id: 'MAIN_WMS',
      warehouse_label: 'Kho chính (Smart WH)',
      current_stock: 500,
      is_out_of_stock: false,
      minimum_quantity: 30,
      maximum_quantity: 250,
      safety_stock: 20,
      lead_time_days: 5,
      days_of_supply: 125,
      total_forecast_demand: 42,
      avg_daily_forecast: 2,
      peak_daily_forecast: 4,
      period_inbound_qty: 200,
      period_outbound_qty: 40,
      period_stock_delta: 160,
      risk_level: 'OVERSTOCK',
      risk_label: 'Tồn dư thừa',
      recommended_order_qty: 0,
      recommended_action: 'Tạm ngừng nhập (0) · Ưu tiên đẩy xuất / điều chuyển nội bộ',
    },
    {
      sku_id: 'SW-VPP-003',
      product_name: 'Giấy in A4',
      category: 'Văn phòng phẩm',
      warehouse_id: 'MAIN_WMS',
      warehouse_label: 'Kho chính (Smart WH)',
      current_stock: 80,
      is_out_of_stock: false,
      minimum_quantity: 30,
      maximum_quantity: 200,
      safety_stock: 20,
      lead_time_days: 5,
      days_of_supply: 26.7,
      total_forecast_demand: 63,
      avg_daily_forecast: 3,
      peak_daily_forecast: 6.5,
      period_inbound_qty: 50,
      period_outbound_qty: 80,
      period_stock_delta: -30,
      risk_level: 'HEALTHY',
      risk_label: 'Ổn định',
      recommended_order_qty: 0,
      recommended_action: 'Duy trì theo dõi định kỳ (0)',
    },
  ],
}

test('/reports route is active in sidebar for WAREHOUSE_MANAGER and WAREHOUSE_STAFF', () => {
  const route = routeByPath('/reports')
  assert.equal(route?.status, 'active')
  assert.equal(route?.label, 'Báo cáo')
  assert.equal(route?.module, 'reports')
  assert.equal(canAccessRoute(ROLES.WAREHOUSE_MANAGER, '/reports'), true)
  assert.equal(canAccessRoute(ROLES.WAREHOUSE_STAFF, '/reports'), true)
  assert.equal(canAccessRoute(ROLES.DEALER, '/reports'), false)
})

test('reportsApi calls BE proxy /api/v1/ml/reports/inventory with flexible horizon_days', async () => {
  const calls = []
  configureAccessTokenProvider(() => 'mgr-jwt')
  global.fetch = async (url, options) => {
    calls.push({ url, auth: options.headers.Authorization })
    return new Response(JSON.stringify(SAMPLE_REPORT), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  await reportsApi.getInventoryReport({ horizon_days: 21, warehouse_id: 'MAIN_WMS' })
  assert.match(calls[0].url, /\/api\/v1\/ml\/reports\/inventory\?/)
  assert.match(calls[0].url, /horizon_days=21/)
  assert.match(calls[0].url, /warehouse_id=MAIN_WMS/)
  assert.equal(calls[0].auth, 'Bearer mgr-jwt')
})

test('filterReportItems filters accurately by stockStatus, riskLevel, and search without truncating', () => {
  assert.equal(filterReportItems(SAMPLE_REPORT.items, {}).length, 3)
  assert.deepEqual(
    filterReportItems(SAMPLE_REPORT.items, { stockStatus: 'OUT_OF_STOCK' }).map((i) => i.sku_id),
    ['SW-BEP-001'],
  )
  assert.deepEqual(
    filterReportItems(SAMPLE_REPORT.items, { riskLevel: 'OVERSTOCK' }).map((i) => i.sku_id),
    ['SW-DIEN-002'],
  )
  assert.deepEqual(
    filterReportItems(SAMPLE_REPORT.items, { search: 'giấy in' }).map((i) => i.sku_id),
    ['SW-VPP-003'],
  )
})

test('CSV and Excel exports include period, filters, manager approval columns, sign-off block, and exclude WMS & technical ML metrics', () => {
  const approvals = {}
  SAMPLE_REPORT.items.forEach((it) => {
    approvals[`${it.warehouse_id}::${it.sku_id}`] = getDefaultApprovalForItem(it)
  })
  approvals['MAIN_WMS::SW-BEP-001'].note = 'Ưu tiên nhập tuần này'

  const meta = {
    horizonDays: 21,
    riskLevel: '',
    stockStatus: '',
    search: '',
    preparedBy: 'Nguyễn Văn A',
    approvedBy: 'Trần Quản Lý',
  }

  const csv = buildReportCsv({ report: SAMPLE_REPORT, items: SAMPLE_REPORT.items, approvals, meta })
  assert.ok(csv.startsWith('\uFEFF'))
  assert.match(csv, /SMART WH/)
  assert.match(csv, /21 ngày/)
  assert.match(csv, /Xác nhận nhập thêm \(QL\)/)
  assert.match(csv, /Hạn chế \/ ngừng nhập \(QL\)/)
  assert.match(csv, /Ưu tiên nhập tuần này/)
  assert.match(csv, /Người lập báo cáo/)
  assert.match(csv, /Quản lý phê duyệt/)
  assert.doesNotMatch(csv, /Smart WMS|LightGBM|XGBoost|wMAPE|RMSE|Champion/i)

  const xls = buildReportExcelHtml({ report: SAMPLE_REPORT, items: SAMPLE_REPORT.items, approvals, meta })
  assert.match(xls, /SMART WH/)
  assert.match(xls, /NGƯỜI LẬP BÁO CÁO/)
  assert.match(xls, /QUẢN LÝ PHÊ DUYỆT/)
  assert.match(xls, /SW-BEP-001/)
  assert.match(xls, /SW-DIEN-002/)
  assert.match(xls, /Hạn chế \/ ngừng nhập/)
  assert.doesNotMatch(xls, /Smart WMS|LightGBM|XGBoost|wMAPE|RMSE|Champion/i)
})
