
import {
  useCallback,
  useEffect,
  useState,
} from 'react'

import {
  Button,
  PageHeader,
  Pagination,
  useToast,
} from '../../../shared/ui/index.js'

import { notificationApi } from '../api/notificationApi.js'

import './NotificationsPage.css'

const PAGE_SIZE = 15

const TYPE_OPTIONS = [
  { value: '', label: 'Tất cả loại', icon: '▤' },
  { value: 'WORKFLOW', label: 'Nhập / Xuất kho', icon: '↔' },
  { value: 'STOCKTAKE', label: 'Kiểm kê', icon: '☷' },
  { value: 'INVENTORY', label: 'Tồn kho & cảnh báo', icon: '▣' },
  { value: 'REQUEST', label: 'Yêu cầu đại lý', icon: '♙' },
]

const TYPE_CONFIG = {
  WORKFLOW: {
    label: 'Nhập / Xuất kho',
    icon: '↔',
    color: 'blue',
  },
  STOCKTAKE: {
    label: 'Kiểm kê',
    icon: '☷',
    color: 'violet',
  },
  INVENTORY: {
    label: 'Tồn kho & cảnh báo',
    icon: '▣',
    color: 'orange',
  },
  REQUEST: {
    label: 'Yêu cầu đại lý',
    icon: '♙',
    color: 'cyan',
  },
}

const ACTION_MESSAGES = {
  STOCK_REQUEST_CREATED:
    'Hệ thống đã tiếp nhận yêu cầu nhận hàng từ đại lý.',

  STOCK_REQUEST_APPROVED:
    'Yêu cầu nhận hàng của đại lý đã được quản lý phê duyệt.',

  STOCK_REQUEST_REJECTED:
    'Yêu cầu nhận hàng của đại lý đã bị từ chối.',

  STOCKTAKE_CREATED:
    'Một phiên kiểm kê mới đã được tạo.',

  STOCKTAKE_STARTED:
    'Phiên kiểm kê đã bắt đầu được thực hiện.',

  STOCKTAKE_ITEM_COUNTED:
    'Nhân viên đã ghi nhận số lượng kiểm đếm sản phẩm.',

  STOCKTAKE_SUBMITTED:
    'Kết quả kiểm kê đã được gửi để quản lý xem xét.',

  STOCKTAKE_RECOUNT_REQUIRED:
    'Phiên kiểm kê có sản phẩm cần được kiểm đếm lại.',

  STOCKTAKE_APPROVED:
    'Quản lý đã phê duyệt kết quả kiểm kê.',

  STOCKTAKE_CANCELLED:
    'Một phiên kiểm kê đã được hủy.',

  INBOUND_CREATED:
    'Một phiếu nhập kho mới đã được tạo.',

  INBOUND_UPDATED:
    'Thông tin phiếu nhập kho đã được cập nhật.',

  INBOUND_ITEM_SCANNED:
    'Sản phẩm đã được nhận diện qua thao tác quét mã.',

  INBOUND_CONFIRMED:
    'Phiếu nhập kho đã được xác nhận và cập nhật tồn kho.',

  INBOUND_CANCELLED:
    'Một phiếu nhập kho đã bị hủy.',

  INBOUND_VOUCHER_COMPLETED:
    'Phiếu nhập kho đã hoàn tất và tồn kho được cập nhật.',

  OUTBOUND_VOUCHER_COMPLETED:
    'Phiếu xuất kho đã hoàn tất và tồn kho được cập nhật.',

  INVENTORY_VOUCHER_CREATED:
    'Một phiếu kho mới đã được tạo.',

  INVENTORY_VOUCHER_CANCELLED:
    'Một phiếu kho đã bị hủy.',

  INVENTORY_ALERT_CREATED:
    'Hệ thống phát hiện tình trạng tồn kho cần chú ý.',

  INVENTORY_ALERT_ACKNOWLEDGED:
    'Cảnh báo tồn kho đã được tiếp nhận.',

  INVENTORY_ALERT_RESOLVED:
    'Cảnh báo tồn kho đã được xử lý.',

  INVENTORY_POLICY_UPDATED:
    'Chính sách kiểm soát tồn kho đã được cập nhật.',

  PRODUCT_IDENTIFIER_CREATED:
    'Mã nhận diện QR/Barcode mới đã được tạo.',

  PRODUCT_IDENTIFIER_STATUS_CHANGED:
    'Trạng thái sử dụng mã nhận diện đã được thay đổi.',
}

