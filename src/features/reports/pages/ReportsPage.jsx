import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuth } from '../../auth/authContext.js'
import { reportsApi } from '../api/reportsApi.js'
import {
  buildReportCsv,
  buildReportExcelHtml,
  downloadTextFile,
  filterReportItems,
  formatDateTimeVi,
  formatInt,
  formatNumber,
  getDefaultApprovalForItem,
  STOCK_STATUS_LABELS,
  summarizeFilterDescription,
} from '../utils/reportExport.js'
import { Button, Input, Select, useToast } from '../../../shared/ui/index.js'

const HORIZON_PRESETS = [7, 14, 21, 30]

const COMPACT_RISK_LABELS = {
  CRITICAL_STOCKOUT: 'Cạn gấp',
  UNDERSTOCK: 'Thiếu',
  OVERSTOCK: 'Thừa tồn',
  HEALTHY: 'Ổn định',
}

function RiskPill({ level }) {
  const cls =
    level === 'CRITICAL_STOCKOUT'
      ? 'report-pill critical'
      : level === 'UNDERSTOCK'
        ? 'report-pill warning'
        : level === 'OVERSTOCK'
          ? 'report-pill info'
          : 'report-pill healthy'
  return <span className={cls}>{COMPACT_RISK_LABELS[level] ?? level ?? '—'}</span>
}

function CompactActionBadge({ item }) {
  if (item.risk_level === 'CRITICAL_STOCKOUT') {
    return <span className="report-act-badge urgent">+{formatInt(item.recommended_order_qty)}</span>
  }
  if (item.risk_level === 'UNDERSTOCK') {
    return <span className="report-act-badge warn">+{formatInt(item.recommended_order_qty)}</span>
  }
  if (item.risk_level === 'OVERSTOCK') {
    return <span className="report-act-badge hold">Ngừng (0)</span>
  }
  return <span className="report-act-badge ok">0</span>
}

function itemKey(item) {
  return `${item.warehouse_id}::${item.sku_id}`
}

