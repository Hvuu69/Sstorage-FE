import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { aiForecastApi } from '../api/aiForecastApi.js'
import { ROLES } from '../../../app/routeConfig.js'
import { parseChatBlocks, pickQuickPrompts, QUICK_PROMPTS } from './chatFormat.js'
import { getSpeechRecognitionCtor, processImageAttachment } from '../utils/chatThreads.js'

const INTERNAL_ROLES = new Set([
  ROLES.ADMIN,
  ROLES.WAREHOUSE_MANAGER,
  ROLES.WAREHOUSE_STAFF,
])

const WELCOME_MESSAGE = {
  id: 'welcome',
  role: 'assistant',
  inScope: true,
  text: 'Xin chào! Tôi là Trợ lý AI Kho của hệ thống Smart WH. Tôi hỗ trợ tra cứu tồn kho, nhập/xuất, dự báo nhu cầu và cảnh báo rủi ro từ dữ liệu thực tế của kho.',
  sources: [],
}

function renderInlineSegments(rawLine, keyPrefix) {
  const cleaned = String(rawLine ?? '').replace(/`/g, '')
  const segments = []
  const boldRegex = /\*\*([^*]+)\*\*/g
  let lastIndex = 0
  let match = boldRegex.exec(cleaned)

  while (match !== null) {
    if (match.index > lastIndex) {
      const plain = cleaned.slice(lastIndex, match.index).replace(/\*\*/g, '')
      if (plain) segments.push(plain)
    }
    segments.push(
      <strong key={`${keyPrefix}-b-${match.index}`}>{match[1]}</strong>,
    )
    lastIndex = match.index + match[0].length
    match = boldRegex.exec(cleaned)
  }

  if (lastIndex < cleaned.length) {
    const tail = cleaned.slice(lastIndex).replace(/\*\*/g, '')
    if (tail) segments.push(tail)
  }

  return segments.length > 0 ? segments : cleaned.replace(/\*\*/g, '')
}

export function FormattedChatMessage({ text }) {
  const blocks = parseChatBlocks(text)

  return (
    <div className="wh-chat-formatted">
      {blocks.map((block, idx) => {
        if (block.type === 'table') {
          return (
            <div className="wh-chat-table-wrap" key={`tbl-${idx}`}>
              <table className="wh-chat-table">
                <thead>
                  <tr>
                    {block.headers.map((head, hIdx) => (
                      <th key={`h-${hIdx}`}>{renderInlineSegments(head, `h-${idx}-${hIdx}`)}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {block.rows.map((row, rIdx) => (
                    <tr key={`r-${rIdx}`}>
                      {row.map((cell, cIdx) => (
                        <td key={`c-${cIdx}`}>
                          {renderInlineSegments(cell, `c-${idx}-${rIdx}-${cIdx}`)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }

        if (block.type === 'list') {
          return (
            <ul className="wh-chat-list" key={`ul-${idx}`}>
              {block.items.map((item, liIdx) => (
                <li key={`li-${liIdx}`}>
                  {renderInlineSegments(item, `li-${idx}-${liIdx}`)}
                </li>
              ))}
            </ul>
          )
        }

        const isNote = block.text.startsWith('Đối chiếu')
        return (
          <p className={isNote ? 'wh-chat-note' : 'wh-chat-p'} key={`p-${idx}`}>
            {renderInlineSegments(block.text, `p-${idx}`)}
          </p>
        )
      })}
    </div>
  )
}

const EMPTY_MEMORY = {
  last_sku: null,
  last_warehouse: null,
  last_horizon_days: 14,
  last_intent: null,
  last_alert_branch: null,
  checked_skus: [],
  turn_count: 0,
}

export default function WmsChatWidget({ user }) {
  const navigate = useNavigate()
  const location = useLocation()
  const [open, setOpen] = useState(false)
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [listening, setListening] = useState(false)
  const [pendingImages, setPendingImages] = useState([])
  const [messages, setMessages] = useState([WELCOME_MESSAGE])
  const [lastListedSkus, setLastListedSkus] = useState([])
  const [memory, setMemory] = useState(EMPTY_MEMORY)
  const [quickPrompts, setQuickPrompts] = useState(() => pickQuickPrompts([], 4))
  const listRef = useRef(null)
  const fileRef = useRef(null)
  const recognitionRef = useRef(null)

  const handleToggleChat = () => {
    if (!open) {
      setQuickPrompts((previous) => pickQuickPrompts(previous, 4))
      setOpen(true)
    } else {
      setOpen(false)
    }
  }

  const handleCloseAndReset = () => {
    try {
      recognitionRef.current?.stop()
    } catch {
      // ignore
    }
    setListening(false)
    setOpen(false)
    setMessages([WELCOME_MESSAGE])
    setLastListedSkus([])
    setMemory(EMPTY_MEMORY)
    setPendingImages([])
    setInput('')
  }

  const handleAttachImages = async (fileList) => {
    const files = Array.from(fileList || []).filter((f) => f.type.startsWith('image/')).slice(0, 2)
    if (files.length === 0) return
    try {
      const processed = await Promise.all(files.map(processImageAttachment))
      setPendingImages((prev) => [...prev, ...processed].slice(0, 2))
    } catch {
      // ignore
    }
  }

  const handleToggleMic = () => {
    const Ctor = getSpeechRecognitionCtor()
    if (!Ctor) return
    if (listening) {
      try {
        recognitionRef.current?.stop()
      } catch {
        // ignore
      }
      setListening(false)
      return
    }
    const recognition = new Ctor()
    recognition.lang = 'vi-VN'
    recognition.interimResults = false
    recognitionRef.current = recognition
    recognition.onstart = () => setListening(true)
    recognition.onerror = () => setListening(false)
    recognition.onend = () => setListening(false)
    recognition.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript || ''
      if (spoken.trim()) {
        setInput((prev) => (prev.trim() ? `${prev.trim()} ${spoken.trim()}` : spoken.trim()))
      }
    }
    try {
      recognition.start()
    } catch {
      setListening(false)
    }
  }

  const canUseAssistant = Boolean(user?.role && INTERNAL_ROLES.has(user.role))

  useEffect(() => {
    if (!open) return
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open])

  useEffect(() => {
    if (open && listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight
    }
  }, [messages, open])

  if (!canUseAssistant || location.pathname === '/ai-forecast' || location.pathname === '/ai-assistant') {
    return null
  }

  const sendMessage = async (rawText) => {
    const text = String(rawText ?? input).trim()
    const imgsToSend = rawText != null ? [] : pendingImages
    if ((!text && imgsToSend.length === 0) || sending) return

    const userMsg = { id: `u-${Date.now()}`, role: 'user', text, images: imgsToSend }
    const recentHistory = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-10)
      .map((m) => ({ role: m.role, text: String(m.text || '').slice(0, 400), intent: m.intent ?? null }))

    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setPendingImages([])
    setSending(true)

    try {
      const response = await aiForecastApi.chat({
        message: text,
        default_horizon_days: 14,
        context_skus: lastListedSkus,
        history: recentHistory,
        memory,
        images: imgsToSend.map((img) => ({
          name: img.name,
          mime_type: img.mime_type,
          size_bytes: img.size_bytes,
          detected_code: img.detected_code,
          data_url: img.data_url,
        })),
      })
      if (Array.isArray(response.last_listed_skus) && response.last_listed_skus.length > 0) {
        setLastListedSkus(response.last_listed_skus)
      }
      if (response.memory && Object.keys(response.memory).length > 0) {
        setMemory(response.memory)
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          text: response.reply,
          inScope: response.in_scope,
          intent: response.intent,
          sources: response.data_sources ?? [],
          suggestions: response.suggested_questions ?? [],
        },
      ])
    } catch (error) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          isError: true,
          text: error?.message ?? 'Không thể kết nối tới Trợ lý AI Kho. Vui lòng kiểm tra dịch vụ AI đang chạy.',
          sources: [],
        },
      ])
    } finally {
      setSending(false)
    }
  }

  const handleSubmit = (event) => {
    event.preventDefault()
    sendMessage(input)
  }

  const activeQuickPrompts =
    Array.isArray(quickPrompts) && quickPrompts.length > 0 ? quickPrompts : QUICK_PROMPTS

  return (
    <div className="wms-chat-root">
      {open && (
        <section className="wms-chat-panel" role="dialog" aria-label="Trợ lý AI Kho Smart WH">
          <header className="wms-chat-header">
            <div>
              <strong>✦ Trợ lý AI Kho</strong>
              <small>
                Smart WH{lastListedSkus.length > 0 ? ` · Nhớ ${lastListedSkus.length} SKU` : ''}
                {memory.last_sku ? ` · ${memory.last_sku}` : ''}
              </small>
            </div>
            <div className="wms-chat-header-actions">
              <button
                type="button"
                className="wms-chat-expand"
                title="Mở trang Trợ lý AI đầy đủ"
                aria-label="Mở trang Trợ lý AI đầy đủ"
                onClick={() => {
                  setOpen(false)
                  navigate('/ai-forecast')
                }}
              >
                ↗
              </button>
              <button
                type="button"
                className="wms-chat-close"
                aria-label="Đóng khung chat Trợ lý AI Kho"
                onClick={handleCloseAndReset}
              >
                ×
              </button>
            </div>
          </header>

          <div className="wms-chat-messages" ref={listRef}>
            {messages.map((msg) => (
              <article
                key={msg.id}
                className={`wms-chat-bubble ${msg.role}${msg.isError ? ' error' : ''}${msg.inScope === false ? ' out-of-scope' : ''}`}
              >
                {msg.images?.length > 0 && (
                  <div className="wms-chat-inline-imgs">
                    {msg.images.map((img, i) => (
                      <img key={img.id || i} src={img.data_url} alt={img.name || 'Ảnh'} />
                    ))}
                  </div>
                )}
                <div className="wms-chat-text">
                  {msg.role === 'assistant' ? (
                    <FormattedChatMessage text={msg.text} />
                  ) : (
                    msg.text
                  )}
                </div>
                {msg.inScope === false && (
                  <span className="wms-chat-badge warning">Ngoài phạm vi kho Smart WH</span>
                )}
                {msg.sources?.length > 0 && (
                  <div className="wms-chat-sources">
                    Nguồn: {msg.sources.join(' · ')}
                  </div>
                )}
              </article>
            ))}
            {sending && (
              <div className="wms-chat-bubble assistant">Đang truy vấn dữ liệu kho…</div>
            )}
          </div>

          <div className="wms-chat-quick">
            {activeQuickPrompts.map((q) => (
              <button
                key={q}
                type="button"
                className="wms-chat-chip"
                disabled={sending}
                onClick={() => sendMessage(q)}
              >
                {q}
              </button>
            ))}
          </div>

          {pendingImages.length > 0 && (
            <div className="wms-chat-pending-strip">
              {pendingImages.map((img) => (
                <span key={img.id} className="wms-chat-pending-tag">
                  🖼 {img.detected_code || img.name}
                  <button
                    type="button"
                    onClick={() =>
                      setPendingImages((prev) => prev.filter((item) => item.id !== img.id))
                    }
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}

          <form className="wms-chat-form" onSubmit={handleSubmit}>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={(e) => {
                handleAttachImages(e.target.files)
                e.target.value = ''
              }}
            />
            <button
              type="button"
              className="wms-chat-icon-btn"
              title="Gửi ảnh tem QR / SKU"
              aria-label="Gửi ảnh"
              disabled={sending}
              onClick={() => fileRef.current?.click()}
            >
              🖼
            </button>
            <button
              type="button"
              className={`wms-chat-icon-btn${listening ? ' mic-active' : ''}`}
              title={listening ? 'Dừng thu âm' : 'Hỏi bằng giọng nói'}
              aria-label="Nhập giọng nói"
              disabled={sending}
              onClick={handleToggleMic}
            >
              🎤
            </button>
            <input
              className="input"
              type="text"
              value={input}
              onChange={(event) => setInput(event.target.value)}
              placeholder={listening ? 'Đang nghe…' : 'Hỏi tồn kho, SKU, dự báo…'}
              aria-label="Nhập câu hỏi cho Trợ lý AI Kho"
              disabled={sending}
            />
            <button
              type="submit"
              className="btn"
              disabled={sending || (!input.trim() && pendingImages.length === 0)}
            >
              Gửi
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        className="wms-chat-fab"
        aria-expanded={open}
        aria-label="Mở Trợ lý AI Kho"
        onClick={handleToggleChat}
      >
        <span>✦</span>
        <span>Trợ lý AI Kho</span>
      </button>
    </div>
  )
}