function formatNumber(value) {
  return Number(value || 0).toLocaleString('vi-VN')
}

function formatDate(value) {
  if (!value) return 'Không có thời gian'

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return 'Không có thời gian'
  }

  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function getDateGroup(value) {
  if (!value) return 'Không xác định ngày'

  const date = new Date(value)

  if (Number.isNaN(date.getTime())) {
    return 'Không xác định ngày'
  }

  const today = new Date()
  const yesterday = new Date()

  yesterday.setDate(today.getDate() - 1)

  const sameDay = (a, b) =>
    a.getDate() === b.getDate() &&
    a.getMonth() === b.getMonth() &&
    a.getFullYear() === b.getFullYear()

  if (sameDay(date, today)) return 'Hôm nay'
  if (sameDay(date, yesterday)) return 'Hôm qua'

  return new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date)
}

function getActionCode(message = '') {
  const match = message.match(
    /\b(STOCK_REQUEST_[A-Z_]+|STOCKTAKE_[A-Z_]+|INBOUND_[A-Z_]+|OUTBOUND_[A-Z_]+|INVENTORY_[A-Z_]+|PRODUCT_IDENTIFIER_[A-Z_]+)\b/
  )

  return match?.[1] ?? ''
}

function getDisplayMessage(item) {
  const action = getActionCode(item.message)

  if (ACTION_MESSAGES[action]) {
    return ACTION_MESSAGES[action]
  }

  const message = String(item.message || '').trim()

  if (!message) {
    return 'Một hoạt động vận hành kho đã được hệ thống ghi nhận.'
  }

  const cleaned = message
    .replace(
      /Hệ thống ghi nhận\s+[A-Z0-9_]+\.?\s*/i,
      ''
    )
    .replace(
      /Mã đối tượng:\s*[0-9a-f-]{36}\.?/gi,
      ''
    )
    .replace(
      /Mã tham chiếu:\s*[0-9a-f-]{36}\.?/gi,
      ''
    )
    .trim()

  return cleaned ||
    'Một hoạt động vận hành kho đã được hệ thống ghi nhận.'
}

function getActor(item) {
  if (
    !item.actor ||
    item.actor === 'Không lưu trong chứng từ'
  ) {
    return 'Chưa có thông tin người thực hiện'
  }

  return item.actor
}

function getTypeConfig(type) {
  return TYPE_CONFIG[type] || {
    label: 'Hoạt động kho',
    icon: '◉',
    color: 'blue',
  }
}

function groupNotifications(items) {
  const groups = new Map()

  items.forEach((item) => {
    const label = getDateGroup(item.createdAt)

    if (!groups.has(label)) {
      groups.set(label, [])
    }

    groups.get(label).push(item)
  })

  return Array.from(groups.entries())
}