export default function ReportsPage() {
  const location = useLocation()
  const { currentUser } = useAuth()
  const { notify } = useToast()

  const initialHorizon = (() => {
    const passed = Number(location.state?.horizonDays)
    return Number.isInteger(passed) && passed >= 1 && passed <= 365 ? passed : 14
  })()

  const [horizonDays, setHorizonDays] = useState(initialHorizon)
  const [customHorizonInput, setCustomHorizonInput] = useState(String(initialHorizon))
  const [warehouseId, setWarehouseId] = useState('MAIN_WMS')
  const [riskLevel, setRiskLevel] = useState('')
  const [stockStatus, setStockStatus] = useState('')
  const [search, setSearch] = useState('')
  const [refreshNonce, setRefreshNonce] = useState(0)

  const [report, setReport] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadMs, setLoadMs] = useState(null)
  const [error, setError] = useState('')

  const [approvals, setApprovals] = useState({})
  const preparedBy = currentUser?.fullName || currentUser?.email || 'Quản lý kho Smart WH'
  const approvedBy = ''

  // Client-side memory cache per (warehouseId, horizonDays) for 0ms instant horizon switching
  const clientCacheRef = useRef(new Map())

  const applyReportPayload = useCallback((data) => {
    setReport(data)
    const nextApprovals = {}
    ;(data?.items ?? []).forEach((it) => {
      nextApprovals[itemKey(it)] = getDefaultApprovalForItem(it)
    })
    setApprovals(nextApprovals)
  }, [])

  useEffect(() => {
    const cacheKey = `${warehouseId}::${horizonDays}`
    if (refreshNonce === 0 && clientCacheRef.current.has(cacheKey)) {
      const cached = clientCacheRef.current.get(cacheKey)
      Promise.resolve().then(() => {
        setError('')
        setLoadMs(0)
        applyReportPayload(cached)
        setLoading(false)
      })
      return undefined
    }

    const controller = new AbortController()
    let active = true
    const t0 = performance.now()

    async function fetchReport() {
      try {
        const data = await reportsApi.getInventoryReport(
          {
            horizon_days: horizonDays,
            warehouse_id: warehouseId,
            ...(refreshNonce > 0 ? { refresh: 'true' } : {}),
          },
          { signal: controller.signal },
        )
        if (!active || controller.signal.aborted) return
        clientCacheRef.current.set(cacheKey, data)
        setLoadMs(Math.round(performance.now() - t0))
        setError('')
        applyReportPayload(data)
      } catch (err) {
        if (!active || controller.signal.aborted) return
        setError(err?.message ?? 'Không thể tải báo cáo Smart WH.')
      } finally {
        if (active && !controller.signal.aborted) setLoading(false)
      }
    }

    fetchReport()
    return () => {
      active = false
      controller.abort()
    }
  }, [horizonDays, warehouseId, refreshNonce, applyReportPayload])

  const allItems = useMemo(() => report?.items ?? [], [report])

  const filteredItems = useMemo(
    () => filterReportItems(allItems, { riskLevel, stockStatus, search }),
    [allItems, riskLevel, stockStatus, search],
  )

  const urgentItems = useMemo(
    () =>
      allItems.filter(
        (it) => it.risk_level === 'CRITICAL_STOCKOUT' || it.risk_level === 'UNDERSTOCK',
      ),
    [allItems],
  )

  const overstockItems = useMemo(
    () => allItems.filter((it) => it.risk_level === 'OVERSTOCK'),
    [allItems],
  )

  const approvalTotals = useMemo(() => {
    let importSkus = 0
    let importUnits = 0
    let holdSkus = 0
    filteredItems.forEach((it) => {
      const appr = approvals[itemKey(it)] ?? getDefaultApprovalForItem(it)
      const qty = Number(appr.approvedImportQty || 0)
      if (qty > 0) {
        importSkus += 1
        importUnits += qty
      }
      if (appr.restrictImport) holdSkus += 1
    })
    return { importSkus, importUnits, holdSkus }
  }, [filteredItems, approvals])

  const handleApplyHorizon = (nextDays) => {
    const parsed = Number(nextDays)
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
      notify('Kỳ dự báo phải từ 1 đến 365 ngày.', 'error')
      return
    }
    setCustomHorizonInput(String(parsed))
    setRefreshNonce(0)
    setLoading(true)
    setError('')
    setHorizonDays(parsed)
  }

  const handleUpdateApproval = (key, patch) => {
    setApprovals((prev) => {
      const current = prev[key] ?? { approvedImportQty: 0, restrictImport: false, note: '' }
      return { ...prev, [key]: { ...current, ...patch } }
    })
  }

  const handleResetApprovals = () => {
    const reset = {}
    allItems.forEach((it) => {
      reset[itemKey(it)] = getDefaultApprovalForItem(it)
    })
    setApprovals(reset)
    notify('Đã đặt lại số duyệt theo AI.')
  }

  const exportMeta = useMemo(
    () => ({
      horizonDays,
      riskLevel,
      stockStatus,
      search,
      preparedBy,
      approvedBy,
      generatedAt: report?.generated_at || new Date().toISOString(),
    }),
    [horizonDays, riskLevel, stockStatus, search, preparedBy, approvedBy, report],
  )

  const dateStamp = new Date().toISOString().slice(0, 10)

  const handleExportCsv = () => {
    if (!report) return
    const csv = buildReportCsv({ report, items: filteredItems, approvals, meta: exportMeta })
    downloadTextFile(
      `bao-cao-smart-wh-${horizonDays}ngay-${dateStamp}.csv`,
      csv,
      'text/csv;charset=utf-8;',
    )
    notify(`Xuất CSV: ${filteredItems.length} SKU`)
  }

  const handleExportExcel = () => {
    if (!report) return
    const html = buildReportExcelHtml({ report, items: filteredItems, approvals, meta: exportMeta })
    downloadTextFile(
      `bao-cao-smart-wh-${horizonDays}ngay-${dateStamp}.xls`,
      html,
      'application/vnd.ms-excel;charset=utf-8;',
    )
    notify(`Xuất Excel: ${filteredItems.length} SKU`)
  }

  const overview = report?.overview ?? {}
  const riskDist = overview.risk_distribution ?? {}
  const fcSummary = report?.forecast_summary ?? {}
  const flowSummary = report?.flow_summary ?? {}
  const liveTx = flowSummary.live_transactions_period
  const filterDescription = summarizeFilterDescription(
    { horizonDays, riskLevel, stockStatus, search },
    report?.warehouse_scope_label || 'Kho chính (Smart WH)',
  )

  const quickSegment = !riskLevel && !stockStatus
    ? 'ALL'
    : stockStatus === 'LOW_STOCK'
      ? 'IMPORT'
      : stockStatus === 'OUT_OF_STOCK'
        ? 'OOS'
        : riskLevel || 'CUSTOM'

  return (
    <div className="page reports-page reports-numeric">
      {/* Compact Header & Export Actions */}
      <header className="report-top-bar no-print">
        <div className="report-top-title">
          <h1>Báo cáo Smart WH</h1>
          <span className="report-period-pill">
            {fcSummary.forecast_start_date || '—'} → {fcSummary.forecast_end_date || '—'} ({horizonDays}n)
          </span>
          {loadMs !== null && (
            <span className="report-speed-pill">{loadMs === 0 ? 'Cache 0ms' : `${loadMs}ms`}</span>
          )}
        </div>
        <div className="report-top-actions">
          <Button
            size="small"
            variant="secondary"
            disabled={loading}
            onClick={() => {
              clientCacheRef.current.delete(`${warehouseId}::${horizonDays}`)
              setLoading(true)
              setError('')
              setRefreshNonce((n) => n + 1)
            }}
          >
            {loading ? '…' : '↻'}
          </Button>
          <Button size="small" variant="secondary" disabled={!report || loading} onClick={handleExportCsv}>
            CSV
          </Button>
          <Button size="small" variant="secondary" disabled={!report || loading} onClick={handleExportExcel}>
            Excel
          </Button>
          <Button size="small" disabled={!report || loading} onClick={() => window.print()}>
            In / PDF
          </Button>
        </div>
      </header>

      {/* Print-only formal banner */}
      <section className="card report-sheet-header print-only">
        <div>
          <span className="report-system-tag">SMART WH · BÁO CÁO TRÌNH KÝ</span>
          <h2>Báo cáo Tồn kho, Nhập/Xuất &amp; Đề xuất AI ({horizonDays} ngày)</h2>
          <p className="report-meta-line">
            {fcSummary.forecast_start_date || '—'} → {fcSummary.forecast_end_date || '—'} · Lập lúc:{' '}
            {formatDateTimeVi(report?.generated_at)} · {filterDescription}
          </p>
        </div>
      </section>

      {/* Compact Numeric KPI Strip (6 metric cards, minimal text) */}
      <section className="report-num-kpi-grid" aria-label="Số liệu tổng quan kho">
        <article className="rn-kpi tone-slate">
          <span className="rn-label">Tồn hiện tại</span>
          <strong className="rn-val">{formatInt(overview.total_current_stock)}</strong>
          <span className="rn-sub">
            {formatInt(overview.active_skus)}/{formatInt(overview.total_skus)} SKU ·{' '}
            <b className="text-danger">{formatInt(overview.out_of_stock_count)} hết</b>
          </span>
        </article>

        <article className="rn-kpi tone-red">
          <span className="rn-label">Cạn gấp / Thiếu</span>
          <strong className="rn-val">
            {formatInt(riskDist.CRITICAL_STOCKOUT ?? 0)} / {formatInt(riskDist.UNDERSTOCK ?? 0)}
          </strong>
          <span className="rn-sub">
            {formatInt(overview.import_recommended_skus)} SKU cần nhập
          </span>
        </article>

        <article className="rn-kpi tone-blue">
          <span className="rn-label">Thừa tồn / Ổn định</span>
          <strong className="rn-val">
            {formatInt(riskDist.OVERSTOCK ?? 0)} / {formatInt(riskDist.HEALTHY ?? 0)}
          </strong>
          <span className="rn-sub">Dư: {formatInt(overview.total_overstock_units)} đv</span>
        </article>

        <article className="rn-kpi tone-green">
          <span className="rn-label">Đề xuất nhập ({horizonDays}n)</span>
          <strong className="rn-val text-import">+{formatInt(overview.total_recommended_order_qty)}</strong>
          <span className="rn-sub">
            QL duyệt: <b>+{formatInt(approvalTotals.importUnits)}</b> ({approvalTotals.importSkus} SKU)
          </span>
        </article>

        <article className="rn-kpi tone-indigo">
          <span className="rn-label">Dự báo nhu cầu ({horizonDays}n)</span>
          <strong className="rn-val">{formatInt(fcSummary.total_forecast_demand)}</strong>
          <span className="rn-sub">
            TB {formatNumber(fcSummary.avg_daily_demand)}/n · Đỉnh {formatNumber(fcSummary.peak_daily_demand)}
          </span>
        </article>

        <article className="rn-kpi tone-amber">
          <span className="rn-label">Nhập / Xuất ({horizonDays}n)</span>
          <strong className="rn-val">
            +{formatInt(flowSummary.inbound_qty)} / -{formatInt(flowSummary.outbound_qty)}
          </strong>
          <span className="rn-sub">
            Δ {Number(flowSummary.net_stock_change) >= 0 ? '+' : ''}
            {formatInt(flowSummary.net_stock_change)} · CB mở: {formatInt(overview.open_policy_alerts_count ?? 0)}
            {liveTx ? ` · ${formatInt(liveTx.tx_count)} GD` : ''}
          </span>
        </article>
      </section>

      {/* Compact Single-Row Filter & Horizon Bar */}
      <section className="card report-compact-bar no-print" aria-label="Bộ lọc báo cáo">
        <div className="rcb-group">
          {HORIZON_PRESETS.map((days) => (
            <button
              key={days}
              type="button"
              className={`report-preset-btn${horizonDays === days ? ' active' : ''}`}
              disabled={loading}
              onClick={() => handleApplyHorizon(days)}
            >
              {days}n
            </button>
          ))}
          <form
            className="rcb-custom-days"
            onSubmit={(e) => {
              e.preventDefault()
              handleApplyHorizon(customHorizonInput)
            }}
          >
            <input
              className="input report-days-input"
              type="number"
              min="1"
              max="365"
              aria-label="Số ngày dự báo tùy chỉnh"
              value={customHorizonInput}
              onChange={(e) => setCustomHorizonInput(e.target.value)}
            />
            <Button type="submit" size="small" variant="secondary" disabled={loading}>
              OK
            </Button>
          </form>
        </div>

        <div className="rcb-filters">
          <Select
            aria-label="Kho hiển thị"
            value={warehouseId}
            disabled={loading}
            onChange={(e) => {
              setRefreshNonce(0)
              setLoading(true)
              setError('')
              setWarehouseId(e.target.value)
            }}
          >
            {(report?.available_warehouses ?? [
              { warehouse_id: 'MAIN_WMS', label: 'Kho chính (Smart WH)', sku_count: 0 },
            ]).map((wh) => (
              <option key={wh.warehouse_id} value={wh.warehouse_id}>
                {wh.label} ({wh.sku_count})
              </option>
            ))}
            <option value="ALL">Tất cả kho</option>
          </Select>

          <Select
            aria-label="Trạng thái tồn kho"
            value={stockStatus}
            onChange={(e) => setStockStatus(e.target.value)}
          >
            {Object.entries(STOCK_STATUS_LABELS).map(([val, label]) => (
              <option key={val || 'all'} value={val}>
                {label}
              </option>
            ))}
          </Select>

          <Input
            type="search"
            aria-label="Tìm SKU hoặc tên sản phẩm"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm SKU / tên…"
          />
        </div>
      </section>

      {error && (
        <div className="notice report-error-banner" role="alert">
          {error}
        </div>
      )}

      {/* Compact Numeric Scrollable Lists (Import vs Hold) */}
      <section className="report-highlights-grid">
        <article className="card report-highlight-card urgent">
          <div className="report-highlight-head">
            <h3>
              Cần nhập: <span>{formatInt(urgentItems.length)} SKU</span> ·{' '}
              <b className="text-import">+{formatInt(overview.total_recommended_order_qty)}</b>
            </h3>
            <Button
              size="small"
              variant="secondary"
              className="no-print"
              onClick={() => {
                setRiskLevel('')
                setStockStatus('LOW_STOCK')
              }}
            >
              Lọc ({urgentItems.length})
            </Button>
          </div>
          {urgentItems.length > 0 ? (
            <ul className="report-highlight-list">
              {urgentItems.map((it, idx) => (
                <li key={itemKey(it)}>
                  <span>
                    <em className="report-list-idx">{idx + 1}.</em>
                    <strong>{it.sku_id}</strong> · Tồn {formatInt(it.current_stock)} · DoS{' '}
                    {it.days_of_supply == null ? '∞' : `${formatNumber(it.days_of_supply)}n`}
                  </span>
                  <strong className="text-import">+{formatInt(it.recommended_order_qty)}</strong>
                </li>
              ))}
            </ul>
          ) : (
            <p className="report-muted">0 SKU</p>
          )}
        </article>

        <article className="card report-highlight-card hold">
          <div className="report-highlight-head">
            <h3>
              Ngừng nhập (thừa tồn): <span>{formatInt(overstockItems.length)} SKU</span> ·{' '}
              <b className="text-hold">{formatInt(overview.total_overstock_units)} đv</b>
            </h3>
            <Button
              size="small"
              variant="secondary"
              className="no-print"
              onClick={() => {
                setRiskLevel('OVERSTOCK')
                setStockStatus('')
              }}
            >
              Lọc ({overstockItems.length})
            </Button>
          </div>
          {overstockItems.length > 0 ? (
            <ul className="report-highlight-list">
              {overstockItems.map((it, idx) => (
                <li key={itemKey(it)}>
                  <span>
                    <em className="report-list-idx">{idx + 1}.</em>
                    <strong>{it.sku_id}</strong> · Tồn {formatInt(it.current_stock)} · Dự báo{' '}
                    {formatInt(it.total_forecast_demand)}
                  </span>
                  <span className="text-hold">0</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="report-muted">0 SKU</p>
          )}
        </article>
      </section>

      {/* Main Numeric Table with Instant Segment Tabs */}
      <section className="card report-table-card">
        <div className="report-table-head compact">
          <div className="report-seg-tabs no-print" role="tablist" aria-label="Lọc nhanh theo nhóm">
            <button
              type="button"
              className={`report-seg-btn${quickSegment === 'ALL' ? ' active' : ''}`}
              onClick={() => {
                setRiskLevel('')
                setStockStatus('')
              }}
            >
              Tất cả <b>{allItems.length}</b>
            </button>
            <button
              type="button"
              className={`report-seg-btn${quickSegment === 'IMPORT' ? ' active' : ''}`}
              onClick={() => {
                setRiskLevel('')
                setStockStatus('LOW_STOCK')
              }}
            >
              Cần nhập <b>{urgentItems.length}</b>
            </button>
            <button
              type="button"
              className={`report-seg-btn${quickSegment === 'OOS' ? ' active' : ''}`}
              onClick={() => {
                setRiskLevel('')
                setStockStatus('OUT_OF_STOCK')
              }}
            >
              Hết hàng <b>{overview.out_of_stock_count ?? 0}</b>
            </button>
            <button
              type="button"
              className={`report-seg-btn${quickSegment === 'OVERSTOCK' ? ' active' : ''}`}
              onClick={() => {
                setRiskLevel('OVERSTOCK')
                setStockStatus('')
              }}
            >
              Thừa tồn <b>{riskDist.OVERSTOCK ?? 0}</b>
            </button>
            <button
              type="button"
              className={`report-seg-btn${quickSegment === 'HEALTHY' ? ' active' : ''}`}
              onClick={() => {
                setRiskLevel('HEALTHY')
                setStockStatus('')
              }}
            >
              Ổn định <b>{riskDist.HEALTHY ?? 0}</b>
            </button>
          </div>
          <div className="report-table-right">
            <span className="report-count-tag">
              {formatInt(filteredItems.length)} / {formatInt(allItems.length)} SKU
            </span>
            <Button
              size="small"
              variant="secondary"
              className="no-print"
              disabled={loading || allItems.length === 0}
              onClick={handleResetApprovals}
            >
              Đặt lại duyệt
            </Button>
          </div>
        </div>

        {loading && !report ? (
          <div className="report-empty">Đang tải số liệu {horizonDays} ngày…</div>
        ) : filteredItems.length === 0 ? (
          <div className="report-empty">0 SKU khớp bộ lọc.</div>
        ) : (
          <div className={`report-table-wrap${loading ? ' is-refreshing' : ''}`}>
            <table className="report-table numeric-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>SKU / Tên</th>
                  <th className="num-col">Tồn</th>
                  <th className="num-col">Min / Max</th>
                  <th className="num-col">An toàn</th>
                  <th className="num-col">LT</th>
                  <th className="num-col">DoS</th>
                  <th className="num-col">Dự báo ({horizonDays}n)</th>
                  <th className="num-col">TB / Đỉnh</th>
                  <th className="num-col">Nhập / Xuất</th>
                  <th>Mức</th>
                  <th className="num-col">Đề xuất</th>
                  <th>QL duyệt</th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((it, idx) => {
                  const key = itemKey(it)
                  const appr = approvals[key] ?? getDefaultApprovalForItem(it)
                  return (
                    <tr
                      key={key}
                      className={
                        it.is_out_of_stock
                          ? 'row-oos'
                          : it.risk_level === 'CRITICAL_STOCKOUT'
                            ? 'row-critical'
                            : it.risk_level === 'UNDERSTOCK'
                              ? 'row-understock'
                              : it.risk_level === 'OVERSTOCK'
                                ? 'row-overstock'
                                : ''
                      }
                    >
                      <td className="num-col">{idx + 1}</td>
                      <td className="sku-col">
                        <strong>{it.sku_id}</strong>
                        <small>{it.product_name}</small>
                      </td>
                      <td className="num-col">
                        <strong className={it.is_out_of_stock ? 'text-danger' : ''}>
                          {formatInt(it.current_stock)}
                        </strong>
                      </td>
                      <td className="num-col">
                        {it.minimum_quantity == null ? '—' : formatInt(it.minimum_quantity)} /{' '}
                        {it.maximum_quantity == null ? '—' : formatInt(it.maximum_quantity)}
                      </td>
                      <td className="num-col">{formatInt(it.safety_stock)}</td>
                      <td className="num-col">{it.lead_time_days}n</td>
                      <td className="num-col">
                        {it.days_of_supply == null ? '∞' : `${formatNumber(it.days_of_supply)}n`}
                      </td>
                      <td className="num-col">
                        <strong>{formatNumber(it.total_forecast_demand)}</strong>
                      </td>
                      <td className="num-col">
                        {formatNumber(it.avg_daily_forecast)} / {formatNumber(it.peak_daily_forecast)}
                      </td>
                      <td className="num-col">
                        +{formatInt(it.period_inbound_qty)} / -{formatInt(it.period_outbound_qty)}
                      </td>
                      <td>
                        <RiskPill level={it.risk_level} />
                      </td>
                      <td className="num-col">
                        <CompactActionBadge item={it} />
                      </td>
                      <td className="approval-col compact">
                        <div className="approval-inline no-print">
                          <input
                            type="number"
                            min="0"
                            className="approval-input"
                            aria-label={`SL nhập ${it.sku_id}`}
                            value={appr.approvedImportQty}
                            onChange={(e) => {
                              const val = Math.max(0, Number(e.target.value || 0))
                              handleUpdateApproval(key, {
                                approvedImportQty: val,
                                ...(val > 0 ? { restrictImport: false } : {}),
                              })
                            }}
                          />
                          <label className="approval-check" title="Hạn chế / ngừng nhập">
                            <input
                              type="checkbox"
                              checked={Boolean(appr.restrictImport)}
                              onChange={(e) => {
                                const checked = e.target.checked
                                handleUpdateApproval(key, {
                                  restrictImport: checked,
                                  ...(checked ? { approvedImportQty: 0 } : {}),
                                })
                              }}
                            />
                            <span>Ngừng</span>
                          </label>
                          <input
                            type="text"
                            className="approval-note-input compact"
                            placeholder="Ghi chú"
                            aria-label={`Ghi chú ${it.sku_id}`}
                            value={appr.note}
                            onChange={(e) => handleUpdateApproval(key, { note: e.target.value })}
                          />
                        </div>
                        <div className="print-only approval-print-summary">
                          {Number(appr.approvedImportQty || 0) > 0
                            ? `+${formatInt(appr.approvedImportQty)}`
                            : appr.restrictImport
                              ? 'Ngừng (0)'
                              : '0'}
                          {appr.note ? ` · ${appr.note}` : ''}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Compact Approval Summary Strip */}
      <section className="card report-signoff-card">
        <div className="report-signoff-stats">
          <div>
            <span>Xác nhận nhập</span>
            <strong className="text-import">
              +{formatInt(approvalTotals.importUnits)} ({approvalTotals.importSkus} SKU)
            </strong>
          </div>
          <div>
            <span>Hạn chế nhập</span>
            <strong className="text-hold">{formatInt(approvalTotals.holdSkus)} SKU</strong>
          </div>
          <div>
            <span>Kỳ báo cáo</span>
            <strong>{horizonDays} ngày</strong>
          </div>
          <div>
            <span>Phạm vi</span>
            <strong>{report?.warehouse_scope_label || 'Kho chính'}</strong>
          </div>
        </div>
      </section>
    </div>
  )
}
