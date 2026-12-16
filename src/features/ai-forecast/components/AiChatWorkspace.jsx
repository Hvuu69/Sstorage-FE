import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { aiForecastApi } from '../api/aiForecastApi.js'
import AiCameraScannerModal from './AiCameraScannerModal.jsx'
import { FormattedChatMessage } from './WmsChatWidget.jsx'
import {
  INITIAL_WELCOME_MESSAGE,
  autoTitleFromMessage,
  createEmptyThread,
  getSpeechRecognitionCtor,
  processImageAttachment,
  sortThreads,
} from '../utils/chatThreads.js'
import { useToast } from '../../../shared/ui/index.js'

const HORIZON_OPTIONS = [7, 14, 21, 30]
const ACTIVE_SESSION_KEY_PREFIX = 'smartwh_ai_active_session_v1'

function getUserKey(user) {
  return String(user?.userId || user?.id || user?.email || '').trim()
}

function readSavedActiveSessionId(userKey) {
  if (!userKey || typeof window === 'undefined' || !window.sessionStorage) return ''
  try {
    return window.sessionStorage.getItem(`${ACTIVE_SESSION_KEY_PREFIX}:${userKey}`) || ''
  } catch {
    return ''
  }
}

function writeSavedActiveSessionId(userKey, sessionId) {
  if (!userKey || typeof window === 'undefined' || !window.sessionStorage) return
  try {
    if (sessionId) {
      window.sessionStorage.setItem(`${ACTIVE_SESSION_KEY_PREFIX}:${userKey}`, sessionId)
    } else {
      window.sessionStorage.removeItem(`${ACTIVE_SESSION_KEY_PREFIX}:${userKey}`)
    }
  } catch {
    // ignore storage errors
  }
}

function mapDbMessageToUi(msg) {
  const meta = msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : {}
  const isReport = msg.intent === 'AUTO_REPORT' || Boolean(meta.report_link)
  return {
    id: String(msg.id ?? `m-${msg.sequence_no ?? Date.now()}`),
    sequenceNo: msg.sequence_no ?? 0,
    role: msg.role === 'user' ? 'user' : 'assistant',
    text: String(msg.content ?? ''),
    images: Array.isArray(msg.attachments) ? msg.attachments : [],
    listedItems: Array.isArray(msg.listed_items) ? msg.listed_items : [],
    sources: Array.isArray(msg.data_sources) ? msg.data_sources : [],
    suggestions: Array.isArray(msg.suggested_questions) ? msg.suggested_questions : [],
    intent: msg.intent ?? null,
    inScope: msg.in_scope !== false,
    reportLink: isReport ? String(meta.report_link || '/reports') : null,
    reportHorizonDays: meta.horizon_days ? Number(meta.horizon_days) : null,
    createdAt: msg.created_at ?? new Date().toISOString(),
  }
}

function extractSkusFromListedItems(items = []) {
  if (!Array.isArray(items)) return []
  return items
    .filter((it) => it && it.sku_id)
    .map((it) => ({
      sku_id: String(it.sku_id),
      warehouse_id: String(it.warehouse_id || 'MAIN_WMS'),
    }))
}

function mapDbSessionToThread(session, existing = null) {
  const mem = session.memory && typeof session.memory === 'object' ? session.memory : {}
  const hasMessages = Array.isArray(session.messages)
  const uiMessages = hasMessages
    ? [{ ...INITIAL_WELCOME_MESSAGE }, ...session.messages.map(mapDbMessageToUi)]
    : existing?.messages ?? [{ ...INITIAL_WELCOME_MESSAGE }]

  let latestListed = Array.isArray(mem.last_listed_items) ? mem.last_listed_items : []
  if (hasMessages) {
    for (let i = session.messages.length - 1; i >= 0; i -= 1) {
      const li = session.messages[i]?.listed_items
      if (Array.isArray(li) && li.length > 0) {
        latestListed = li
        break
      }
    }
  } else if (existing?.listedItems?.length > 0 && latestListed.length === 0) {
    latestListed = existing.listedItems
  }

  return {
    id: String(session.session_id),
    persisted: true,
    title: session.title || 'Cuộc trò chuyện mới',
    pinned: Boolean(session.pinned),
    memoryEnabled: session.memory_enabled !== false,
    createdAt: session.created_at || existing?.createdAt || new Date().toISOString(),
    updatedAt: session.updated_at || existing?.updatedAt || new Date().toISOString(),
    messageCount: Number(session.message_count ?? (hasMessages ? session.messages.length : existing?.messageCount ?? 0)),
    messagesLoaded: hasMessages ? true : Boolean(existing?.messagesLoaded),
    messages: uiMessages,
    listedItems: latestListed,
    lastListedSkus: extractSkusFromListedItems(latestListed),
    memory: {
      last_sku: mem.last_sku ?? null,
      last_warehouse: mem.last_warehouse ?? null,
      last_horizon_days: mem.last_horizon_days ?? 14,
      last_intent: mem.last_intent ?? null,
      last_alert_branch: mem.last_alert_branch ?? null,
      checked_skus: Array.isArray(mem.checked_skus) ? mem.checked_skus : [],
      turn_count: Number(mem.turn_count ?? 0),
      last_listed_items: latestListed,
    },
  }
}

function getShortDisplayName(user) {
  const full = String(user?.fullName || '').trim()
  if (!full) return 'bạn'
  const parts = full.split(/\s+/)
  return parts[parts.length - 1] || full
}

function getInitials(user) {
  const full = String(user?.fullName || user?.email || 'WH').trim()
  const parts = full.split(/\s+/)
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase()
  }
  return full.slice(0, 2).toUpperCase()
}

function formatRelativeTimeVi(isoStr) {
  if (!isoStr) return ''
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(isoStr).getTime()) / 1000))
  if (diffSec < 90) return 'vừa xong'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} phút trước`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} giờ trước`
  return `${Math.floor(diffSec / 86400)} ngày trước`
}

