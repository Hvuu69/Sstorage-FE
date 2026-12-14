import { useCallback, useEffect, useRef, useState } from 'react'
import { ROLES } from '../../../app/routeConfig.js'
import { useAuth } from '../../auth/authContext.js'
import { dealerRequestApi } from '../../dealer-requests/api/dealerRequestApi.js'
import { RequestReviewPage } from '../../dealer-requests/pages/DealerRequestPage.jsx'
import UnifiedScanner from '../../identification/components/UnifiedScanner.jsx'
import { productApi } from '../../products/api/productApi.js'
import { outboundApi } from '../api/outboundApi.js'
import {
  Button, DataTable, Field, Input, Modal, PageHeader, Pagination, Select,
  StatusBadge, Textarea, useToast,
} from '../../../shared/ui/index.js'
import './OutboundPage.css'

const EMPTY_PAGE = { content: [], page: 0, size: 20, totalElements: 0, totalPages: 0 }
const STATUS_LABELS = {
  DRAFT: 'Nháp', PENDING_APPROVAL: 'Chờ duyệt', APPROVED: 'Đã duyệt', REJECTED: 'Từ chối',
  CONFIRMED: 'Đã xuất kho', CANCELLED: 'Đã hủy',
}
const TYPE_LABELS = { DEALER: 'Xuất cho đại lý', DISPOSAL: 'Xuất hủy / loại bỏ' }
const REASON_LABELS = {
  EXPIRED: 'Hết hạn', DAMAGED: 'Hư hỏng', DESTROYED: 'Tiêu hủy', LOST: 'Thất thoát', OTHER: 'Khác',
}
const EVIDENCE_LABELS = {
  CONDITION: 'Tình trạng hàng', EXPIRY_LABEL: 'Nhãn hạn sử dụng', PACKING: 'Đóng gói',
  DISPATCH: 'Hàng xuất đi', DISPOSAL_COMPLETED: 'Đã tiêu hủy', HANDOVER_DOCUMENT: 'Biên bản bàn giao', OTHER: 'Khác',
}

function formatDate(value) {
  return value ? new Intl.DateTimeFormat('vi-VN', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(value)) : '—'
}