function NotificationCard({
  item,
  onRead,
  onDetail,
  busy,
}) {
  const config = getTypeConfig(item.type)

  return (
    <article
      className={`notification-item ${
        item.read ? 'is-read' : 'is-unread'
      }`}
    >
      <div className={`notification-icon ${config.color}`}>
        <span>{config.icon}</span>
      </div>

      <div className="notification-content">
        <div className="notification-title-row">
          <h3>{item.title}</h3>

          {!item.read && (
            <span className="notification-unread-dot" />
          )}
        </div>

        <p className="notification-message">
          {getDisplayMessage(item)}
        </p>

        <div className="notification-meta">
          <span className={`notification-category ${config.color}`}>
            {config.label}
          </span>

          <span className="notification-meta-item">
            ◷ {formatDate(item.createdAt)}
          </span>

          <span className="notification-meta-item">
            ♙ {getActor(item)}
          </span>
        </div>
      </div>

      <div className="notification-actions">
        <button
          type="button"
          className="notification-detail-button"
          onClick={() => onDetail(item)}
        >
          Xem chi tiết
        </button>

        {item.read ? (
          <span className="notification-read-label">
            ✓ Đã đọc
          </span>
        ) : (
          <button
            type="button"
            className="notification-mark-button"
            disabled={busy}
            onClick={() => onRead(item.id)}
          >
            {busy ? 'Đang lưu...' : 'Đánh dấu đã đọc'}
          </button>
        )}
      </div>
    </article>
  )
}

function NotificationDetailModal({
  item,
  onClose,
  onRead,
  busy,
}) {
  if (!item) return null

  const config = getTypeConfig(item.type)

  return (
    <div
      className="notification-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <section
        className="notification-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="notification-detail-title"
      >
        <div className="notification-modal-header">
          <div>
            <span className="notification-modal-eyebrow">
              CHI TIẾT THÔNG BÁO
            </span>

            <h2 id="notification-detail-title">
              {item.title}
            </h2>
          </div>

          <button
            type="button"
            className="notification-modal-close"
            aria-label="Đóng"
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="notification-modal-body">
          <div className="notification-detail-status">
            <span className={`notification-category ${config.color}`}>
              {config.label}
            </span>

            {item.read ? (
              <span className="notification-read-label">
                ✓ Đã đọc
              </span>
            ) : (
              <span className="notification-detail-unread">
                ● Chưa đọc
              </span>
            )}
          </div>

          <div className="notification-detail-message">
            <span className="notification-detail-label">
              Nội dung thông báo
            </span>

            <p>{getDisplayMessage(item)}</p>
          </div>

          <div className="notification-detail-grid">
            <div className="notification-detail-field">
              <span>Thời gian phát sinh</span>
              <strong>{formatDate(item.createdAt)}</strong>
            </div>

            <div className="notification-detail-field">
              <span>Người thực hiện</span>
              <strong>{getActor(item)}</strong>
            </div>

            <div className="notification-detail-field">
              <span>Nhóm nghiệp vụ</span>
              <strong>{config.label}</strong>
            </div>

            <div className="notification-detail-field">
              <span>Loại đối tượng</span>
              <strong>{item.entityType || 'Không xác định'}</strong>
            </div>

            <div className="notification-detail-field full">
              <span>Mã tham chiếu</span>

              <code>
                {item.entityId || 'Không có mã tham chiếu'}
              </code>
            </div>
          </div>

          <div className="notification-detail-original">
            <span>Nội dung dữ liệu gốc</span>
            <p>{item.message || 'Không có nội dung gốc.'}</p>
          </div>
        </div>

        <div className="notification-modal-footer">
          <button
            type="button"
            className="notification-modal-cancel"
            onClick={onClose}
          >
            Đóng
          </button>

          {!item.read && (
            <button
              type="button"
              className="notification-modal-confirm"
              disabled={busy}
              onClick={async () => {
                await onRead(item.id)
                onClose()
              }}
            >
              {busy ? 'Đang lưu...' : 'Đánh dấu đã đọc'}
            </button>
          )}
        </div>
      </section>
    </div>
  )
}

