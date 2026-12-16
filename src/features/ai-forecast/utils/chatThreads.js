import jsQR from 'jsqr'

const STORAGE_PREFIX = 'smartwh_ai_threads_v1'
const MAX_THREADS = 40
const MAX_IMAGE_DIM = 1600

export const INITIAL_WELCOME_MESSAGE = Object.freeze({
  id: 'welcome',
  role: 'assistant',
  inScope: true,
  text: 'Xin chào! Tôi là Trợ lý AI Kho (Smart WH). Bạn có thể hỏi bằng văn bản, giọng nói (Mic) hoặc gửi ảnh mã QR/Barcode sản phẩm — tôi sẽ ghi nhớ ngữ cảnh xuyên suốt luồng trò chuyện này.',
  sources: [],
  suggestions: [],
  images: [],
})

export function createEmptyThread(title = 'Cuộc trò chuyện mới') {
  const now = new Date().toISOString()
  return {
    id: `th-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    title,
    pinned: false,
    createdAt: now,
    updatedAt: now,
    messages: [{ ...INITIAL_WELCOME_MESSAGE }],
    lastListedSkus: [],
    memory: {
      last_sku: null,
      last_warehouse: null,
      last_horizon_days: 14,
      last_intent: null,
      last_alert_branch: null,
      checked_skus: [],
      turn_count: 0,
    },
  }
}

export function storageKeyForUser(user) {
  const uid = user?.userId || user?.email || 'default'
  return `${STORAGE_PREFIX}:${uid}`
}

export function loadThreads(user) {
  if (typeof window === 'undefined' || !window.localStorage) {
    return [createEmptyThread()]
  }
  try {
    const raw = window.localStorage.getItem(storageKeyForUser(user))
    if (!raw) return [createEmptyThread()]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed) || parsed.length === 0) return [createEmptyThread()]
    return parsed.slice(0, MAX_THREADS)
  } catch {
    return [createEmptyThread()]
  }
}

export function saveThreads(user, threads) {
  if (typeof window === 'undefined' || !window.localStorage) return
  try {
    // Strip heavy base64 data URLs beyond recent thumbnails if storage quota is tight
    const trimmed = threads.slice(0, MAX_THREADS)
    window.localStorage.setItem(storageKeyForUser(user), JSON.stringify(trimmed))
  } catch {
    try {
      const compact = threads.slice(0, 15).map((th) => ({
        ...th,
        messages: th.messages.map((m) => ({
          ...m,
          images: (m.images ?? []).map((img) => ({
            id: img.id,
            name: img.name,
            mime_type: img.mime_type,
            size_bytes: img.size_bytes,
            detected_code: img.detected_code,
          })),
        })),
      }))
      window.localStorage.setItem(storageKeyForUser(user), JSON.stringify(compact))
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
}

export function autoTitleFromMessage(text, images = []) {
  const cleaned = String(text ?? '').trim().replace(/\s+/g, ' ')
  if (cleaned) {
    return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned
  }
  if (images.length > 0) {
    const code = images.find((img) => img.detected_code)?.detected_code
    return code ? `Tra cứu ảnh: ${code}` : `Phân tích ảnh (${images[0].name || 'tem kho'})`
  }
  return 'Cuộc trò chuyện mới'
}

export function sortThreads(threads = []) {
  return [...threads].sort((a, b) => {
    if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1
    return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''))
  })
}

export function extractSkuFromFilename(filename = '') {
  const match = String(filename).match(
    /(SW-[A-Z0-9]+-\d{2,5}|P\d{4}|SKU[-_][A-Z0-9]+|FOODS_\d_\d{3}|FAV_\d{4,7}|WW\d{3,6})/i,
  )
  return match ? match[1].toUpperCase() : null
}

function loadImageElement(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = (err) => reject(err)
    img.src = dataUrl
  })
}

export async function processImageAttachment(file) {
  const rawDataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(new Error('Không đọc được tệp ảnh.'))
    reader.readAsDataURL(file)
  })

  let resizedDataUrl = rawDataUrl
  let detectedCode = null

  if (typeof document !== 'undefined') {
    try {
      const img = await loadImageElement(rawDataUrl)
      const scale = Math.min(1, MAX_IMAGE_DIM / Math.max(img.width || 1, img.height || 1))
      const width = Math.max(1, Math.round((img.width || 1) * scale))
      const height = Math.max(1, Math.round((img.height || 1) * scale))
      const canvas = document.createElement('canvas')
      canvas.width = width
      canvas.height = height
      const ctx = canvas.getContext('2d')
      if (ctx) {
        ctx.drawImage(img, 0, 0, width, height)
        resizedDataUrl = canvas.toDataURL('image/jpeg', 0.92)

        // 1. Try native BarcodeDetector if available
        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          try {
            const detector = new window.BarcodeDetector()
            const codes = await detector.detect(canvas)
            if (codes?.[0]?.rawValue) {
              detectedCode = String(codes[0].rawValue).trim()
            }
          } catch {
            // Fallback to jsQR
          }
        }

        // 2. Fallback to jsQR for QR codes
        if (!detectedCode) {
          try {
            const imgData = ctx.getImageData(0, 0, width, height)
            const qr = jsQR(imgData.data, width, height)
            if (qr?.data) {
              detectedCode = String(qr.data).trim()
            }
          } catch {
            // Ignore decode errors
          }
        }
      }
    } catch {
      // Keep original data URL
    }
  }

  if (!detectedCode) {
    detectedCode = extractSkuFromFilename(file.name)
  }

  return {
    id: `img-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: file.name || 'anh-kho.jpg',
    mime_type: file.type || 'image/jpeg',
    size_bytes: Number(file.size || 0),
    detected_code: detectedCode,
    data_url: resizedDataUrl,
  }
}

export function getSpeechRecognitionCtor() {
  if (typeof window === 'undefined') return null
  return window.SpeechRecognition || window.webkitSpeechRecognition || null
}
