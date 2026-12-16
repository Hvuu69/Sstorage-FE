import { useCallback, useEffect, useMemo, useState } from 'react'
import { useAuth } from '../../auth/authContext.js'
import { ROLES } from '../../../app/routeConfig.js'
import { aiForecastApi } from '../api/aiForecastApi.js'
import AiChatWorkspace from '../components/AiChatWorkspace.jsx'
import DemandForecastChart from '../components/DemandForecastChart.jsx'
import {
  Button,
  DataTable,
  Field,
  Input,
  PageHeader,
  Select,
  useToast,
} from '../../../shared/ui/index.js'

const RISK_LABELS = {
  CRITICAL_STOCKOUT: 'Cạn hàng nghiêm trọng',
  UNDERSTOCK: 'Thiếu hàng',
  OVERSTOCK: 'Tồn dư thừa',
  HEALTHY: 'Ổn định',
}

const HORIZON_PRESETS = [7, 14, 21, 30, 60, 90]

const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })

function formatNumber(value) {
  return value == null || Number.isNaN(Number(value)) ? '—' : numberFormat.format(Number(value))
}

function RiskBadge({ level }) {
  const tone =
    level === 'CRITICAL_STOCKOUT'
      ? 'inactive'
      : level === 'UNDERSTOCK' || level === 'OVERSTOCK'
        ? 'neutral'
        : 'active'
  return <span className={`status ${tone}`}>{RISK_LABELS[level] ?? level ?? '—'}</span>
}