function DisposalForm({ onClose, onCreated }) {
  const [products, setProducts] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [reason, setReason] = useState('DAMAGED')
  const [note, setNote] = useState('')
  const [search, setSearch] = useState('')
  const [items, setItems] = useState([])
  const [scannerOpen, setScannerOpen] = useState(false)
  const [scanNotice, setScanNotice] = useState('')
  const [evidenceType, setEvidenceType] = useState('CONDITION')
  const [evidenceFile, setEvidenceFile] = useState(null)
  const [evidenceNote, setEvidenceNote] = useState('')
  const [createdDraft, setCreatedDraft] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const timer = window.setTimeout(() => {
      setLoading(true)
      productApi.list({ search: search.trim(), status: 'ACTIVE', page: 0, size: 100, sort: 'name,asc' }, { signal: controller.signal })
        .then((page) => { if (active) setProducts(page.content) })
        .catch((requestError) => { if (active && requestError.errorCode !== 'REQUEST_ABORTED') setError(requestError.message) })
        .finally(() => { if (active) setLoading(false) })
    }, 250)
    return () => { active = false; window.clearTimeout(timer); controller.abort() }
  }, [search])

  function addProduct(product) {
    const normalized = {
      productId: product.productId ?? product.id,
      sku: product.sku,
      productName: product.productName ?? product.name,
      unitSymbol: product.unitSymbol,
      quantity: 1,
    }
    setItems((current) => {
      const existing = current.find((item) => item.productId === normalized.productId)
      return existing
        ? current.map((item) => item.productId === normalized.productId ? { ...item, quantity: item.quantity + 1 } : item)
        : [...current, normalized]
    })
    setScanNotice(`Đã thêm ${normalized.sku} · ${normalized.productName}. Quét lại sẽ cộng thêm 1.`)
  }

  function updateQuantity(productId, value) {
    setItems((current) => current.map((item) => item.productId === productId
      ? { ...item, quantity: Number(value) } : item))
  }

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (!note.trim()) return setError('Vui lòng mô tả tình trạng và lý do xuất hủy.')
    if (items.length === 0) return setError('Vui lòng chọn hoặc quét ít nhất một sản phẩm cần hủy.')
    if (items.some((item) => !Number.isInteger(item.quantity) || item.quantity <= 0)) {
      return setError('Vui lòng chọn sản phẩm và nhập số lượng nguyên dương.')
    }
    if (!evidenceFile) return setError('Vui lòng chọn ảnh hoặc PDF minh chứng tình trạng hàng.')
    setSaving(true)
    let draft = createdDraft
    try {
      draft ??= await outboundApi.createDisposal({ reason, note: note.trim(),
        items: items.map(({ productId, quantity }) => ({ productId, quantity })) })
      setCreatedDraft(draft)
      await outboundApi.addEvidence(draft.outbound.id, {
        file: evidenceFile,
        evidenceType,
        note: evidenceNote,
      })
      onCreated(await outboundApi.get(draft.outbound.id))
    } catch (requestError) {
      setError(draft
        ? `Phiếu nháp đã được tạo nhưng chưa tải được minh chứng: ${requestError.message}`
        : requestError.message)
    } finally {
      setSaving(false)
    }
  }

  const visibleProducts = products

  return <Modal title="Tạo phiếu xuất hủy" onClose={onClose}>
    <form onSubmit={submit}>
      <div className="modal-body outbound-disposal-form">
        <p className="outbound-hint">Phiếu chỉ trừ tồn sau khi quản lý duyệt, có minh chứng hoàn tất và nhân viên xác nhận.</p>
        <Field label="Lý do">
          <Select value={reason} onChange={(event) => setReason(event.target.value)}>
            {Object.entries(REASON_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </Field>
        <Field label="Mô tả tình trạng / ghi chú">
          <Textarea value={note} maxLength={2000} onChange={(event) => setNote(event.target.value)} placeholder="Ví dụ: thùng bị ngấm nước, không còn bảo đảm chất lượng…" />
        </Field>

        <div className="outbound-lines-heading"><strong>1. Chọn sản phẩm cần hủy</strong><Button variant="secondary" onClick={() => setScannerOpen((value) => !value)}>{scannerOpen ? 'Đóng QR' : 'Quét QR'}</Button></div>
        {scannerOpen && <div className="outbound-scanner"><UnifiedScanner compact singleShot onProductDetected={addProduct} />{scanNotice && <p className="outbound-scan-notice">{scanNotice}</p>}</div>}
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Tìm theo SKU hoặc tên sản phẩm…" aria-label="Tìm sản phẩm cần hủy" />
        <div className="outbound-product-picker">
          {loading ? <p>Đang tải sản phẩm…</p> : visibleProducts.length === 0 ? <p>Không tìm thấy sản phẩm phù hợp.</p> : visibleProducts.map((product) => <div className="outbound-product-option" key={product.id}>
            <div><strong>{product.sku}</strong><span>{product.name} · {product.unitSymbol}{Number.isFinite(product.quantityOnHand) ? ` · tồn ${product.quantityOnHand}` : ''}</span></div>
            <Button variant="secondary" onClick={() => addProduct(product)}>Thêm</Button>
          </div>)}
        </div>

        <strong>Sản phẩm đã chọn ({items.length})</strong>
        {items.length === 0 ? <p className="outbound-empty-note">Chưa chọn sản phẩm. Chọn trong danh sách hoặc quét QR.</p> : <div className="table-wrap"><table className="outbound-mini-table"><thead><tr><th>SKU</th><th>Sản phẩm</th><th>Số lượng</th><th></th></tr></thead><tbody>
          {items.map((item) => <tr key={item.productId}><td>{item.sku}</td><td>{item.productName}</td><td><Input aria-label={`Số lượng ${item.sku}`} type="number" min="1" step="1" value={item.quantity} onChange={(event) => updateQuantity(item.productId, event.target.value)} /></td><td><Button variant="danger" onClick={() => setItems((current) => current.filter((currentItem) => currentItem.productId !== item.productId))}>Xóa</Button></td></tr>)}
        </tbody></table></div>}

        <strong>2. Minh chứng tình trạng hàng</strong>
        <div className="outbound-evidence-create">
          <Select value={evidenceType} onChange={(event) => setEvidenceType(event.target.value)}><option value="CONDITION">Ảnh tình trạng hàng</option><option value="EXPIRY_LABEL">Ảnh nhãn hạn sử dụng</option></Select>
          <Input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(event) => setEvidenceFile(event.target.files?.[0] ?? null)} />
          <Input value={evidenceNote} maxLength={1000} onChange={(event) => setEvidenceNote(event.target.value)} placeholder="Ghi chú minh chứng (không bắt buộc)" />
        </div>
        {createdDraft && <p className="outbound-warning">Đã tạo phiếu {createdDraft.outbound.receiptCode}. Hãy tải lại minh chứng để hoàn tất bước này.</p>}
        {error && <p className="field-error" role="alert">{error}</p>}
      </div>
      <div className="modal-actions"><Button variant="secondary" onClick={onClose} disabled={saving}>Đóng</Button><Button type="submit" disabled={saving || loading}>{saving ? 'Đang xử lý…' : createdDraft ? 'Tải lại minh chứng' : 'Tạo phiếu và tải minh chứng'}</Button></div>
    </form>
  </Modal>
}

