const numberFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })
const intFmt = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 })

export const RISK_LABELS = Object.freeze({
  CRITICAL_STOCKOUT: 'Cạn hàng nghiêm trọng',
  UNDERSTOCK: 'Thiếu hàng',
  OVERSTOCK: 'Tồn dư thừa',
  HEALTHY: 'Ổn định',
})

export const STOCK_STATUS_LABELS = Object.freeze({
  '': 'Tất cả trạng thái tồn',
  OUT_OF_STOCK: 'Hết hàng (= 0)',
  LOW_STOCK: 'Thiếu hàng / tồn thấp rủi ro',
  OVERSTOCK: 'Tồn dư thừa',
  HEALTHY: 'Mức an toàn / ổn định',
})

export function formatNumber(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return numberFmt.format(Number(value))
}

export function formatInt(value) {
  if (value == null || Number.isNaN(Number(value))) return '—'
  return intFmt.format(Math.round(Number(value)))
}

export function formatDateTimeVi(isoString) {
  if (!isoString) return '—'
  const dt = new Date(isoString)
  if (Number.isNaN(dt.getTime())) return String(isoString)
  return new Intl.DateTimeFormat('vi-VN', {
    dateStyle: 'short',
    timeStyle: 'short',
  }).format(dt)
}

export function getDefaultApprovalForItem(item) {
  const isImport = item.risk_level === 'CRITICAL_STOCKOUT' || item.risk_level === 'UNDERSTOCK'
  const isHold = item.risk_level === 'OVERSTOCK'
  return {
    approvedImportQty: isImport ? Math.round(Number(item.recommended_order_qty || 0)) : 0,
    restrictImport: isHold,
    note: '',
  }
}

export function filterReportItems(items = [], filters = {}) {
  const riskLevel = String(filters.riskLevel || '').trim().toUpperCase()
  const stockStatus = String(filters.stockStatus || '').trim().toUpperCase()
  const search = String(filters.search || '').trim().toLowerCase()

  return items.filter((item) => {
    if (riskLevel && item.risk_level !== riskLevel) return false

    if (stockStatus === 'OUT_OF_STOCK' && Number(item.current_stock) > 0) return false
    if (
      stockStatus === 'LOW_STOCK' &&
      !(Number(item.current_stock) <= 0 || item.risk_level === 'CRITICAL_STOCKOUT' || item.risk_level === 'UNDERSTOCK')
    ) {
      return false
    }
    if (stockStatus === 'OVERSTOCK' && item.risk_level !== 'OVERSTOCK') return false
    if (stockStatus === 'HEALTHY' && item.risk_level !== 'HEALTHY') return false

    if (search) {
      const hay = `${item.sku_id ?? ''} ${item.product_name ?? ''} ${item.category ?? ''}`.toLowerCase()
      if (!hay.includes(search)) return false
    }

    return true
  })
}

export function summarizeFilterDescription(filters = {}, warehouseLabel = 'Kho chính (Smart WH)') {
  const parts = [
    `Kho: ${warehouseLabel}`,
    `Kỳ dự báo: ${filters.horizonDays ?? 14} ngày`,
  ]
  if (filters.riskLevel) {
    parts.push(`Mức rủi ro: ${RISK_LABELS[filters.riskLevel] ?? filters.riskLevel}`)
  }
  if (filters.stockStatus) {
    parts.push(`Trạng thái tồn: ${STOCK_STATUS_LABELS[filters.stockStatus] ?? filters.stockStatus}`)
  }
  if (filters.search && String(filters.search).trim()) {
    parts.push(`Từ khóa: "${String(filters.search).trim()}"`)
  }
  return parts.join(' | ')
}