export default function AiChatWorkspace({ user, onOpenForecastTab }) {
  const navigate = useNavigate()
  const { notify } = useToast()
  const userKey = getUserKey(user)

  const [threads, setThreads] = useState([])
  const [activeId, setActiveId] = useState(() => readSavedActiveSessionId(userKey))
  const [loadingSessions, setLoadingSessions] = useState(true)
  const [loadingMessages, setLoadingMessages] = useState(false)
  const [userMemories, setUserMemories] = useState([])
  const [newMemoryKey, setNewMemoryKey] = useState('')
  const [newMemoryValue, setNewMemoryValue] = useState('')

  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [showSearch, setShowSearch] = useState(false)
  const [threadSearch, setThreadSearch] = useState('')
  const [showAllThreads, setShowAllThreads] = useState(false)
  const [editingThreadId, setEditingThreadId] = useState(null)
  const [editingTitle, setEditingTitle] = useState('')

  const [showMemoryPanel, setShowMemoryPanel] = useState(false)
  const [showThreadMenu, setShowThreadMenu] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)

  const [input, setInput] = useState('')
  const [horizonDays, setHorizonDays] = useState(14)
  const [pendingImages, setPendingImages] = useState([])
  const [sending, setSending] = useState(false)
  const [listening, setListening] = useState(false)
  const [dragActive, setDragActive] = useState(false)
  const [composerFocused, setComposerFocused] = useState(false)

  const fileInputRef = useRef(null)
  const messagesEndRef = useRef(null)
  const recognitionRef = useRef(null)
  const selectSeqRef = useRef(0)
  const composerRef = useRef(null)
  const textareaRef = useRef(null)

  const isComposerExpanded =
    composerFocused || input.trim().length > 0 || pendingImages.length > 0 || listening

  const expandComposerAndFocus = () => {
    setComposerFocused(true)
    window.requestAnimationFrame(() => {
      textareaRef.current?.focus()
    })
  }

  const activeThread = useMemo(
    () => threads.find((th) => th.id === activeId) ?? threads[0] ?? null,
    [threads, activeId],
  )
  const memoryEnabled = activeThread ? activeThread.memoryEnabled !== false : true

  // 1. Atomically load persisted sessions, user memories & active session messages from PostgreSQL
  useEffect(() => {
    if (!userKey) {
      setThreads([])
      setUserMemories([])
      setActiveId('')
      setLoadingSessions(false)
      return undefined
    }
    let cancelled = false

    async function bootstrapFromDb() {
      setThreads([])
      setUserMemories([])
      setLoadingSessions(true)
      setLoadingMessages(false)
      try {
        const [sessRes, memRes] = await Promise.all([
          aiForecastApi.listChatSessions({ user_id: userKey, limit: 50 }),
          aiForecastApi
            .listUserMemories({ user_id: userKey, active_only: true })
            .catch(() => ({ memories: [] })),
        ])
        if (cancelled) return

        const rawSessions = Array.isArray(sessRes?.sessions) ? sessRes.sessions : []
        setUserMemories(Array.isArray(memRes?.memories) ? memRes.memories : [])

        if (rawSessions.length > 0) {
          // Keep persisted sessions that have messages (or are pinned) in "Gần đây"
          const mapped = sortThreads(
            rawSessions
              .filter((s) => Number(s.message_count ?? 0) > 0 || Boolean(s.pinned))
              .map((s) => mapDbSessionToThread(s)),
          )
          const savedId = readSavedActiveSessionId(userKey)
          const savedMatch = savedId ? mapped.find((t) => t.id === savedId) : null

          if (savedMatch) {
            // Same tab F5 reload while viewing a specific saved thread -> restore that thread
            let hydrated = mapped
            try {
              const detail = await aiForecastApi.getChatSession(savedMatch.id, { user_id: userKey })
              if (cancelled) return
              hydrated = sortThreads(
                mapped.map((th) => (th.id === savedMatch.id ? mapDbSessionToThread(detail, th) : th)),
              )
            } catch {
              // Keep summary if detail fetch fails transiently
            }
            if (cancelled) return
            setThreads(hydrated)
            setActiveId(savedMatch.id)
          } else {
            // Fresh login or reopened browser/tab -> start a brand new conversation,
            // while keeping all previous chats in "Gần đây" until user clicks one!
            const draft = { ...createEmptyThread(), persisted: false, messagesLoaded: true }
            setThreads([draft, ...mapped])
            setActiveId(draft.id)
          }
        } else {
          // Fresh account with no saved history -> start clean draft
          const draft = { ...createEmptyThread(), persisted: false, messagesLoaded: true }
          setThreads([draft])
          setActiveId(draft.id)
        }
      } catch (err) {
        if (cancelled || err?.errorCode === 'REQUEST_ABORTED') return
        const fallback = { ...createEmptyThread(), persisted: false, messagesLoaded: true }
        setThreads([fallback])
        setActiveId(fallback.id)
      } finally {
        if (!cancelled) setLoadingSessions(false)
      }
    }

    bootstrapFromDb()
    return () => {
      cancelled = true
    }
  }, [userKey])

  // 2. Cleanly hydrate a thread's full ordered messages from PostgreSQL when selected from sidebar
  const handleSelectThread = async (threadId) => {
    setActiveId(threadId)
    const target = threads.find((th) => th.id === threadId)
    writeSavedActiveSessionId(userKey, target?.persisted ? threadId : '')
    if (!target || !target.persisted || target.messagesLoaded) return

    const reqSeq = ++selectSeqRef.current
    setLoadingMessages(true)
    try {
      const detail = await aiForecastApi.getChatSession(threadId, { user_id: userKey })
      if (selectSeqRef.current !== reqSeq) return
      setThreads((prev) =>
        sortThreads(
          prev.map((th) => (th.id === threadId ? mapDbSessionToThread(detail, th) : th)),
        ),
      )
    } catch {
      if (selectSeqRef.current !== reqSeq) return
      notify('Không thể tải lịch sử tin nhắn của luồng này từ cơ sở dữ liệu.', 'error')
    } finally {
      if (selectSeqRef.current === reqSeq) {
        setLoadingMessages(false)
      }
    }
  }

  useEffect(() => {
    if (!userKey) return
    if (activeThread?.persisted && activeThread?.id) {
      writeSavedActiveSessionId(userKey, activeThread.id)
    } else if (activeThread && !activeThread.persisted) {
      writeSavedActiveSessionId(userKey, '')
    }
  }, [userKey, activeThread])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [activeThread?.messages?.length, sending])

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop()
      } catch {
        // ignore
      }
    }
  }, [])

  const visibleThreads = useMemo(() => {
    const q = threadSearch.trim().toLowerCase()
    // Only show real saved/non-empty conversations under "Gần đây" (hide unsent blank draft)
    const savedOnly = threads.filter((th) => th.persisted || (th.messageCount ?? 0) > 0)
    const ordered = sortThreads(savedOnly)
    if (!q) return ordered
    return ordered.filter(
      (th) =>
        th.title.toLowerCase().includes(q) ||
        th.messages.some((m) => String(m.text || '').toLowerCase().includes(q)),
    )
  }, [threads, threadSearch])

  const displayedThreads = showAllThreads ? visibleThreads : visibleThreads.slice(0, 8)

  const totalMemoryFacts = useMemo(() => {
    const skuSet = new Set()
    threads.forEach((th) => {
      ;(th.memory?.checked_skus ?? []).forEach((s) => skuSet.add(s))
      ;(th.lastListedSkus ?? []).forEach((item) => {
        if (item?.sku_id) skuSet.add(item.sku_id)
      })
    })
    return skuSet.size + userMemories.length
  }, [threads, userMemories])

  const updateThreadById = (threadId, updater) => {
    setThreads((prev) =>
      sortThreads(
        prev.map((th) =>
          th.id === threadId
            ? { ...updater(th), updatedAt: new Date().toISOString() }
            : th,
        ),
      ),
    )
  }

  const updateActiveThread = (updater) => {
    if (!activeThread) return
    updateThreadById(activeThread.id, updater)
  }

  const refreshUserMemories = async () => {
    try {
      const memRes = await aiForecastApi.listUserMemories({ user_id: userKey, active_only: true })
      setUserMemories(Array.isArray(memRes?.memories) ? memRes.memories : [])
    } catch {
      // ignore refresh error
    }
  }

  const handleNewThread = () => {
    setPendingImages([])
    setInput('')
    setShowThreadMenu(false)
    writeSavedActiveSessionId(userKey, '')
    // Reuse existing unsent local draft if already present, else open a fresh blank draft
    const existingDraft = threads.find((th) => !th.persisted && (th.messageCount ?? 0) === 0)
    if (existingDraft) {
      setActiveId(existingDraft.id)
      return
    }
    const draft = { ...createEmptyThread(), persisted: false, messagesLoaded: true }
    setThreads((prev) => [draft, ...prev])
    setActiveId(draft.id)
  }

  const handleDeleteThread = async (threadId) => {
    const target = threads.find((t) => t.id === threadId)
    if (target?.persisted) {
      try {
        await aiForecastApi.deleteChatSession(threadId, { user_id: userKey })
      } catch {
        notify('Không thể xóa luồng trên cơ sở dữ liệu.', 'error')
        return
      }
    }

    const remaining = threads.filter((th) => th.id !== threadId)
    if (activeId === threadId) {
      writeSavedActiveSessionId(userKey, '')
      const existingDraft = remaining.find((th) => !th.persisted && (th.messageCount ?? 0) === 0)
      if (existingDraft) {
        setThreads(remaining)
        setActiveId(existingDraft.id)
      } else {
        const draft = { ...createEmptyThread(), persisted: false, messagesLoaded: true }
        setThreads([draft, ...remaining])
        setActiveId(draft.id)
      }
      return
    }
    setThreads(remaining)
  }

  const handleTogglePin = async (threadId) => {
    const target = threads.find((th) => th.id === threadId)
    if (!target) return
    const nextPinned = !target.pinned
    setThreads((prev) =>
      sortThreads(prev.map((th) => (th.id === threadId ? { ...th, pinned: nextPinned } : th))),
    )
    if (target.persisted) {
      try {
        await aiForecastApi.updateChatSession(threadId, {
          user_id: userKey,
          pinned: nextPinned,
        })
      } catch {
        // revert silently if network fails
      }
    }
  }

  const handleCommitRename = async (threadId) => {
    const next = editingTitle.trim()
    setEditingThreadId(null)
    setEditingTitle('')
    if (!next) return
    const target = threads.find((th) => th.id === threadId)
    setThreads((prev) =>
      prev.map((th) => (th.id === threadId ? { ...th, title: next } : th)),
    )
    if (target?.persisted) {
      try {
        await aiForecastApi.updateChatSession(threadId, {
          user_id: userKey,
          title: next,
        })
      } catch {
        // ignore
      }
    }
  }

  const handleToggleMemoryEnabled = async () => {
    if (!activeThread) return
    const nextEnabled = !memoryEnabled
    updateActiveThread((th) => ({ ...th, memoryEnabled: nextEnabled }))
    if (activeThread.persisted) {
      try {
        await aiForecastApi.updateChatSession(activeThread.id, {
          user_id: userKey,
          memory_enabled: nextEnabled,
        })
      } catch {
        // ignore
      }
    }
  }

  const handleClearMemory = async () => {
    if (!activeThread) return
    if (activeThread.persisted) {
      try {
        await aiForecastApi.updateChatSession(activeThread.id, {
          user_id: userKey,
          clear_memory: true,
        })
      } catch {
        notify('Không thể xóa bộ nhớ luồng trên máy chủ.', 'error')
        return
      }
    }
    updateActiveThread((th) => ({
      ...th,
      lastListedSkus: [],
      listedItems: [],
      memory: {
        last_sku: null,
        last_warehouse: null,
        last_horizon_days: horizonDays,
        last_intent: null,
        last_alert_branch: null,
        checked_skus: [],
        turn_count: 0,
        last_listed_items: [],
      },
    }))
    notify('Đã xóa bộ nhớ ngữ cảnh của luồng hiện tại.')
  }

  const handleSaveUserMemory = async (e) => {
    e.preventDefault()
    const k = newMemoryKey.trim()
    const v = newMemoryValue.trim()
    if (!k || !v) return
    try {
      await aiForecastApi.upsertUserMemory({
        user_id: userKey,
        memory_key: k,
        memory_value: v,
        source_session_id: activeThread?.persisted ? activeThread.id : null,
        is_active: true,
      })
      setNewMemoryKey('')
      setNewMemoryValue('')
      await refreshUserMemories()
      notify('Đã lưu ghi nhớ cá nhân vào PostgreSQL.')
    } catch {
      notify('Không thể lưu ghi nhớ mới.', 'error')
    }
  }

  const handleDeleteUserMemory = async (memoryId) => {
    try {
      await aiForecastApi.deleteUserMemory(memoryId, { user_id: userKey })
      setUserMemories((prev) => prev.filter((m) => m.id !== memoryId))
    } catch {
      notify('Không thể xóa bản ghi bộ nhớ.', 'error')
    }
  }

  const attachFiles = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/'))
    if (files.length === 0) return
    const slotsLeft = Math.max(0, 4 - pendingImages.length)
    const selected = files.slice(0, slotsLeft)
    if (selected.length === 0) {
      notify('Tối đa 4 ảnh cho mỗi lượt gửi.', 'error')
      return
    }
    try {
      const processed = await Promise.all(selected.map(processImageAttachment))
      setPendingImages((prev) => [
        ...prev,
        ...processed.map((img) => ({ ...img, mode: 'receipt' })),
      ])
      notify(`Đã đính kèm ${processed.length} ảnh — bấm Gửi (↑) để AI đọc biên lai & đối chiếu kho.`)
    } catch {
      notify('Không thể xử lý ảnh đính kèm.', 'error')
    }
  }

  const handleToggleMic = async () => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) {
      notify(
        'Trình duyệt hiện tại chưa hỗ trợ Web Speech API. Hãy mở trên Google Chrome / Microsoft Edge hoặc nhấn Windows + H để nhập giọng nói.',
        'error',
      )
      return
    }

    if (listening) {
      try {
        recognitionRef.current?.stop()
      } catch {
        // ignore
      }
      setListening(false)
      return
    }

    // Request microphone permission upfront when MediaDevices is available so error cause is clear
    if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true })
        stream.getTracks().forEach((track) => track.stop())
      } catch (err) {
        const name = err?.name || ''
        if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          notify('Không tìm thấy thiết bị Micro trên máy tính. Vui lòng kiểm tra Micro trong Windows.', 'error')
        } else {
          notify(
            'Chưa cấp quyền Micro cho trình duyệt. Hãy bấm biểu tượng quyền trên thanh địa chỉ để cho phép Micro hoặc mở trên Chrome / Edge.',
            'error',
          )
        }
        return
      }
    }

    const recognition = new Ctor()
    recognition.lang = 'vi-VN'
    recognition.interimResults = true
    recognition.continuous = false
    recognitionRef.current = recognition

    const baseText = input.trim()
    let finalChunk = ''

    const composeInput = (interimText = '') =>
      [baseText, finalChunk.trim(), interimText.trim()].filter(Boolean).join(' ')

    recognition.onstart = () => setListening(true)
    recognition.onerror = (event) => {
      setListening(false)
      const code = event?.error || ''
      if (code === 'aborted') return
      if (code === 'no-speech') {
        notify('Không nghe thấy giọng nói. Bạn hãy bấm lại nút Mic và nói gần micro hơn.', 'error')
      } else if (code === 'audio-capture') {
        notify('Không thu được âm thanh từ Micro. Vui lòng kiểm tra thiết bị Micro trong Windows.', 'error')
      } else if (code === 'network') {
        notify(
          'Trình duyệt tích hợp không kết nối được dịch vụ Web Speech (lỗi network). Hãy mở http://localhost:5173 bằng Chrome hoặc Edge để dùng Mic (hoặc nhấn phím Windows + H).',
          'error',
        )
      } else if (code === 'not-allowed' || code === 'service-not-allowed') {
        notify(
          'Trình duyệt đang chặn quyền Micro hoặc dịch vụ nhận diện giọng nói. Hãy mở trên Chrome / Edge và cho phép quyền Micro.',
          'error',
        )
      } else {
        notify(`Không thể nhận diện giọng nói (${code || 'lỗi không xác định'}). Hãy thử lại trên Chrome / Edge.`, 'error')
      }
    }
    recognition.onend = () => {
      setListening(false)
      if (finalChunk.trim()) {
        setInput(composeInput(''))
      }
    }
    recognition.onresult = (event) => {
      let interim = ''
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const transcript = event.results[i][0]?.transcript || ''
        if (event.results[i].isFinal) {
          finalChunk += `${transcript} `
        } else {
          interim += transcript
        }
      }
      setInput(composeInput(interim))
    }

    try {
      recognition.start()
    } catch {
      setListening(false)
      notify('Không thể khởi động Micro. Hãy thử bấm lại.', 'error')
    }
  }

  const handleSend = async (overrideText, options = {}) => {
    if (!activeThread || sending) return
    const scannedCode = options.scannedCode ? String(options.scannedCode).trim() : null
    const text = String(overrideText ?? input).trim()
    const imgsToSend = overrideText != null || scannedCode ? [] : pendingImages
    if (!text && imgsToSend.length === 0 && !scannedCode) return

    let targetThreadId = activeThread.id
    let isPersisted = Boolean(activeThread.persisted)

    if (!isPersisted) {
      try {
        const created = await aiForecastApi.createChatSession({
          user_id: userKey,
          title: activeThread.title || 'Cuộc trò chuyện mới',
        })
        const oldId = activeThread.id
        targetThreadId = String(created.session_id)
        isPersisted = true
        setThreads((prev) =>
          prev.map((th) =>
            th.id === oldId ? { ...th, id: targetThreadId, persisted: true } : th,
          ),
        )
        setActiveId(targetThreadId)
        writeSavedActiveSessionId(userKey, targetThreadId)
      } catch {
        // Proceed in local mode if session creation fails
      }
    }

    const userMsg = {
      id: `u-${Date.now()}`,
      role: 'user',
      text: text || (scannedCode ? `Quét sản phẩm: ${scannedCode}` : ''),
      images: imgsToSend,
      scannedCode,
      createdAt: new Date().toISOString(),
    }

    const isFirstUserTurn = !activeThread.messages.some((m) => m.role === 'user')
    const nextTitle =
      isFirstUserTurn && activeThread.title === 'Cuộc trò chuyện mới'
        ? scannedCode
          ? `Quét mã: ${scannedCode}`
          : autoTitleFromMessage(text, imgsToSend)
        : activeThread.title

    const recentHistory = memoryEnabled
      ? activeThread.messages
          .filter((m) => m.id !== 'welcome')
          .slice(-12)
          .map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 500), intent: m.intent ?? null }))
      : []

    updateThreadById(targetThreadId, (th) => ({
      ...th,
      title: nextTitle,
      messages: [...th.messages, userMsg],
      messageCount: (th.messageCount ?? 0) + 1,
    }))
    setInput('')
    setPendingImages([])
    setComposerFocused(false)
    setSending(true)

    try {
      const response = await aiForecastApi.chat({
        session_id: targetThreadId,
        user_id: userKey,
        message: text,
        default_horizon_days: horizonDays,
        context_skus: memoryEnabled ? activeThread.lastListedSkus ?? [] : [],
        history: recentHistory,
        memory: memoryEnabled ? activeThread.memory ?? undefined : undefined,
        scanned_code: scannedCode,
        images: imgsToSend.map((img) => ({
          name: img.name,
          mime_type: img.mime_type,
          size_bytes: img.size_bytes,
          detected_code: img.detected_code,
          mode: img.mode || 'receipt',
          data_url: img.data_url,
        })),
      })

      const assistantMsg = {
        id: `a-${response.assistant_sequence_no ?? Date.now()}-${Date.now()}`,
        sequenceNo: response.assistant_sequence_no ?? null,
        role: 'assistant',
        text: response.reply,
        inScope: response.in_scope,
        intent: response.intent,
        sources: response.data_sources ?? [],
        suggestions: response.suggested_questions ?? [],
        listedItems: Array.isArray(response.listed_items) ? response.listed_items : [],
        reportLink:
          response.structured_data?.report_link ||
          (response.intent === 'AUTO_REPORT' ? '/reports' : null),
        reportHorizonDays: response.structured_data?.horizon_days ?? null,
        createdAt: new Date().toISOString(),
      }

      const returnedListed = Array.isArray(response.listed_items) ? response.listed_items : []
      const returnedSkus =
        Array.isArray(response.last_listed_skus) && response.last_listed_skus.length > 0
          ? response.last_listed_skus
          : extractSkusFromListedItems(returnedListed)

      const returnedSessionId = response.session_id ? String(response.session_id) : targetThreadId
      updateThreadById(targetThreadId, (th) => ({
        ...th,
        id: returnedSessionId,
        persisted: Boolean(response.session_id) || th.persisted,
        messagesLoaded: true,
        title: response.session_title || th.title,
        messages: [...th.messages, assistantMsg],
        messageCount: (th.messageCount ?? 0) + 1,
        listedItems:
          memoryEnabled && returnedListed.length > 0 ? returnedListed : th.listedItems,
        lastListedSkus:
          memoryEnabled && returnedSkus.length > 0 ? returnedSkus : th.lastListedSkus,
        memory:
          memoryEnabled && response.memory && Object.keys(response.memory).length > 0
            ? response.memory
            : th.memory,
      }))
      if (response.session_id) {
        writeSavedActiveSessionId(userKey, returnedSessionId)
      }

      if (isPersisted) {
        refreshUserMemories()
      }
    } catch (err) {
      updateThreadById(targetThreadId, (th) => ({
        ...th,
        messages: [
          ...th.messages,
          {
            id: `e-${Date.now()}`,
            role: 'assistant',
            isError: true,
            text: err?.message ?? 'Không thể kết nối tới Trợ lý AI Smart WH.',
            sources: [],
            suggestions: [],
          },
        ],
      }))
    } finally {
      setSending(false)
    }
  }

  const handleCopyText = async (text) => {
    try {
      await navigator.clipboard.writeText(String(text || ''))
      notify('Đã sao chép nội dung trả lời.')
    } catch {
      notify('Không thể sao chép tự động.', 'error')
    }
  }

  const memory = activeThread?.memory ?? {}
  const contextCount = activeThread?.lastListedSkus?.length ?? 0
  const hasUserMessages = (activeThread?.messages ?? []).some((m) => m.role === 'user')
  const visibleMessages = (activeThread?.messages ?? []).filter((m) => m.id !== 'welcome')
  const shortName = getShortDisplayName(user)

  return (
    <div className={`swh-ai-shell card${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
      {/* Left Clean Light Sidebar (branded SMARTWH AI) */}
      {sidebarOpen && (
        <aside className="swh-ai-sidebar" aria-label="Quản lý luồng trò chuyện SMARTWH AI">
          <div className="swh-ai-brand-row">
            <strong>SMARTWH AI</strong>
            <div className="swh-ai-brand-icons">
              <button
                type="button"
                title="Tìm luồng trò chuyện"
                aria-label="Tìm luồng trò chuyện"
                onClick={() => setShowSearch((v) => !v)}
              >
                🔍
              </button>
              <button
                type="button"
                title="Thu gọn thanh luồng"
                aria-label="Thu gọn thanh luồng"
                onClick={() => setSidebarOpen(false)}
              >
                ◫
              </button>
            </div>
          </div>

          <button type="button" className="swh-ai-new-btn" onClick={handleNewThread}>
            <span>+ Trò chuyện mới</span>
            <span className="swh-ai-new-ico" aria-hidden="true">✎</span>
          </button>

          {showSearch && (
            <input
              type="search"
              className="input swh-ai-search-input"
              value={threadSearch}
              onChange={(e) => setThreadSearch(e.target.value)}
              placeholder="Tìm cuộc trò chuyện…"
              aria-label="Tìm cuộc trò chuyện"
            />
          )}

          {/* Memory Summary Card */}
          <div className="swh-ai-section-block">
            <span className="swh-ai-section-label">Bộ nhớ AI (Memory)</span>
            <div className="swh-ai-memory-mini">
              <span className="swh-ai-mem-dot" aria-hidden="true">◉</span>
              <span>
                Đã ghi nhớ <b>{totalMemoryFacts || contextCount}</b> mã kho ·{' '}
                <button
                  type="button"
                  className="swh-ai-link-btn"
                  onClick={() => setShowMemoryPanel((v) => !v)}
                >
                  Quản lý
                </button>
              </span>
            </div>
          </div>

          {/* Tools & Library */}
          <div className="swh-ai-section-block">
            <span className="swh-ai-section-label">Thư viện &amp; Công cụ</span>
            <nav className="swh-ai-tools-nav">
              <button type="button" onClick={() => setScannerOpen(true)}>
                <span>⊞</span>
                <span>Quét sản phẩm (Camera)</span>
              </button>
              <button type="button" onClick={() => fileInputRef.current?.click()}>
                <span>🧾</span>
                <span>Gửi ảnh hóa đơn / biên lai</span>
              </button>
              <button
                type="button"
                disabled={sending}
                onClick={() => handleSend(`Lập báo cáo vận hành kho tự động kỳ ${horizonDays} ngày tới`)}
              >
                <span>▤</span>
                <span>Lập báo cáo tự động</span>
              </button>
              <button type="button" onClick={() => onOpenForecastTab?.()}>
                <span>◈</span>
                <span>Dự báo nhu cầu AI</span>
              </button>
            </nav>
          </div>

          {/* Recent Threads */}
          <div className="swh-ai-recent-wrap">
            <span className="swh-ai-section-label">Gần đây</span>
            <div className="swh-ai-thread-list">
              {!loadingSessions && displayedThreads.length === 0 && (
                <p style={{ margin: '6px 8px', fontSize: 12, color: '#94a3b8' }}>
                  Chưa có lịch sử trò chuyện đã lưu.
                </p>
              )}
              {displayedThreads.map((th) => {
                const isActive = th.id === activeThread?.id
                return (
                  <div
                    key={th.id}
                    className={`swh-ai-thread-item${isActive ? ' active' : ''}`}
                  >
                    {editingThreadId === th.id ? (
                      <form
                        className="ai-gpt-rename-form"
                        onSubmit={(e) => {
                          e.preventDefault()
                          handleCommitRename(th.id)
                        }}
                      >
                        <input
                          className="input"
                          value={editingTitle}
                          autoFocus
                          onChange={(e) => setEditingTitle(e.target.value)}
                          onBlur={() => handleCommitRename(th.id)}
                        />
                      </form>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="swh-ai-thread-btn"
                          onClick={() => handleSelectThread(th.id)}
                        >
                          <strong>
                            {th.pinned ? '★ ' : ''}
                            {th.title}
                          </strong>
                          <small>
                            {formatRelativeTimeVi(th.updatedAt)}
                            {(th.messageCount ?? 0) > 0 ? ` · ${th.messageCount} tin nhắn` : ''}
                          </small>
                        </button>
                        <div className="swh-ai-thread-ops">
                          <button
                            type="button"
                            title={th.pinned ? 'Bỏ ghim' : 'Ghim'}
                            onClick={() => handleTogglePin(th.id)}
                          >
                            {th.pinned ? '★' : '☆'}
                          </button>
                          <button
                            type="button"
                            title="Đổi tên"
                            onClick={() => {
                              setEditingThreadId(th.id)
                              setEditingTitle(th.title)
                            }}
                          >
                            ✎
                          </button>
                          <button
                            type="button"
                            title="Xóa"
                            onClick={() => handleDeleteThread(th.id)}
                          >
                            ×
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )
              })}

              {visibleThreads.length > 8 && (
                <button
                  type="button"
                  className="swh-ai-more-btn"
                  onClick={() => setShowAllThreads((v) => !v)}
                >
                  {showAllThreads ? 'Thu gọn' : `Xem thêm (${visibleThreads.length - 8})…`}
                </button>
              )}
            </div>
          </div>

          <footer className="swh-ai-user-foot">
            <span className="swh-ai-user-avatar">{getInitials(user)}</span>
            <div>
              <strong>{user?.fullName || 'Nhân sự kho'}</strong>
              <small>Smart WH Assistant</small>
            </div>
          </footer>
        </aside>
      )}

      {/* Main Pure-White AI Stage */}
      <section
        className={`swh-ai-main${dragActive ? ' drag-over' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragActive(true)
        }}
        onDragLeave={() => setDragActive(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragActive(false)
          attachFiles(e.dataTransfer?.files)
        }}
      >
        {/* Top Mode & Controls Bar */}
        <header className="swh-ai-topbar">
          <div className="swh-ai-topbar-left">
            {!sidebarOpen && (
              <button
                type="button"
                className="swh-ai-pill-btn"
                title="Mở thanh luồng trò chuyện"
                onClick={() => setSidebarOpen(true)}
              >
                ◫
              </button>
            )}
            <span className="swh-ai-model-title">SMARTWH AI</span>
            <div className="swh-ai-horizon-inline" aria-label="Kỳ dự báo mặc định">
              {HORIZON_OPTIONS.map((days) => (
                <button
                  key={days}
                  type="button"
                  className={`swh-ai-hchip${horizonDays === days ? ' active' : ''}`}
                  onClick={() => setHorizonDays(days)}
                >
                  {days}n
                </button>
              ))}
            </div>
          </div>

          <div className="swh-ai-topbar-right">
            <button
              type="button"
              className={`swh-ai-pill-btn${memoryEnabled ? ' active-blue' : ''}`}
              onClick={handleToggleMemoryEnabled}
            >
              ◉ Bộ nhớ: {memoryEnabled ? 'Bật' : 'Tắt'}
            </button>
            <button
              type="button"
              className="swh-ai-pill-btn"
              onClick={() => onOpenForecastTab?.()}
            >
              ◈ Dự báo AI
            </button>
            <div className="swh-ai-menu-wrap">
              <button
                type="button"
                className="swh-ai-pill-btn"
                onClick={() => setShowThreadMenu((v) => !v)}
              >
                ⇄ Quản lý luồng ▾
              </button>
              {showThreadMenu && (
                <div className="swh-ai-dropdown">
                  <button type="button" onClick={handleNewThread}>
                    + Tạo luồng trò chuyện mới
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (activeThread) handleTogglePin(activeThread.id)
                      setShowThreadMenu(false)
                    }}
                  >
                    ★ {activeThread?.pinned ? 'Bỏ ghim luồng hiện tại' : 'Ghim luồng hiện tại'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowMemoryPanel(true)
                      setShowThreadMenu(false)
                    }}
                  >
                    ◉ Xem bộ nhớ ngữ cảnh ({contextCount} SKU)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleClearMemory()
                      setShowThreadMenu(false)
                    }}
                  >
                    ↻ Xóa bộ nhớ luồng này
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="swh-ai-cap-strip">
          <span>
            Lưu lịch sử DB · Quét ảnh · Ghi nhớ ({contextCount} SKU theo thứ tự) · Giọng nói
          </span>
        </div>

        {/* Inline Memory Manager Drawer when toggled */}
        {showMemoryPanel && (
          <div className="swh-ai-memory-drawer">
            <div style={{ flex: 1 }}>
              <strong>Bộ nhớ ngữ cảnh &amp; Lưu trữ PostgreSQL</strong>
              <p>
                SKU gần nhất: <b>{memory.last_sku || '—'}</b> · Kỳ dự báo:{' '}
                <b>{memory.last_horizon_days || horizonDays} ngày</b> · Danh sách đang tham chiếu:{' '}
                <b>{contextCount} mục</b> · Ghi nhớ người dùng: <b>{userMemories.length}</b>
              </p>

              {(activeThread?.listedItems ?? []).length > 0 && (
                <div className="swh-ai-mem-tags" style={{ marginBottom: 8 }}>
                  {activeThread.listedItems.slice(0, 10).map((item) => (
                    <button
                      key={`${item.position}-${item.sku_id}`}
                      type="button"
                      onClick={() => {
                        setShowMemoryPanel(false)
                        handleSend(`Sản phẩm thứ ${item.position} trên đó là sản phẩm gì?`)
                      }}
                    >
                      #{item.position} {item.sku_id}
                    </button>
                  ))}
                </div>
              )}

              {(memory.checked_skus ?? []).length > 0 && (
                <div className="swh-ai-mem-tags" style={{ marginBottom: 8 }}>
                  {memory.checked_skus.slice(0, 10).map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => {
                        setShowMemoryPanel(false)
                        handleSend(`Kiểm tra tồn kho và đề xuất xử lý cho mã ${code}`)
                      }}
                    >
                      {code}
                    </button>
                  ))}
                </div>
              )}

              {userMemories.length > 0 && (
                <div className="swh-ai-mem-tags" style={{ marginBottom: 8 }}>
                  {userMemories.map((memItem) => (
                    <span
                      key={memItem.id}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 6,
                        padding: '3px 8px',
                        borderRadius: 999,
                        border: '1px solid #cbd5e1',
                        background: '#fff',
                        fontSize: 12,
                      }}
                    >
                      <span>
                        <b>{memItem.memory_key}:</b> {memItem.memory_value}
                      </span>
                      <button
                        type="button"
                        aria-label={`Xóa ghi nhớ ${memItem.memory_key}`}
                        onClick={() => handleDeleteUserMemory(memItem.id)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0 }}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <form
                onSubmit={handleSaveUserMemory}
                style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}
              >
                <input
                  className="input"
                  style={{ maxWidth: 160, padding: '4px 8px', fontSize: 12 }}
                  value={newMemoryKey}
                  onChange={(e) => setNewMemoryKey(e.target.value)}
                  placeholder="Khóa (vd: ưu_tiên_kho)"
                />
                <input
                  className="input"
                  style={{ flex: 1, minWidth: 180, padding: '4px 8px', fontSize: 12 }}
                  value={newMemoryValue}
                  onChange={(e) => setNewMemoryValue(e.target.value)}
                  placeholder="Nội dung ghi nhớ cho các phiên sau…"
                />
                <button type="submit" className="swh-ai-pill-btn">
                  + Lưu nhớ
                </button>
              </form>
            </div>
            <div className="swh-ai-mem-actions">
              <button type="button" className="swh-ai-pill-btn" onClick={handleClearMemory}>
                Xóa bộ nhớ
              </button>
              <button
                type="button"
                className="swh-ai-pill-btn"
                onClick={() => setShowMemoryPanel(false)}
              >
                Đóng
              </button>
            </div>
          </div>
        )}

        {/* Main Scrollable Stage: Centered Hero OR Conversation Feed */}
        <div
          className="swh-ai-stage"
          onScroll={() => {
            if (composerFocused && !input.trim() && pendingImages.length === 0 && !listening) {
              textareaRef.current?.blur()
              setComposerFocused(false)
            }
          }}
        >
          {loadingSessions || loadingMessages ? (
            <div className="swh-ai-hero">
              <div className="swh-ai-hero-icon" aria-hidden="true">✦</div>
              <p className="muted">Đang khôi phục lịch sử trò chuyện từ cơ sở dữ liệu…</p>
            </div>
          ) : !hasUserMessages ? (
            <div className="swh-ai-hero">
              <div className="swh-ai-hero-icon" aria-hidden="true">✦</div>
              <h1>Hôm nay bạn cần trợ giúp gì về kho hàng, {shortName}?</h1>

              <div className="swh-ai-hero-grid">
                <button
                  type="button"
                  className="swh-ai-hero-card"
                  onClick={() => setScannerOpen(true)}
                >
                  <strong>⊞ Quét sản phẩm (Camera)</strong>
                  <span>Quét QR / Barcode trực tiếp hoặc nhập mã SKU tra tồn kho &amp; ngày nhập</span>
                </button>

                <button
                  type="button"
                  className="swh-ai-hero-card"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <strong>🧾 Gửi ảnh hóa đơn / biên lai</strong>
                  <span>Đọc ảnh đơn hàng, trích xuất sản phẩm &amp; đối chiếu tồn kho, giờ in</span>
                </button>

                <button
                  type="button"
                  className="swh-ai-hero-card"
                  onClick={handleToggleMic}
                >
                  <strong>🎤 Nói chuyện qua Mic</strong>
                  <span>Đặt câu hỏi tồn kho và dự báo trực tiếp bằng giọng nói tiếng Việt</span>
                </button>

                <button
                  type="button"
                  className="swh-ai-hero-card"
                  onClick={() => handleSend('Tổng quan tồn kho và cảnh báo rủi ro hiện tại?')}
                >
                  <strong>📊 Phân tích tồn kho &amp; Rủi ro</strong>
                  <span>Thống kê số lượng tồn, thiếu hàng, thừa tồn &amp; gợi ý nhập bổ sung</span>
                </button>
              </div>
            </div>
          ) : (
            <div className="swh-ai-feed">
              {visibleMessages.map((msg) => (
                <article
                  key={msg.id}
                  className={`ai-gpt-msg ${msg.role}${msg.isError ? ' error' : ''}${msg.inScope === false ? ' out-of-scope' : ''}`}
                >
                  <div className="ai-gpt-avatar" aria-hidden="true">
                    {msg.role === 'assistant' ? '✦' : getInitials(user)}
                  </div>
                  <div className="ai-gpt-body">
                    {msg.images?.length > 0 && (
                      <div className="ai-gpt-msg-images">
                        {msg.images.map((img, i) => (
                          <figure key={img.id || i} className="ai-gpt-img-card">
                            {img.data_url && (
                              <img src={img.data_url} alt={img.name || 'Ảnh đính kèm'} />
                            )}
                            <figcaption>
                              {img.name}
                              {img.detected_code ? ` · Mã: ${img.detected_code}` : ''}
                            </figcaption>
                          </figure>
                        ))}
                      </div>
                    )}

                    {msg.text && (
                      <div className="ai-gpt-text">
                        {msg.role === 'assistant' ? (
                          <FormattedChatMessage text={msg.text} />
                        ) : (
                          <p className="ai-gpt-user-text">{msg.text}</p>
                        )}
                      </div>
                    )}

                    {msg.inScope === false && (
                      <span className="wms-chat-badge warning">Ngoài phạm vi kho Smart WH</span>
                    )}

                    {msg.role === 'assistant' && (msg.intent === 'AUTO_REPORT' || msg.reportLink) && (
                      <div className="ai-gpt-report-cta">
                        <button
                          type="button"
                          className="ai-gpt-report-link-btn"
                          onClick={() =>
                            navigate(msg.reportLink || '/reports', {
                              state: msg.reportHorizonDays
                                ? { horizonDays: msg.reportHorizonDays }
                                : undefined,
                            })
                          }
                        >
                          ▤ Mở trang Báo cáo chi tiết &amp; Xuất CSV/Excel/PDF →
                        </button>
                      </div>
                    )}

                    {msg.role === 'assistant' && (
                      <div className="ai-gpt-msg-footer">
                        {msg.sources?.length > 0 && (
                          <span className="wms-chat-sources">
                            Nguồn: {msg.sources.join(' · ')}
                          </span>
                        )}
                        <button
                          type="button"
                          className="ai-gpt-copy-btn"
                          onClick={() => handleCopyText(msg.text)}
                        >
                          Sao chép
                        </button>
                      </div>
                    )}

                    {msg.role === 'assistant' && msg.suggestions?.length > 0 && (
                      <div className="ai-gpt-followups">
                        {msg.suggestions.map((sq) => (
                          <button
                            key={sq}
                            type="button"
                            className="wms-chat-chip"
                            disabled={sending}
                            onClick={() => handleSend(sq)}
                          >
                            {sq}
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </article>
              ))}

              {sending && (
                <div className="ai-gpt-msg assistant">
                  <div className="ai-gpt-avatar">✦</div>
                  <div className="ai-gpt-body">Đang phân tích dữ liệu kho Smart WH…</div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* Collapsible Rounded Bottom Composer Card (compact bar when idle/scrolling, expands on click/focus) */}
        <footer className={`swh-ai-composer-area${isComposerExpanded ? '' : ' is-compact'}`}>
          {pendingImages.length > 0 && (
            <div className="ai-gpt-pending-images swh-ai-composer-inner">
              {pendingImages.map((img) => (
                <div key={img.id} className="ai-gpt-thumb">
                  <img src={img.data_url} alt={img.name} />
                  <div>
                    <span>{img.name}</span>
                    {img.detected_code && <small>Mã: {img.detected_code}</small>}
                  </div>
                  <button
                    type="button"
                    aria-label="Xóa ảnh"
                    onClick={() =>
                      setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                    }
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            ref={composerRef}
            className={`swh-ai-composer-card swh-ai-composer-inner${isComposerExpanded ? ' expanded' : ' compact'}`}
            onBlur={(e) => {
              if (
                !composerRef.current?.contains(e.relatedTarget) &&
                !input.trim() &&
                pendingImages.length === 0 &&
                !listening
              ) {
                setComposerFocused(false)
              }
            }}
            onSubmit={(e) => {
              e.preventDefault()
              handleSend()
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                attachFiles(e.target.files)
                e.target.value = ''
              }}
            />

            {isComposerExpanded && (
              <textarea
                ref={textareaRef}
                className="swh-ai-textarea"
                rows={2}
                value={input}
                placeholder={
                  listening
                    ? 'Đang nghe giọng nói tiếng Việt…'
                    : 'Hỏi Trợ lý AI Smart WH... (Gửi ảnh sản phẩm, kiểm kê, báo cáo, nói qua mic hoặc nhập câu hỏi)'
                }
                disabled={sending}
                onFocus={() => setComposerFocused(true)}
                onChange={(e) => setInput(e.target.value)}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items || [])
                  const imgFiles = items
                    .filter((it) => it.type.startsWith('image/'))
                    .map((it) => it.getAsFile())
                    .filter(Boolean)
                  if (imgFiles.length > 0) attachFiles(imgFiles)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleSend()
                  } else if (e.key === 'Escape' && !input.trim() && pendingImages.length === 0) {
                    textareaRef.current?.blur()
                    setComposerFocused(false)
                  }
                }}
              />
            )}

            <div className="swh-ai-composer-bar">
              <div className="swh-ai-composer-left">
                <button
                  type="button"
                  className="swh-ai-icon-btn"
                  title="Cuộc trò chuyện mới"
                  aria-label="Cuộc trò chuyện mới"
                  onClick={handleNewThread}
                >
                  +
                </button>
                <button
                  type="button"
                  className="swh-ai-icon-btn"
                  title="Quét sản phẩm bằng Camera QR / Barcode"
                  aria-label="Quét sản phẩm bằng Camera"
                  disabled={sending}
                  onClick={() => setScannerOpen(true)}
                >
                  ⊞
                </button>
                <button
                  type="button"
                  className="swh-ai-icon-btn"
                  title="Gửi ảnh đơn hàng / hóa đơn / biên lai để AI đối chiếu kho"
                  aria-label="Gửi ảnh hóa đơn biên lai"
                  disabled={sending}
                  onClick={() => fileInputRef.current?.click()}
                >
                  🖼
                </button>
                <button
                  type="button"
                  className={`swh-ai-icon-btn${listening ? ' mic-active' : ''}`}
                  title={listening ? 'Dừng thu âm' : 'Hỏi bằng giọng nói (Tiếng Việt)'}
                  aria-label={listening ? 'Dừng thu âm' : 'Hỏi bằng giọng nói'}
                  disabled={sending}
                  onClick={() => {
                    setComposerFocused(true)
                    handleToggleMic()
                  }}
                >
                  🎤
                </button>
              </div>

              {!isComposerExpanded && (
                <button
                  type="button"
                  className="swh-ai-compact-trigger"
                  onClick={expandComposerAndFocus}
                >
                  Hỏi Trợ lý AI Smart WH…
                </button>
              )}

              <div className="swh-ai-composer-right">
                <button
                  type="button"
                  className="swh-ai-mode-chip"
                  onClick={() => {
                    const idx = HORIZON_OPTIONS.indexOf(horizonDays)
                    setHorizonDays(HORIZON_OPTIONS[(idx + 1) % HORIZON_OPTIONS.length])
                  }}
                  title="Chuyển nhanh kỳ dự báo (7 / 14 / 21 / 30 ngày)"
                >
                  ◉ Kỳ {horizonDays}n
                </button>
                <button
                  type="submit"
                  className="swh-ai-send-circle"
                  aria-label="Gửi câu hỏi"
                  disabled={sending || (!input.trim() && pendingImages.length === 0)}
                >
                  ↑
                </button>
              </div>
            </div>
          </form>

          {isComposerExpanded && (
            <p className="swh-ai-disclaimer">
              Trợ lý AI Smart WH hỗ trợ quét QR/Barcode bằng camera, đọc ảnh biên lai/đơn hàng, giọng nói và ghi nhớ hội thoại.
            </p>
          )}
        </footer>
      </section>

      <AiCameraScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onCodeScanned={(code) => {
          setScannerOpen(false)
          handleSend(`Quét mã sản phẩm: ${code}`, { scannedCode: code })
        }}
      />
    </div>
  )
}