function EvidenceForm({ outbound, onUploaded }) {
  const completionRequired = outbound.outboundType === 'DISPOSAL' && outbound.status === 'APPROVED'
  const defaultType = outbound.outboundType === 'DISPOSAL'
    ? (completionRequired ? 'DISPOSAL_COMPLETED' : 'CONDITION') : 'PACKING'
  const evidenceOptions = completionRequired
    ? [['DISPOSAL_COMPLETED', EVIDENCE_LABELS.DISPOSAL_COMPLETED]]
    : Object.entries(EVIDENCE_LABELS)
  const [file, setFile] = useState(null)
  const [evidenceType, setEvidenceType] = useState(defaultType)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function upload(event) {
    event.preventDefault()
    if (!file) return setError('Vui lòng chọn ảnh hoặc tệp PDF.')
    setBusy(true)
    setError('')
    try {
      await outboundApi.addEvidence(outbound.id, { file, evidenceType, note })
      await onUploaded()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return <form className="outbound-evidence-form" onSubmit={upload}>
    <strong>{completionRequired ? 'Minh chứng đã hoàn tất tiêu hủy (bắt buộc)' : 'Thêm minh chứng'}</strong>
    <Select value={evidenceType} onChange={(event) => setEvidenceType(event.target.value)} disabled={completionRequired}>
      {evidenceOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </Select>
    <Input type="file" accept="image/png,image/jpeg,image/webp,application/pdf" onChange={(event) => setFile(event.target.files?.[0] ?? null)} />
    <Input value={note} maxLength={1000} onChange={(event) => setNote(event.target.value)} placeholder="Ghi chú cho minh chứng (không bắt buộc)" />
    {error && <span className="field-error">{error}</span>}
    <Button type="submit" disabled={busy}>{busy ? 'Đang tải…' : 'Tải minh chứng'}</Button>
  </form>
}

function OutboundDetail({ detail, role, onClose, onChanged }) {
  const { notify } = useToast()
  const [busy, setBusy] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const outbound = detail.outbound
  const isStaff = role === ROLES.WAREHOUSE_STAFF
  const isManager = role === ROLES.WAREHOUSE_MANAGER
  const canUpload = isStaff && !['CONFIRMED', 'CANCELLED', 'REJECTED', 'PENDING_APPROVAL'].includes(outbound.status)
  const completionEvidenceRequired = isStaff && outbound.outboundType === 'DISPOSAL' && outbound.status === 'APPROVED'
  const hasCompletionEvidence = detail.evidences.some((evidence) => evidence.evidenceType === 'DISPOSAL_COMPLETED')

  const refresh = useCallback(async () => {
    const result = await outboundApi.get(outbound.id)
    onChanged(result, false)
  }, [onChanged, outbound.id])

  async function act(operation, successMessage) {
    setBusy(true)
    try {
      const result = await operation()
      notify(successMessage)
      onChanged(result, true)
    } catch (requestError) {
      notify(requestError.message, 'error')
    } finally {
      setBusy(false)
    }
  }

  async function viewEvidence(evidence) {
    try {
      const blob = await outboundApi.downloadEvidence(outbound.id, evidence.id)
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      link.click()
      window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch (requestError) {
      notify(requestError.message, 'error')
    }
  }

  return <Modal title={`Chi tiết ${outbound.receiptCode}`} onClose={onClose}>
    <div className="modal-body outbound-detail">
      <div className="detail-grid">
        <div><span>Loại phiếu</span><strong>{TYPE_LABELS[outbound.outboundType]}</strong></div>
        <div><span>Trạng thái</span><StatusBadge status={outbound.status} labels={STATUS_LABELS} /></div>
        {outbound.dealerName && <div><span>Đại lý</span><strong>{outbound.dealerName}</strong></div>}
        {outbound.requestCode && <div><span>Yêu cầu nguồn</span><strong>{outbound.requestCode}</strong></div>}
        {outbound.disposalReason && <div><span>Lý do loại bỏ</span><strong>{REASON_LABELS[outbound.disposalReason]}</strong></div>}
        <div><span>Ngày tạo</span><strong>{formatDate(outbound.createdAt)}</strong></div>
        {detail.note && <div className="full"><span>Ghi chú</span><strong>{detail.note}</strong></div>}
        {detail.reviewNote && <div className="full"><span>Lý do từ chối</span><strong>{detail.reviewNote}</strong></div>}
      </div>

      <section><h3>Sản phẩm</h3><div className="table-wrap"><table className="outbound-mini-table"><thead><tr><th>SKU</th><th>Sản phẩm</th><th>ĐVT</th><th>Số lượng</th></tr></thead><tbody>
        {detail.items.map((item) => <tr key={item.id}><td>{item.sku}</td><td>{item.productName}</td><td>{item.unitSymbol}</td><td>{item.quantity}</td></tr>)}
      </tbody></table></div></section>

      <section><h3>Minh chứng ({detail.evidences.length})</h3>
        {detail.evidences.length === 0 ? <p className="outbound-empty-note">Chưa có minh chứng.</p> : <div className="outbound-evidences">
          {detail.evidences.map((evidence) => <div key={evidence.id} className="outbound-evidence">
            <div><strong>{EVIDENCE_LABELS[evidence.evidenceType]}</strong><span>{evidence.originalFilename} · {Math.ceil(evidence.fileSize / 1024)} KB · {formatDate(evidence.uploadedAt)}</span>{evidence.note && <span>{evidence.note}</span>}</div>
            <Button variant="secondary" onClick={() => viewEvidence(evidence)}>Xem</Button>
          </div>)}
        </div>}
      </section>

      {completionEvidenceRequired && !hasCompletionEvidence && <p className="outbound-warning" role="status">Bạn phải tải minh chứng “Đã tiêu hủy” trước khi có thể xác nhận hủy hàng và cập nhật tồn kho.</p>}
      {canUpload && <EvidenceForm key={`${outbound.id}-${outbound.status}-${detail.evidences.length}`} outbound={outbound} onUploaded={refresh} />}

      {isManager && outbound.outboundType === 'DISPOSAL' && outbound.status === 'PENDING_APPROVAL' && <div className="outbound-review">
        <Textarea value={rejectReason} maxLength={2000} onChange={(event) => setRejectReason(event.target.value)} placeholder="Nhập lý do nếu từ chối" />
      </div>}
    </div>
    <div className="modal-actions">
      <Button variant="secondary" onClick={onClose}>Đóng</Button>
      {isStaff && outbound.status === 'DRAFT' && <Button variant="danger" disabled={busy} onClick={() => act(() => outboundApi.cancel(outbound.id), 'Đã hủy phiếu xuất.')}>Hủy phiếu</Button>}
      {isStaff && outbound.outboundType === 'DISPOSAL' && outbound.status === 'DRAFT' && <Button disabled={busy} onClick={() => act(() => outboundApi.submit(outbound.id), 'Đã gửi phiếu cho quản lý duyệt.')}>Gửi duyệt</Button>}
      {isManager && outbound.outboundType === 'DISPOSAL' && outbound.status === 'PENDING_APPROVAL' && <>
        <Button variant="danger" disabled={busy || !rejectReason.trim()} onClick={() => act(() => outboundApi.reject(outbound.id, rejectReason.trim()), 'Đã từ chối phiếu xuất hủy.')}>Từ chối</Button>
        <Button disabled={busy} onClick={() => act(() => outboundApi.approve(outbound.id), 'Đã duyệt phiếu xuất hủy.')}>Phê duyệt</Button>
      </>}
      {isStaff && ((outbound.outboundType === 'DEALER' && outbound.status === 'DRAFT') || (outbound.outboundType === 'DISPOSAL' && outbound.status === 'APPROVED')) && <Button disabled={busy || (completionEvidenceRequired && !hasCompletionEvidence)} title={completionEvidenceRequired && !hasCompletionEvidence ? 'Hãy tải minh chứng đã hoàn tất tiêu hủy trước.' : undefined} onClick={() => act(() => outboundApi.confirm(outbound.id), 'Đã xác nhận xuất kho và cập nhật tồn.')}>{outbound.outboundType === 'DISPOSAL' ? 'Xác nhận đã hủy hàng' : 'Xác nhận đã xuất'}</Button>}
    </div>
  </Modal>
}

export default function OutboundPage() {
  const { currentUser } = useAuth()
  const { notify } = useToast()
  const isStaff = currentUser?.role === ROLES.WAREHOUSE_STAFF
  const [tab, setTab] = useState('queue')
  const [queue, setQueue] = useState(EMPTY_PAGE)
  const [dealerQueue, setDealerQueue] = useState(EMPTY_PAGE)
  const [records, setRecords] = useState(EMPTY_PAGE)
  const [queueLoading, setQueueLoading] = useState(false)
  const [recordsLoading, setRecordsLoading] = useState(false)
  const [queueError, setQueueError] = useState('')
  const [recordsError, setRecordsError] = useState('')
  const [queuePage, setQueuePage] = useState(0)
  const [recordPage, setRecordPage] = useState(0)
  const [typeFilter, setTypeFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [detail, setDetail] = useState(null)
  const [reviewRequest, setReviewRequest] = useState(null)
  const [creatingDisposal, setCreatingDisposal] = useState(false)
  const [creatingRequestId, setCreatingRequestId] = useState(null)
  const recordsControllerRef = useRef(null)

  const loadQueue = useCallback(async () => {
    setQueueLoading(true)
    setQueueError('')
    try {
      if (isStaff) {
        setQueue(await dealerRequestApi.listApproved({ page: queuePage, size: 20, sort: 'reviewedAt,desc' }))
        setDealerQueue(EMPTY_PAGE)
      } else {
        const [pendingDealers, pendingDisposals] = await Promise.all([
          dealerRequestApi.listAll({ status: 'PENDING', page: 0, size: 20, sort: 'createdAt,desc' }),
          outboundApi.list({ type: 'DISPOSAL', status: 'PENDING_APPROVAL', page: 0, size: 20, sort: 'createdAt,desc' }),
        ])
        setDealerQueue(pendingDealers)
        setQueue(pendingDisposals)
      }
    } catch (error) {
      setQueueError(error.message)
    } finally {
      setQueueLoading(false)
    }
  }, [isStaff, queuePage])

  const loadRecords = useCallback(async () => {
    recordsControllerRef.current?.abort()
    const controller = new AbortController()
    recordsControllerRef.current = controller
    setRecordsLoading(true)
    setRecordsError('')
    try {
      const result = await outboundApi.list(
        { type: typeFilter, status: statusFilter, page: recordPage, size: 20, sort: 'createdAt,desc' },
        { signal: controller.signal },
      )
      if (!controller.signal.aborted) setRecords(result)
    } catch (error) {
      if (!controller.signal.aborted && error.errorCode !== 'REQUEST_ABORTED') setRecordsError(error.message)
    } finally {
      if (recordsControllerRef.current === controller) {
        recordsControllerRef.current = null
        if (!controller.signal.aborted) setRecordsLoading(false)
      }
    }
  }, [recordPage, statusFilter, typeFilter])

  useEffect(() => {
    const timer = window.setTimeout(loadQueue, 0)
    return () => window.clearTimeout(timer)
  }, [loadQueue])
  useEffect(() => {
    const timer = window.setTimeout(loadRecords, 0)
    return () => { window.clearTimeout(timer); recordsControllerRef.current?.abort() }
  }, [loadRecords])

  async function openDetail(id) {
    try { setDetail(await outboundApi.get(id)) }
    catch (error) { notify(error.message, 'error') }
  }

  async function openDealerReview(id) {
    try { setReviewRequest(await dealerRequestApi.get(id)) }
    catch (error) { notify(error.message, 'error') }
  }

  async function createFromRequest(request) {
    setCreatingRequestId(request.id)
    try {
      const created = await outboundApi.createDealer(request.id)
      notify('Đã lập phiếu xuất cho yêu cầu đại lý.')
      setDetail(created)
      await Promise.all([loadQueue(), loadRecords()])
    } catch (error) {
      notify(error.message, 'error')
    } finally {
      setCreatingRequestId(null)
    }
  }

  function handleChanged(updated, reload = true) {
    setDetail(updated)
    if (reload) Promise.all([loadQueue(), loadRecords()])
  }

  const staffQueueColumns = [
    { key: 'requestCode', label: 'Yêu cầu' },
    { key: 'dealerName', label: 'Đại lý' },
    { key: 'totalLines', label: 'Số mặt hàng' },
    { key: 'totalQuantity', label: 'Tổng số lượng' },
    { key: 'reviewedAt', label: 'Được duyệt lúc', render: (row) => formatDate(row.reviewedAt) },
    { key: 'actions', label: '', render: (row) => <Button disabled={creatingRequestId === row.id} onClick={() => createFromRequest(row)}>{creatingRequestId === row.id ? 'Đang lập…' : 'Lập phiếu xuất'}</Button> },
  ]
  const dealerQueueColumns = [
    { key: 'requestCode', label: 'Yêu cầu' },
    { key: 'dealerName', label: 'Đại lý', render: (row) => `${row.dealerCode} · ${row.dealerName}` },
    { key: 'totalLines', label: 'Số mặt hàng' },
    { key: 'totalQuantity', label: 'Tổng số lượng' },
    { key: 'createdAt', label: 'Gửi lúc', render: (row) => formatDate(row.createdAt) },
    { key: 'actions', label: '', render: (row) => <Button variant="secondary" onClick={() => openDealerReview(row.id)}>Xem & duyệt</Button> },
  ]
  const disposalQueueColumns = [
    { key: 'receiptCode', label: 'Phiếu' },
    { key: 'disposalReason', label: 'Lý do', render: (row) => REASON_LABELS[row.disposalReason] },
    { key: 'itemCount', label: 'Số mặt hàng' },
    { key: 'totalQuantity', label: 'Tổng số lượng' },
    { key: 'createdAt', label: 'Gửi lúc', render: (row) => formatDate(row.createdAt) },
    { key: 'actions', label: '', render: (row) => <Button variant="secondary" onClick={() => openDetail(row.id)}>Xem & duyệt</Button> },
  ]

  const recordColumns = [
    { key: 'receiptCode', label: 'Mã phiếu' },
    { key: 'outboundType', label: 'Loại xuất', render: (row) => TYPE_LABELS[row.outboundType] },
    { key: 'destination', label: 'Đại lý / lý do', render: (row) => row.dealerName ?? REASON_LABELS[row.disposalReason] ?? '—' },
    { key: 'totalQuantity', label: 'Tổng SL' },
    { key: 'status', label: 'Trạng thái', render: (row) => <StatusBadge status={row.status} labels={STATUS_LABELS} /> },
    { key: 'createdAt', label: 'Ngày tạo', render: (row) => formatDate(row.createdAt) },
    { key: 'actions', label: '', render: (row) => <Button variant="secondary" onClick={() => openDetail(row.id)}>Chi tiết</Button> },
  ]

  return <div className="page outbound-page">
    <PageHeader title="Quản lý xuất kho" description="Tồn kho chỉ thay đổi khi nhân viên xác nhận phiếu hợp lệ."
      actions={isStaff && <Button onClick={() => setCreatingDisposal(true)}>+ Tạo phiếu xuất hủy</Button>} />

    <div className="outbound-tabs">
      <Button variant={tab === 'queue' ? 'primary' : 'secondary'} onClick={() => setTab('queue')}>Việc cần xử lý ({queue.totalElements + dealerQueue.totalElements})</Button>
      <Button variant={tab === 'records' ? 'primary' : 'secondary'} onClick={() => setTab('records')}>Tất cả phiếu</Button>
    </div>

    {tab === 'queue' && isStaff && <section className="card">
      <div className="outbound-section-heading"><div><h2>Yêu cầu đại lý đã được duyệt</h2><p>Lập phiếu và xác nhận giao hàng từ yêu cầu đã được quản lý duyệt.</p></div><Button variant="secondary" onClick={loadQueue}>Làm mới</Button></div>
      <DataTable columns={staffQueueColumns} rows={queue.content} loading={queueLoading} error={queueError} onRetry={loadQueue} emptyMessage="Không có yêu cầu đã duyệt cần xuất hàng." />
      <Pagination page={queue.page} totalPages={queue.totalPages} totalElements={queue.totalElements} noun="yêu cầu" onPageChange={setQueuePage} />
    </section>}

    {tab === 'queue' && !isStaff && <div className="outbound-manager-queue">
      <section className="card">
        <div className="outbound-section-heading"><div><h2>Yêu cầu hàng từ đại lý</h2><p>Manager xem chi tiết và phê duyệt hoặc từ chối trước khi nhân viên lập phiếu xuất.</p></div><Button variant="secondary" onClick={loadQueue}>Làm mới</Button></div>
        <DataTable columns={dealerQueueColumns} rows={dealerQueue.content} loading={queueLoading} error={queueError} onRetry={loadQueue} emptyMessage="Không có yêu cầu đại lý chờ duyệt." />
      </section>
      <section className="card">
        <div className="outbound-section-heading"><div><h2>Phiếu xuất hủy chờ duyệt</h2><p>Kiểm tra danh sách sản phẩm và minh chứng trước khi phê duyệt.</p></div></div>
        <DataTable columns={disposalQueueColumns} rows={queue.content} loading={queueLoading} error={queueError} onRetry={loadQueue} emptyMessage="Không có phiếu xuất hủy chờ duyệt." />
      </section>
    </div>}

    {tab === 'records' && <section className="card">
      <div className="filter-bar outbound-filters">
        <Field label="Loại xuất"><Select value={typeFilter} onChange={(event) => { setTypeFilter(event.target.value); setRecordPage(0) }}><option value="">Tất cả loại xuất</option>{Object.entries(TYPE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
        <Field label="Trạng thái"><Select value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setRecordPage(0) }}><option value="">Tất cả trạng thái</option>{Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></Field>
      </div>
      <div className="outbound-filter-summary">Đang hiển thị: <strong>{typeFilter ? TYPE_LABELS[typeFilter] : 'tất cả loại xuất'}</strong> · <strong>{statusFilter ? STATUS_LABELS[statusFilter] : 'tất cả trạng thái'}</strong></div>
      <DataTable columns={recordColumns} rows={records.content} loading={recordsLoading} error={recordsError} onRetry={loadRecords} />
      <Pagination page={records.page} totalPages={records.totalPages} totalElements={records.totalElements} noun="phiếu" onPageChange={setRecordPage} />
    </section>}

    {creatingDisposal && <DisposalForm onClose={() => { setCreatingDisposal(false); loadRecords() }} onCreated={(created) => { setCreatingDisposal(false); setDetail(created); notify('Đã tạo phiếu xuất hủy và tải minh chứng.'); Promise.all([loadQueue(), loadRecords()]) }} />}
    {detail && <OutboundDetail detail={detail} role={currentUser.role} onClose={() => setDetail(null)} onChanged={handleChanged} />}
    {reviewRequest && <RequestReviewPage request={reviewRequest} onClose={() => setReviewRequest(null)} onChanged={async () => { await loadQueue(); setReviewRequest(null) }} />}
  </div>
}
