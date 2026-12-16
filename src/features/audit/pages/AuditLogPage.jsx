import {
  useEffect,
  useMemo,
  useState,
} from 'react'

import usePagedResource from '../../../shared/hooks/usePagedResource.js'

import {
  DataTable,
  PageHeader,
  Pagination,
  Select,
  useToast,
} from '../../../shared/ui/index.js'

import { auditApi } from '../api/auditApi.js'

function toIso(value) {
  if (!value) return undefined

  const date = new Date(value)

  return Number.isNaN(date.getTime())
    ? undefined
    : date.toISOString()
}

function formatDate(value) {
  if (!value) return '—'

  return new Intl.DateTimeFormat(
    'vi-VN',
    {
      dateStyle: 'short',
      timeStyle: 'medium',
    }
  ).format(new Date(value))
}

function formatValues(value) {
  if (!value) return '—'

  try {
    return JSON.stringify(
      JSON.parse(value),
      null,
      2
    )
  } catch {
    return value
  }
}

function EventDetails({ event }) {
  return (
    <details className="audit-details">
      <summary>Chi tiết</summary>

      <div>
        <span>Đối tượng</span>
        <strong>
          {event.entityType}
          {event.entityId ? ` · ${event.entityId}` : ''}
        </strong>
      </div>

      {(event.oldValues || event.newValues) && (
        <div className="audit-value-grid">
          {event.oldValues && (
            <section>
              <strong>Trước</strong>
              <pre>{formatValues(event.oldValues)}</pre>
            </section>
          )}

          {event.newValues && (
            <section>
              <strong>Sau</strong>
              <pre>{formatValues(event.newValues)}</pre>
            </section>
          )}
        </div>
      )}
    </details>
  )
}

export default function AuditLogPage() {
  const { notify } = useToast()

  const [actor, setActor] = useState('')
  const [action, setAction] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')

  const [options, setOptions] = useState({
    actors: [],
    actions: [],
  })

  const filters = useMemo(
    () => ({
      actor: actor || undefined,
      action: action || undefined,
      from: toIso(from),
      to: toIso(to),
    }),
    [actor, action, from, to]
  )

  const list = usePagedResource(
    auditApi.list,
    {
      filters,
      sort: 'createdAt,desc',
      size: 20,
    }
  )

  useEffect(() => {
    let active = true

    auditApi.filters()
      .then((data) => {
        if (active) {
          setOptions(data)
        }
      })
      .catch((error) => {
        if (active) {
          notify(error.message, 'error')
        }
      })

    return () => {
      active = false
    }
  }, [notify])

  const columns = [
    {
      key: 'createdAt',
      label: 'Thời gian',
      render: (event) => formatDate(event.createdAt),
    },
    {
      key: 'actor',
      label: 'Người dùng',
      render: (event) => (
        <strong>{event.actor}</strong>
      ),
    },
    {
      key: 'action',
      label: 'Hành động',
      render: (event) => (
        <code>{event.action}</code>
      ),
    },
    {
      key: 'details',
      label: 'Thông tin',
      render: (event) => (
        <EventDetails event={event} />
      ),
    },
  ]

  return (
    <div className="page">
      <PageHeader
        title="Nhật ký hệ thống"
        description="Theo dõi hành động của người dùng theo thời gian, người thực hiện và loại hành động."
      />

      <section className="card">
        <div className="audit-filters">
          <Select
            aria-label="Lọc theo người dùng"
            value={actor}
            onChange={(event) => {
              list.beginChange()
              list.setPage(0)
              setActor(event.target.value)
            }}
          >
            <option value="">Tất cả người dùng</option>

            {options.actors.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>

          <Select
            aria-label="Lọc theo hành động"
            value={action}
            onChange={(event) => {
              list.beginChange()
              list.setPage(0)
              setAction(event.target.value)
            }}
          >
            <option value="">Tất cả hành động</option>

            {options.actions.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </Select>

          <label className="field">
            <span>Từ thời gian</span>
            <input
              className="input"
              type="datetime-local"
              value={from}
              onChange={(event) => {
                list.beginChange()
                list.setPage(0)
                setFrom(event.target.value)
              }}
            />
          </label>

          <label className="field">
            <span>Đến thời gian</span>
            <input
              className="input"
              type="datetime-local"
              value={to}
              onChange={(event) => {
                list.beginChange()
                list.setPage(0)
                setTo(event.target.value)
              }}
            />
          </label>
        </div>

        <DataTable
          columns={columns}
          rows={list.result.content}
          loading={list.loading}
          error={list.error}
          onRetry={list.load}
          emptyMessage="Chưa có nhật ký phù hợp với bộ lọc."
        />

        <Pagination
          page={list.page}
          totalPages={list.result.totalPages}
          totalElements={list.result.totalElements}
          noun="hành động"
          onPageChange={(page) => {
            list.beginChange()
            list.setPage(page)
          }}
        />
      </section>
    </div>
  )
}