export default function AiForecastPage() {
  const { currentUser } = useAuth()
  const { notify } = useToast()
  const isManagerOrAdmin =
    currentUser?.role === ROLES.WAREHOUSE_MANAGER || currentUser?.role === ROLES.ADMIN
  const [activeTab, setActiveTab] = useState('chat')
  const [forecastLoadedOnce, setForecastLoadedOnce] = useState(false)

  const [catalog, setCatalog] = useState({ sources: [], warehouses: [], skus: [], series: [] })
  const [etlData, setEtlData] = useState(null)
  const [alertsData, setAlertsData] = useState({ total: 0, summary: {}, items: [] })

  const [sourceFilter, setSourceFilter] = useState('')
  const [warehouseId, setWarehouseId] = useState('')
  const [skuId, setSkuId] = useState('')
  const [horizonDays, setHorizonDays] = useState('14')
  const [leadTimeDays, setLeadTimeDays] = useState('7')

  const [alertRiskFilter, setAlertRiskFilter] = useState('')
  const [alertSearch, setAlertSearch] = useState('')

  const [forecastResult, setForecastResult] = useState(null)
  const [initialLoading, setInitialLoading] = useState(true)
  const [forecastLoading, setForecastLoading] = useState(false)
  const [evaluating, setEvaluating] = useState(false)
  const [pageError, setPageError] = useState('')
  const [forecastError, setForecastError] = useState('')

  const runForecast = useCallback(
    async ({ sku, warehouse, horizon, leadTime, source }) => {
      if (!sku || !warehouse) return
      const parsedHorizon = Number(horizon)
      const parsedLead = Number(leadTime)
      if (!Number.isInteger(parsedHorizon) || parsedHorizon < 1 || parsedHorizon > 365) {
        setForecastError('Số ngày dự báo (horizon_days) phải là số nguyên từ 1 đến 365.')
        return
      }
      if (!Number.isInteger(parsedLead) || parsedLead < 0 || parsedLead > 90) {
        setForecastError('Thời gian cung ứng (lead_time_days) phải từ 0 đến 90 ngày.')
        return
      }

      setForecastLoading(true)
      setForecastError('')
      try {
        const res = await aiForecastApi.forecast({
          sku_id: sku,
          warehouse_id: warehouse,
          horizon_days: parsedHorizon,
          lead_time_days: parsedLead,
          model_name: 'champion',
          ...(source ? { source_dataset: source } : {}),
        })
        setForecastResult(res)
      } catch (error) {
        setForecastError(error?.message ?? 'Không thể chạy dự báo nhu cầu.')
      } finally {
        setForecastLoading(false)
      }
    },
    [],
  )

  useEffect(() => {
    if (activeTab !== 'forecast' || forecastLoadedOnce) return undefined
    const controller = new AbortController()
    let active = true

    async function bootstrap() {
      const calls = [
        aiForecastApi.catalog({}, { signal: controller.signal }),
        aiForecastApi.listRiskAlerts({ limit: 100 }, { signal: controller.signal }),
        isManagerOrAdmin
          ? aiForecastApi.etlStatus({ signal: controller.signal })
          : Promise.resolve(null),
      ]
      const results = await Promise.allSettled(calls)

      if (!active || controller.signal.aborted) return

      const [catRes, alertRes, etlRes] = results
      let initialSeries = null

      if (catRes.status === 'fulfilled') {
        const cat = catRes.value
        setCatalog(cat)
        initialSeries =
          cat.series?.find((s) => s.source_dataset === 'wms_live') ?? cat.series?.[0] ?? null
        if (initialSeries) {
          setSourceFilter(initialSeries.source_dataset)
          setWarehouseId(initialSeries.warehouse_id)
          setSkuId(initialSeries.sku_id)
        }
      } else {
        setPageError(
          catRes.reason?.message ?? 'Không thể kết nối tới dịch vụ dự báo Smart WH. Vui lòng kiểm tra máy chủ.',
        )
      }

      if (alertRes.status === 'fulfilled') setAlertsData(alertRes.value)
      if (etlRes.status === 'fulfilled' && etlRes.value) setEtlData(etlRes.value?.db_status ?? null)
      setInitialLoading(false)
      setForecastLoadedOnce(true)

      if (initialSeries) {
        setForecastLoading(true)
        try {
          const fcRes = await aiForecastApi.forecast(
            {
              sku_id: initialSeries.sku_id,
              warehouse_id: initialSeries.warehouse_id,
              horizon_days: 14,
              lead_time_days: 7,
              model_name: 'champion',
              source_dataset: initialSeries.source_dataset,
            },
            { signal: controller.signal },
          )
          if (active && !controller.signal.aborted) {
            setForecastResult(fcRes)
          }
        } catch (error) {
          if (active && !controller.signal.aborted) {
            setForecastError(error?.message ?? 'Không thể chạy dự báo nhu cầu.')
          }
        } finally {
          if (active && !controller.signal.aborted) {
            setForecastLoading(false)
          }
        }
      }
    }

    bootstrap()
    return () => {
      active = false
      controller.abort()
    }
  }, [activeTab, forecastLoadedOnce, isManagerOrAdmin])

  const filteredSeries = useMemo(() => {
    if (!sourceFilter) return catalog.series ?? []
    return (catalog.series ?? []).filter((item) => item.source_dataset === sourceFilter)
  }, [catalog.series, sourceFilter])

  const availableWarehouses = useMemo(
    () => [...new Set(filteredSeries.map((item) => item.warehouse_id))].sort(),
    [filteredSeries],
  )

  const availableSkus = useMemo(() => {
    const list = warehouseId
      ? filteredSeries.filter((item) => item.warehouse_id === warehouseId)
      : filteredSeries
    return [...new Set(list.map((item) => item.sku_id))].sort()
  }, [filteredSeries, warehouseId])

  const handleSourceChange = (nextSource) => {
    setSourceFilter(nextSource)
    const nextSeries = (catalog.series ?? []).filter((s) => !nextSource || s.source_dataset === nextSource)
    if (nextSeries.length > 0) {
      setWarehouseId(nextSeries[0].warehouse_id)
      setSkuId(nextSeries[0].sku_id)
    }
  }

  const handleWarehouseChange = (nextWh) => {
    setWarehouseId(nextWh)
    const nextMatch = filteredSeries.find((s) => s.warehouse_id === nextWh)
    if (nextMatch) setSkuId(nextMatch.sku_id)
  }

  const handleForecastSubmit = (event) => {
    event.preventDefault()
    runForecast({
      sku: skuId,
      warehouse: warehouseId,
      horizon: horizonDays,
      leadTime: leadTimeDays,
      source: sourceFilter,
    })
  }

  const handleReEvaluateAll = async () => {
    const parsedHorizon = Number(horizonDays)
    const parsedLead = Number(leadTimeDays)
    if (!Number.isInteger(parsedHorizon) || parsedHorizon < 1 || parsedHorizon > 365) {
      notify('Số ngày dự báo phải từ 1 đến 365.', 'error')
      return
    }
    setEvaluating(true)
    try {
      const res = await aiForecastApi.evaluateRiskAlerts({
        horizon_days: parsedHorizon,
        lead_time_days: Number.isInteger(parsedLead) ? parsedLead : 7,
        model_name: 'champion',
      })
      notify(`Đã đánh giá rủi ro ${res.evaluated_series} chuỗi SKU–Kho cho kỳ ${parsedHorizon} ngày.`)
      const refreshed = await aiForecastApi.listRiskAlerts({ limit: 100 })
      setAlertsData(refreshed)
    } catch (error) {
      notify(error?.message ?? 'Không thể đánh giá lại rủi ro tồn kho.', 'error')
    } finally {
      setEvaluating(false)
    }
  }

  const visibleAlerts = useMemo(() => {
    const query = alertSearch.trim().toLowerCase()
    return (alertsData.items ?? []).filter((row) => {
      if (alertRiskFilter && row.risk_level !== alertRiskFilter) return false
      if (!query) return true
      return `${row.sku_id} ${row.warehouse_id} ${row.source_dataset}`.toLowerCase().includes(query)
    })
  }, [alertsData.items, alertRiskFilter, alertSearch])

  const alertSummary = alertsData.summary ?? {}
  const critCount = alertSummary.CRITICAL_STOCKOUT?.count ?? 0
  const underCount = alertSummary.UNDERSTOCK?.count ?? 0
  const overCount = alertSummary.OVERSTOCK?.count ?? 0
  const totalRecommendedOrder = Object.values(alertSummary).reduce(
    (sum, item) => sum + Number(item?.total_recommended_order_qty ?? 0),
    0,
  )

  const riskColumns = [
    {
      key: 'sku_id',
      label: 'SKU / Kho',
      render: (row) => (
        <div className="alert-product-cell">
          <strong>{row.sku_id}</strong>
          <small>{row.warehouse_id} · {row.source_dataset}</small>
        </div>
      ),
    },
    {
      key: 'risk_level',
      label: 'Mức rủi ro',
      render: (row) => <RiskBadge level={row.risk_level} />,
    },
    {
      key: 'current_stock',
      label: 'Tồn hiện tại',
      render: (row) => <strong>{formatNumber(row.current_stock)}</strong>,
    },
    {
      key: 'total_forecast_demand',
      label: 'Nhu cầu dự báo',
      render: (row) => `${formatNumber(row.total_forecast_demand)} (${row.horizon_days}n)`,
    },
    {
      key: 'days_of_supply',
      label: 'Days of Supply',
      render: (row) => (row.days_of_supply == null ? '∞' : `${formatNumber(row.days_of_supply)} ngày`),
    },
    {
      key: 'safety_stock',
      label: 'Tồn an toàn',
      render: (row) => formatNumber(row.safety_stock),
    },
    {
      key: 'recommended_order_qty',
      label: 'Gợi ý nhập',
      render: (row) => (
        <strong className={row.recommended_order_qty > 0 ? 'ai-order-highlight' : ''}>
          {row.recommended_order_qty > 0 ? `+${formatNumber(row.recommended_order_qty)}` : '0'}
        </strong>
      ),
    },
    {
      key: 'actions',
      label: 'Thao tác',
      render: (row) => (
        <Button
          size="small"
          variant="secondary"
          onClick={() => {
            setSourceFilter(row.source_dataset)
            setWarehouseId(row.warehouse_id)
            setSkuId(row.sku_id)
            runForecast({
              sku: row.sku_id,
              warehouse: row.warehouse_id,
              horizon: horizonDays,
              leadTime: leadTimeDays,
              source: row.source_dataset,
            })
          }}
        >
          Xem dự báo
        </Button>
      ),
    },
  ]

  const activeRisk = forecastResult?.risk_assessment

  if (activeTab === 'chat') {
    return (
      <div className="page ai-chat-fullpage">
        <AiChatWorkspace
          user={currentUser}
          onOpenForecastTab={() => setActiveTab('forecast')}
        />
      </div>
    )
  }

  return (
    <div className="page ai-forecast-page">
      <div className="ai-mode-bar">
        <div className="ai-mode-tabs" role="tablist" aria-label="Chế độ quản lý AI Smart WH">
          <button
            type="button"
            role="tab"
            aria-selected={false}
            className="ai-mode-tab"
            onClick={() => setActiveTab('chat')}
          >
            ← Quay lại SMARTWH AI
          </button>
          <button
            type="button"
            role="tab"
            aria-selected
            className="ai-mode-tab active"
            onClick={() => setActiveTab('forecast')}
          >
            ◈ Dự báo nhu cầu AI
          </button>
        </div>

        {isManagerOrAdmin && (
          <div className="ai-mode-actions">
            <Button disabled={evaluating} onClick={handleReEvaluateAll}>
              {evaluating ? 'Đang đánh giá…' : `Đánh giá rủi ro (${horizonDays} ngày)`}
            </Button>
          </div>
        )}
      </div>

      <PageHeader
        title="Dự báo nhu cầu AI & Rủi ro tồn kho"
        description="Dự báo nhu cầu xuất kho theo khoảng thời gian linh hoạt và cảnh báo sớm thiếu hàng / tồn đọng."
      />

      {pageError && (
        <div className="notice ai-error-banner" role="alert">
          <strong>Chưa kết nối được dịch vụ dự báo:</strong> {pageError}
        </div>
      )}

      <section className="ai-kpi-grid">
        <article className="ai-kpi-card tone-blue">
          <span>SKU đang theo dõi</span>
          <strong>{formatNumber(alertsData.total)}</strong>
          <small>Kỳ dự báo đang chọn: {horizonDays} ngày</small>
        </article>
        <article className="ai-kpi-card tone-red">
          <span>Nguy cơ cạn hàng gấp</span>
          <strong>{formatNumber(critCount)}</strong>
          <small>Days of Supply ≤ Lead Time</small>
        </article>
        <article className="ai-kpi-card tone-amber">
          <span>Cảnh báo thiếu / Dư thừa</span>
          <strong>{formatNumber(underCount)} / {formatNumber(overCount)}</strong>
          <small>Understock / Overstock</small>
        </article>
        <article className="ai-kpi-card tone-green">
          <span>Tổng gợi ý nhập bổ sung</span>
          <strong>{formatNumber(totalRecommendedOrder)}</strong>
          <small>
            {etlData ? `ETL: ${formatNumber(etlData.total_rows)} dòng sạch (${etlData.table_total_size})` : 'Theo kỳ đánh giá hiện tại'}
          </small>
        </article>
      </section>

      <section className="card ai-panel">
        <div className="ai-panel-header">
          <div>
            <h2>Dự báo nhu cầu theo khoảng thời gian linh hoạt</h2>
            <p>Chọn mã hàng, kho và nhập số ngày dự báo mong muốn (1–365 ngày).</p>
          </div>
          <div className="ai-preset-row" aria-label="Chọn nhanh số ngày dự báo">
            {HORIZON_PRESETS.map((days) => (
              <button
                key={days}
                type="button"
                className={`ai-preset-btn ${Number(horizonDays) === days ? 'active' : ''}`}
                onClick={() => setHorizonDays(String(days))}
              >
                {days} ngày
              </button>
            ))}
          </div>
        </div>

        <form className="ai-forecast-controls" onSubmit={handleForecastSubmit}>
          <Field label="Nguồn dữ liệu">
            <Select value={sourceFilter} onChange={(e) => handleSourceChange(e.target.value)}>
              <option value="">Tất cả nguồn</option>
              {(catalog.sources ?? []).map((src) => (
                <option key={src} value={src}>{src}</option>
              ))}
            </Select>
          </Field>

          <Field label="Kho (warehouse_id)">
            <Select value={warehouseId} onChange={(e) => handleWarehouseChange(e.target.value)}>
              {availableWarehouses.map((wh) => (
                <option key={wh} value={wh}>{wh}</option>
              ))}
            </Select>
          </Field>

          <Field label="Mã hàng (sku_id)">
            <Select value={skuId} onChange={(e) => setSkuId(e.target.value)}>
              {availableSkus.map((sku) => (
                <option key={sku} value={sku}>{sku}</option>
              ))}
            </Select>
          </Field>

          <Field label="Số ngày dự báo (horizon_days)">
            <Input
              type="number"
              min="1"
              max="365"
              value={horizonDays}
              onChange={(e) => setHorizonDays(e.target.value)}
            />
          </Field>

          <Field label="Lead time (ngày)">
            <Input
              type="number"
              min="0"
              max="90"
              value={leadTimeDays}
              onChange={(e) => setLeadTimeDays(e.target.value)}
            />
          </Field>

          <div className="ai-submit-cell">
            <Button type="submit" disabled={forecastLoading || !skuId || !warehouseId}>
              {forecastLoading ? 'Đang dự báo…' : 'Chạy dự báo'}
            </Button>
          </div>
        </form>

        {forecastError && <div className="notice ai-error-banner">{forecastError}</div>}

        <div className="ai-forecast-body">
          <div className="ai-chart-col">
            {forecastLoading ? (
              <div className="async-state"><span className="spinner" /> Đang chạy dự báo đa bước…</div>
            ) : (
              <DemandForecastChart
                history={forecastResult?.recent_history ?? []}
                forecasts={forecastResult?.daily_forecasts ?? []}
                skuId={forecastResult?.sku_id}
                warehouseId={forecastResult?.warehouse_id}
              />
            )}
          </div>

          <aside className="ai-risk-summary-box">
            <div className="ai-risk-box-head">
              <h3>Đánh giá rủi ro tồn kho</h3>
              {activeRisk && <RiskBadge level={activeRisk.risk_level} />}
            </div>

            {activeRisk ? (
              <>
                <dl className="ai-risk-dl">
                  <div>
                    <dt>Tổng nhu cầu ({forecastResult.horizon_days} ngày)</dt>
                    <dd>{formatNumber(forecastResult.total_predicted_demand)}</dd>
                  </div>
                  <div>
                    <dt>Nhu cầu TB / ngày</dt>
                    <dd>{formatNumber(forecastResult.avg_daily_demand)}</dd>
                  </div>
                  <div>
                    <dt>Tồn kho hiện tại</dt>
                    <dd>{formatNumber(activeRisk.current_stock)}</dd>
                  </div>
                  <div>
                    <dt>Days of Supply</dt>
                    <dd>{activeRisk.days_of_supply == null ? '∞' : `${formatNumber(activeRisk.days_of_supply)} ngày`}</dd>
                  </div>
                  <div>
                    <dt>Tồn kho an toàn</dt>
                    <dd>{formatNumber(activeRisk.safety_stock)}</dd>
                  </div>
                  <div>
                    <dt>Điểm đặt hàng lại (ROP)</dt>
                    <dd>{formatNumber(activeRisk.reorder_point)}</dd>
                  </div>
                  <div className="full">
                    <dt>Gợi ý số lượng nhập bổ sung</dt>
                    <dd className="ai-order-highlight">
                      {activeRisk.recommended_order_qty > 0
                        ? `+${formatNumber(activeRisk.recommended_order_qty)} đơn vị`
                        : 'Chưa cần nhập thêm'}
                    </dd>
                  </div>
                </dl>
                <p className="ai-risk-message">{activeRisk.message}</p>
              </>
            ) : (
              <p className="ai-risk-message">Chọn SKU và nhấn Chạy dự báo để xem phân tích rủi ro.</p>
            )}
          </aside>
        </div>
      </section>

      <section className="card ai-panel">
        <div className="ai-panel-header">
          <div>
            <h2>Danh sách cảnh báo rủi ro tồn kho & Gợi ý bổ sung</h2>
            <p>Ưu tiên các mã có nguy cơ cạn hàng trước thời gian cung ứng (lead time).</p>
          </div>
          <div className="ai-alert-filters">
            <Input
              type="search"
              value={alertSearch}
              onChange={(e) => setAlertSearch(e.target.value)}
              placeholder="Lọc theo SKU hoặc kho…"
              aria-label="Lọc cảnh báo theo SKU hoặc kho"
            />
            <Select
              value={alertRiskFilter}
              onChange={(e) => setAlertRiskFilter(e.target.value)}
              aria-label="Lọc theo mức rủi ro"
            >
              <option value="">Tất cả mức rủi ro</option>
              <option value="CRITICAL_STOCKOUT">Cạn hàng nghiêm trọng</option>
              <option value="UNDERSTOCK">Thiếu hàng</option>
              <option value="OVERSTOCK">Tồn dư thừa</option>
              <option value="HEALTHY">Ổn định</option>
            </Select>
          </div>
        </div>

        <DataTable
          columns={riskColumns}
          rows={visibleAlerts.slice(0, 30)}
          loading={initialLoading}
          error=""
          emptyMessage="Chưa có dữ liệu cảnh báo rủi ro phù hợp."
        />
      </section>
    </div>
  )
}