function csvEscape(value) {
  const str = String(value ?? '')
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

function htmlEscape(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

export function buildReportCsv({ report, items, approvals = {}, meta = {} }) {
  const overview = report?.overview ?? {}
  const fc = report?.forecast_summary ?? {}
  const flow = report?.flow_summary ?? {}
  const horizon = report?.horizon_days ?? meta.horizonDays ?? 14
  const filterDesc = summarizeFilterDescription(
    {
      horizonDays: horizon,
      riskLevel: meta.riskLevel,
      stockStatus: meta.stockStatus,
      search: meta.search,
    },
    report?.warehouse_scope_label || 'Kho chính (Smart WH)',
  )

  let confirmedImportTotal = 0
  let confirmedImportSkus = 0
  let confirmedHoldSkus = 0
  items.forEach((it) => {
    const key = `${it.warehouse_id}::${it.sku_id}`
    const appr = approvals[key] ?? getDefaultApprovalForItem(it)
    const qty = Number(appr.approvedImportQty || 0)
    if (qty > 0) {
      confirmedImportTotal += qty
      confirmedImportSkus += 1
    }
    if (appr.restrictImport) confirmedHoldSkus += 1
  })

  const lines = [
    ['BÁO CÁO VẬN HÀNH KHO & ĐỀ XUẤT AI — SMART WH'],
    ['Ngày lập báo cáo', formatDateTimeVi(meta.generatedAt || report?.generated_at)],
    ['Kỳ dự báo tương lai', `${horizon} ngày (${fc.forecast_start_date || '—'} đến ${fc.forecast_end_date || '—'})`],
    ['Bộ lọc áp dụng', filterDesc],
    ['Người lập báo cáo', meta.preparedBy || '—'],
    ['Quản lý phê duyệt', meta.approvedBy || ''],
    [],
    ['TỔNG QUAN HIỆN TRẠNG KHO & ĐỀ XUẤT AI'],
    [
      'SKU hoạt động / Tổng SKU',
      `${overview.active_skus ?? 0} / ${overview.total_skus ?? 0}`,
      'Tổng tồn kho hiện tại',
      overview.total_current_stock ?? 0,
      'Hết hàng (= 0)',
      overview.out_of_stock_count ?? 0,
    ],
    [
      'Cạn hàng nghiêm trọng',
      overview.risk_distribution?.CRITICAL_STOCKOUT ?? 0,
      'Thiếu hàng',
      overview.risk_distribution?.UNDERSTOCK ?? 0,
      'Tồn dư thừa',
      overview.risk_distribution?.OVERSTOCK ?? 0,
      'Ổn định',
      overview.risk_distribution?.HEALTHY ?? 0,
    ],
    [
      `Tổng dự báo nhu cầu (${horizon} ngày)`,
      fc.total_forecast_demand ?? 0,
      'Trung bình/ngày',
      fc.avg_daily_demand ?? 0,
      'Đỉnh nhu cầu/ngày',
      `${fc.peak_daily_demand ?? 0} (${fc.peak_demand_date || '—'})`,
    ],
    [
      `Nhập kho ${flow.period_days ?? horizon} ngày gần nhất`,
      flow.inbound_qty ?? 0,
      `Xuất kho ${flow.period_days ?? horizon} ngày gần nhất`,
      flow.outbound_qty ?? 0,
      'Biến động tồn thuần',
      flow.net_stock_change ?? 0,
    ],
    [
      'Tổng SL quản lý xác nhận nhập',
      confirmedImportTotal,
      'Số SKU xác nhận nhập thêm',
      confirmedImportSkus,
      'Số SKU xác nhận hạn chế / ngừng nhập',
      confirmedHoldSkus,
    ],
    [],
    [
      'STT',
      'Mã SKU',
      'Tên sản phẩm',
      'Kho',
      'Danh mục',
      'Tồn hiện tại',
      'Tồn tối thiểu',
      'Tồn tối đa',
      'Tồn an toàn',
      'Lead time (ngày)',
      'DoS (ngày)',
      `Dự báo nhu cầu (${horizon} ngày)`,
      'TB/ngày',
      'Đỉnh/ngày',
      `Nhập kỳ (${horizon}n)`,
      `Xuất kỳ (${horizon}n)`,
      'Mức rủi ro',
      'Đề xuất AI',
      'SL đề xuất nhập (AI)',
      'Xác nhận nhập thêm (QL)',
      'Hạn chế / ngừng nhập (QL)',
      'Ghi chú duyệt',
    ],
  ]

  items.forEach((it, index) => {
    const key = `${it.warehouse_id}::${it.sku_id}`
    const appr = approvals[key] ?? getDefaultApprovalForItem(it)
    lines.push([
      index + 1,
      it.sku_id,
      it.product_name,
      it.warehouse_label,
      it.category,
      it.current_stock,
      it.minimum_quantity ?? '',
      it.maximum_quantity ?? '',
      it.safety_stock,
      it.lead_time_days,
      it.days_of_supply ?? 'Không giới hạn',
      it.total_forecast_demand,
      it.avg_daily_forecast,
      it.peak_daily_forecast,
      it.period_inbound_qty,
      it.period_outbound_qty,
      it.risk_label || RISK_LABELS[it.risk_level] || it.risk_level,
      it.recommended_action,
      it.recommended_order_qty,
      Number(appr.approvedImportQty || 0),
      appr.restrictImport ? 'CÓ - Hạn chế / tạm ngừng nhập' : 'Không',
      appr.note || '',
    ])
  })

  lines.push(
    [],
    ['KHỐI KÝ DUYỆT TRÌNH QUẢN LÝ'],
    ['Người lập báo cáo', meta.preparedBy || '', '', 'Quản lý phê duyệt', meta.approvedBy || ''],
    ['(Ký, ghi rõ họ tên)', '', '', '(Ký, ghi rõ họ tên & đóng dấu xác nhận)'],
    ['Ngày lập:', formatDateTimeVi(meta.generatedAt || report?.generated_at), '', 'Ngày phê duyệt:', '.... / .... / 20....'],
  )

  const body = lines.map((row) => row.map(csvEscape).join(',')).join('\r\n')
  return `\uFEFF${body}`
}

export function buildReportExcelHtml({ report, items, approvals = {}, meta = {} }) {
  const overview = report?.overview ?? {}
  const fc = report?.forecast_summary ?? {}
  const flow = report?.flow_summary ?? {}
  const horizon = report?.horizon_days ?? meta.horizonDays ?? 14
  const filterDesc = summarizeFilterDescription(
    {
      horizonDays: horizon,
      riskLevel: meta.riskLevel,
      stockStatus: meta.stockStatus,
      search: meta.search,
    },
    report?.warehouse_scope_label || 'Kho chính (Smart WH)',
  )

  const rowsHtml = items
    .map((it, idx) => {
      const key = `${it.warehouse_id}::${it.sku_id}`
      const appr = approvals[key] ?? getDefaultApprovalForItem(it)
      const bg =
        it.risk_level === 'CRITICAL_STOCKOUT'
          ? '#fef2f2'
          : it.risk_level === 'UNDERSTOCK'
            ? '#fffbeb'
            : it.risk_level === 'OVERSTOCK'
              ? '#eff6ff'
              : '#ffffff'
      return `
        <tr style="background:${bg};">
          <td style="text-align:center;">${idx + 1}</td>
          <td><b>${htmlEscape(it.sku_id)}</b></td>
          <td>${htmlEscape(it.product_name)}</td>
          <td>${htmlEscape(it.warehouse_label)}</td>
          <td>${htmlEscape(it.category)}</td>
          <td style="text-align:right;">${formatInt(it.current_stock)}</td>
          <td style="text-align:right;">${it.minimum_quantity == null ? '—' : formatInt(it.minimum_quantity)}</td>
          <td style="text-align:right;">${it.maximum_quantity == null ? '—' : formatInt(it.maximum_quantity)}</td>
          <td style="text-align:right;">${formatInt(it.safety_stock)}</td>
          <td style="text-align:center;">${it.lead_time_days}</td>
          <td style="text-align:right;">${it.days_of_supply == null ? '∞' : formatNumber(it.days_of_supply)}</td>
          <td style="text-align:right;">${formatNumber(it.total_forecast_demand)}</td>
          <td style="text-align:right;">${formatNumber(it.avg_daily_forecast)}</td>
          <td style="text-align:right;">${formatNumber(it.peak_daily_forecast)}</td>
          <td>${htmlEscape(it.risk_label || RISK_LABELS[it.risk_level] || it.risk_level)}</td>
          <td>${htmlEscape(it.recommended_action)}</td>
          <td style="text-align:right;"><b>${formatInt(appr.approvedImportQty || 0)}</b></td>
          <td style="text-align:center;">${appr.restrictImport ? '<b>Hạn chế / ngừng nhập</b>' : '—'}</td>
          <td>${htmlEscape(appr.note || '')}</td>
        </tr>`
    })
    .join('')

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8" />
  <title>Báo cáo Smart WH (${horizon} ngày)</title>
  <style>
    body { font-family: Arial, sans-serif; font-size: 12px; color: #0f172a; }
    h1 { font-size: 16px; margin-bottom: 4px; }
    table { border-collapse: collapse; width: 100%; margin-top: 10px; }
    th, td { border: 1px solid #cbd5e1; padding: 6px 8px; }
    th { background: #1e293b; color: #ffffff; text-align: left; }
    .meta td { border: 1px solid #e2e8f0; background: #f8fafc; }
    .sig td { border: none; text-align: center; padding-top: 20px; width: 50%; vertical-align: top; }
  </style>
</head>
<body>
  <h1>BÁO CÁO HIỆN TRẠNG KHO &amp; ĐỀ XUẤT AI — SMART WH</h1>
  <table class="meta">
    <tr><td><b>Kỳ dự báo:</b> ${horizon} ngày (${htmlEscape(fc.forecast_start_date || '—')} → ${htmlEscape(fc.forecast_end_date || '—')})</td><td><b>Ngày lập:</b> ${htmlEscape(formatDateTimeVi(meta.generatedAt || report?.generated_at))}</td></tr>
    <tr><td colspan="2"><b>Bộ lọc áp dụng:</b> ${htmlEscape(filterDesc)}</td></tr>
    <tr><td><b>SKU hoạt động:</b> ${overview.active_skus ?? 0}/${overview.total_skus ?? 0} · <b>Tổng tồn:</b> ${formatInt(overview.total_current_stock)} · <b>Hết hàng (= 0):</b> ${overview.out_of_stock_count ?? 0}</td><td><b>Phân bố:</b> Cạn hàng ${overview.risk_distribution?.CRITICAL_STOCKOUT ?? 0} · Thiếu ${overview.risk_distribution?.UNDERSTOCK ?? 0} · Dư thừa ${overview.risk_distribution?.OVERSTOCK ?? 0} · Ổn định ${overview.risk_distribution?.HEALTHY ?? 0}</td></tr>
    <tr><td><b>Dự báo nhu cầu kỳ:</b> ${formatNumber(fc.total_forecast_demand)} (TB ${formatNumber(fc.avg_daily_demand)}/ngày · Đỉnh ${formatNumber(fc.peak_daily_demand)}/ngày)</td><td><b>Nhập/Xuất ${flow.period_days ?? horizon} ngày gần nhất:</b> Nhập +${formatInt(flow.inbound_qty)} · Xuất -${formatInt(flow.outbound_qty)} · Biến động ${formatInt(flow.net_stock_change)}</td></tr>
  </table>
  <table>
    <thead>
      <tr>
        <th>STT</th><th>Mã SKU</th><th>Tên sản phẩm</th><th>Kho</th><th>Danh mục</th>
        <th>Tồn hiện tại</th><th>Tối thiểu</th><th>Tối đa</th><th>Tồn an toàn</th><th>Lead time</th><th>DoS (ngày)</th>
        <th>Dự báo (${horizon}n)</th><th>TB/ngày</th><th>Đỉnh/ngày</th>
        <th>Mức rủi ro</th><th>Đề xuất AI</th><th>QL xác nhận nhập</th><th>QL hạn chế nhập</th><th>Ghi chú duyệt</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
  <table class="sig">
    <tr>
      <td><b>NGƯỜI LẬP BÁO CÁO</b><br/><i>(Ký, ghi rõ họ tên)</i><br/><br/><br/><br/>${htmlEscape(meta.preparedBy || '....................................')}</td>
      <td><b>QUẢN LÝ PHÊ DUYỆT</b><br/><i>(Ký, ghi rõ họ tên &amp; xác nhận phương án nhập/hạn chế nhập)</i><br/><br/><br/><br/>${htmlEscape(meta.approvedBy || '....................................')}</td>
    </tr>
  </table>
</body>
</html>`
}

export function downloadTextFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