export default function NotificationsPage() {
  const { notify } = useToast()

  const [page, setPage] = useState(0)
  const [unreadOnly, setUnreadOnly] = useState(false)

  // Bộ lọc loại nghiệp vụ, độc lập với trạng thái đọc.
  const [category, setCategory] = useState('')

  const [data, setData] = useState({
    content: [],
    page: 0,
    size: PAGE_SIZE,
    totalElements: 0,
    totalPages: 0,
  })

  const [totalCount, setTotalCount] = useState(0)
  const [unreadCount, setUnreadCount] = useState(0)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState('')
  const [markingAll, setMarkingAll] = useState(false)

  const [selectedItem, setSelectedItem] = useState(null)

  const load = useCallback(async (signal) => {
    setLoading(true)
    setError('')

    const categoryQuery = category
      ? { type: category }
      : {}

    try {
      const [result, count, allResult] = await Promise.all([
        notificationApi.list(
          {
            page,
            size: PAGE_SIZE,
            sort: 'createdAt,desc',
            unreadOnly,
            ...categoryQuery,
          },
          { signal }
        ),

        notificationApi.unreadCount(
          categoryQuery,
          { signal }
        ),

        unreadOnly
          ? notificationApi.list(
              {
                page: 0,
                size: 1,
                sort: 'createdAt,desc',
                unreadOnly: false,
                ...categoryQuery,
              },
              { signal }
            )
          : Promise.resolve(null),
      ])

      if (signal?.aborted) return

      setData(result)

      setTotalCount(
        Number(
          allResult?.totalElements ??
          result.totalElements ??
          0
        )
      )

      setUnreadCount(
        Number(count?.unreadCount ?? 0)
      )
    } catch (requestError) {
      if (
        requestError?.name !== 'AbortError' &&
        requestError?.errorCode !== 'REQUEST_ABORTED'
      ) {
        setError(
          requestError.message ||
          'Không thể tải thông báo.'
        )
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false)
      }
    }
  }, [page, unreadOnly, category])

  useEffect(() => {
    const controller = new AbortController()

    load(controller.signal)

    return () => controller.abort()
  }, [load])

  async function handleRead(id) {
    setBusyId(id)

    try {
      await notificationApi.markRead(id)
      await load()

      notify(
        'Đã cập nhật trạng thái thông báo.',
        'success'
      )
    } catch (requestError) {
      notify(
        requestError.message ||
        'Không thể cập nhật thông báo.',
        'error'
      )
    } finally {
      setBusyId('')
    }
  }

  async function handleReadAll() {
    if (unreadCount <= 0) return

    setMarkingAll(true)

    try {
      await notificationApi.markAllRead()
      await load()

      notify(
        'Đã đánh dấu tất cả thông báo là đã đọc.',
        'success'
      )
    } catch (requestError) {
      notify(
        requestError.message ||
        'Không thể cập nhật thông báo.',
        'error'
      )
    } finally {
      setMarkingAll(false)
    }
  }

  async function handleRefresh() {
    await load()
  }

  const readCount = Math.max(
    0,
    totalCount - unreadCount
  )

  const groups = groupNotifications(data.content)

  return (
    <div className="page notification-page">
      <PageHeader
        title="Thông báo"
        description="Theo dõi tiến trình và các sự kiện quan trọng trong quá trình vận hành kho."
        actions={
          <div className="notification-header-actions">
            <Button
              variant="secondary"
              disabled={loading}
              onClick={handleRefresh}
            >
              ↻ Làm mới
            </Button>

            <Button
              disabled={unreadCount === 0 || markingAll}
              onClick={handleReadAll}
            >
              {markingAll
                ? 'Đang cập nhật...'
                : '✓ Đánh dấu tất cả đã đọc'}
            </Button>
          </div>
        }
      />

      {/* Thống kê theo loại đang chọn */}
      <section className="notification-summary">
        <div className="notification-summary-card total">
          <div className="summary-icon">▤</div>
          <div>
            <span>Tổng thông báo</span>
            <strong>{formatNumber(totalCount)}</strong>
            <small>Trong loại đang chọn</small>
          </div>
        </div>

        <div className="notification-summary-card unread">
          <div className="summary-icon">●</div>
          <div>
            <span>Chưa đọc</span>
            <strong>{formatNumber(unreadCount)}</strong>
            <small>Cần được xem xét</small>
          </div>
        </div>

        <div className="notification-summary-card read">
          <div className="summary-icon">✓</div>
          <div>
            <span>Đã đọc</span>
            <strong>{formatNumber(readCount)}</strong>
            <small>Đã được xem</small>
          </div>
        </div>
      </section>

      <section className="notification-panel">
        <div className="notification-panel-header">
          <div>
            <h2>Hoạt động kho</h2>
            <p>
              Các sự kiện được ghi nhận từ dữ liệu nghiệp vụ thực tế.
            </p>
          </div>

          <div className="notification-total-badge">
            {formatNumber(data.totalElements)} thông báo
          </div>
        </div>

        {/* Bộ lọc phân loại nghiệp vụ */}
        <div className="notification-category-filter">
          <div className="notification-filter-heading">
            <span className="notification-filter-icon">☷</span>
            <strong>Phân loại thông báo</strong>
          </div>

          <div className="notification-category-options">
            {TYPE_OPTIONS.map((option) => (
              <button
                key={option.value || 'ALL'}
                type="button"
                className={
                  category === option.value
                    ? 'active'
                    : ''
                }
                aria-pressed={category === option.value}
                onClick={() => {
                  setPage(0)
                  setCategory(option.value)
                }}
              >
                <span>{option.icon}</span>
                {option.label}
              </button>
            ))}
          </div>
        </div>

        {/* Bộ lọc trạng thái đọc riêng biệt */}
        <div className="notification-toolbar">
          <div className="notification-tabs">
            <button
              type="button"
              className={!unreadOnly ? 'active' : ''}
              onClick={() => {
                setPage(0)
                setUnreadOnly(false)
              }}
            >
              Tất cả
            </button>

            <button
              type="button"
              className={unreadOnly ? 'active' : ''}
              onClick={() => {
                setPage(0)
                setUnreadOnly(true)
              }}
            >
              Chưa đọc
              {unreadCount > 0 && (
                <span className="notification-tab-count">
                  {formatNumber(unreadCount)}
                </span>
              )}
            </button>
          </div>

          <span className="notification-sort-label">
            Mới nhất trước
          </span>
        </div>

        {error && (
          <div className="notification-error" role="alert">
            <strong>Không thể tải thông báo</strong>
            <p>{error}</p>
            <Button
              variant="secondary"
              onClick={handleRefresh}
            >
              Thử lại
            </Button>
          </div>
        )}

        {loading && !error ? (
          <div className="notification-loading">
            <div className="notification-loading-spinner" />
            <span>Đang tải dữ liệu thông báo...</span>
          </div>
        ) : !error && data.content.length === 0 ? (
          <div className="notification-empty">
            <div className="notification-empty-icon">♧</div>

            <h3>Không tìm thấy thông báo</h3>

            <p>
              Không có thông báo phù hợp với loại nghiệp vụ
              và trạng thái đang chọn.
            </p>
          </div>
        ) : !error ? (
          <div className="notification-list">
            {groups.map(([date, items]) => (
              <section
                className="notification-date-group"
                key={date}
              >
                <div className="notification-date-heading">
                  <span>{date}</span>
                  <span>{items.length} thông báo</span>
                </div>

                <div className="notification-date-items">
                  {items.map((item) => (
                    <NotificationCard
                      key={item.id}
                      item={item}
                      onRead={handleRead}
                      onDetail={setSelectedItem}
                      busy={busyId === item.id}
                    />
                  ))}
                </div>
              </section>
            ))}
          </div>
        ) : null}

        <Pagination
          page={data.page}
          totalPages={data.totalPages}
          totalElements={data.totalElements}
          noun="thông báo"
          onPageChange={setPage}
        />
      </section>

      <div className="notification-footnote">
        <span>ⓘ</span>
        Bộ lọc phân loại và trạng thái đọc hoạt động độc lập.
        Trạng thái đọc được lưu riêng theo tài khoản.
      </div>

      <NotificationDetailModal
        item={selectedItem}
        onClose={() => setSelectedItem(null)}
        onRead={handleRead}
        busy={busyId === selectedItem?.id}
      />
    </div>
  )
}
