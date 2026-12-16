import { useMemo } from 'react'

const numberFormat = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 1 })

export default function DemandForecastChart({ history = [], forecasts = [], skuId, warehouseId }) {
  const chart = useMemo(() => {
    const histPoints = history.map((item) => ({
      date: item.date,
      value: Number(item.outbound_qty ?? 0),
      kind: 'history',
    }))
    const fcPoints = forecasts.map((item) => ({
      date: item.date,
      value: Number(item.predicted_outbound ?? 0),
      kind: 'forecast',
    }))
    const all = [...histPoints, ...fcPoints]
    if (all.length === 0) return null

    const width = 760
    const height = 260
    const pad = { top: 20, right: 20, bottom: 38, left: 52 }
    const plotW = width - pad.left - pad.right
    const plotH = height - pad.top - pad.bottom

    const maxVal = Math.max(...all.map((p) => p.value), 1) * 1.15
    const xAt = (idx) =>
      all.length === 1 ? pad.left + plotW / 2 : pad.left + (idx / (all.length - 1)) * plotW
    const yAt = (val) => pad.top + plotH - (val / maxVal) * plotH

    const histCoords = histPoints.map((p, i) => ({ ...p, x: xAt(i), y: yAt(p.value) }))
    const fcOffset = histPoints.length
    const fcCoords = fcPoints.map((p, i) => ({ ...p, x: xAt(fcOffset + i), y: yAt(p.value) }))

    const histPath = histCoords.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')

    // Connect last history point to first forecast point cleanly
    const fcLinePoints = histCoords.length > 0 && fcCoords.length > 0
      ? [histCoords[histCoords.length - 1], ...fcCoords]
      : fcCoords
    const fcPath = fcLinePoints.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')

    const fcAreaPath = fcLinePoints.length > 1
      ? `${fcPath} L${fcLinePoints[fcLinePoints.length - 1].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} L${fcLinePoints[0].x.toFixed(1)},${(pad.top + plotH).toFixed(1)} Z`
      : ''

    const splitX = histCoords.length > 0 ? histCoords[histCoords.length - 1].x : pad.left
    const yTicks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => ({
      val: maxVal * ratio,
      y: yAt(maxVal * ratio),
    }))

    const labelIndices = [0, Math.floor(all.length / 3), Math.floor((2 * all.length) / 3), all.length - 1]
    const uniqueLabelIndices = [...new Set(labelIndices.filter((idx) => idx >= 0 && idx < all.length))]
    const xTicks = uniqueLabelIndices.map((idx) => ({
      label: all[idx].date,
      x: xAt(idx),
    }))

    return {
      width,
      height,
      pad,
      plotW,
      plotH,
      histPath,
      fcPath,
      fcAreaPath,
      splitX,
      yTicks,
      xTicks,
      fcCoords,
    }
  }, [history, forecasts])

  if (!chart) {
    return <div className="async-state compact">Chưa có chuỗi dữ liệu để hiển thị biểu đồ.</div>
  }

  return (
    <div className="ai-chart-wrap">
      <div className="ai-chart-legend">
        <span><i className="legend-dot history" /> Xuất kho thực tế (lịch sử)</span>
        <span><i className="legend-dot forecast" /> Dự báo nhu cầu AI (tương lai)</span>
      </div>
      <svg
        className="ai-chart-svg"
        viewBox={`0 0 ${chart.width} ${chart.height}`}
        role="img"
        aria-label={`Biểu đồ lịch sử xuất kho và dự báo nhu cầu cho ${skuId ?? ''} tại kho ${warehouseId ?? ''}`}
      >
        {/* Shaded forecast region */}
        <rect
          x={chart.splitX}
          y={chart.pad.top}
          width={Math.max(0, chart.pad.left + chart.plotW - chart.splitX)}
          height={chart.plotH}
          fill="#f0fdfa"
        />

        {/* Horizontal grid lines & Y axis labels */}
        {chart.yTicks.map((tick) => (
          <g key={tick.y}>
            <line
              x1={chart.pad.left}
              y1={tick.y}
              x2={chart.pad.left + chart.plotW}
              y2={tick.y}
              stroke="#e2e8f0"
              strokeDasharray="3 3"
            />
            <text
              x={chart.pad.left - 8}
              y={tick.y + 4}
              textAnchor="end"
              fontSize="10"
              fill="#64748b"
            >
              {numberFormat.format(tick.val)}
            </text>
          </g>
        ))}

        {/* Split divider between actual history and AI forecast */}
        <line
          x1={chart.splitX}
          y1={chart.pad.top}
          x2={chart.splitX}
          y2={chart.pad.top + chart.plotH}
          stroke="#0d9488"
          strokeDasharray="4 4"
          strokeWidth="1.5"
        />

        {/* Forecast shaded area */}
        {chart.fcAreaPath && <path d={chart.fcAreaPath} fill="rgba(13, 148, 136, 0.14)" />}

        {/* Historical actuals line */}
        {chart.histPath && (
          <path d={chart.histPath} fill="none" stroke="#2563eb" strokeWidth="2.2" />
        )}

        {/* Forecast line */}
        {chart.fcPath && (
          <path d={chart.fcPath} fill="none" stroke="#0d9488" strokeWidth="2.4" strokeDasharray="6 4" />
        )}

        {/* Forecast data dots */}
        {chart.fcCoords.length <= 45 && chart.fcCoords.map((pt) => (
          <circle key={pt.date} cx={pt.x} cy={pt.y} r="3" fill="#0d9488">
            <title>{`${pt.date}: ${numberFormat.format(pt.value)} đơn vị (dự báo)`}</title>
          </circle>
        ))}

        {/* X axis date ticks */}
        {chart.xTicks.map((tick) => (
          <text
            key={tick.label}
            x={tick.x}
            y={chart.height - 10}
            textAnchor="middle"
            fontSize="10"
            fill="#64748b"
          >
            {tick.label}
          </text>
        ))}
      </svg>
    </div>
  )
}
