export const QUICK_PROMPT_POOL = [
  // Tổng quan tồn kho & rủi ro
  'Tổng quan tồn kho và cảnh báo rủi ro hiện tại?',
  'Tình hình số dư tồn kho hiện tại trên hệ thống?',
  'Các sản phẩm nào đang hết hàng hoặc tồn thấp nhất?',
  // Top sản phẩm cạn hàng / nhập gấp / thiếu hàng
  'Top sản phẩm có nguy cơ cạn hàng cần nhập gấp?',
  'Danh sách mã hàng đang bị thiếu hàng cần bổ sung?',
  'Những SKU nào có số ngày tồn dự kiến thấp hơn lead time?',
  // Tồn dư thừa / chậm luân chuyển
  'Những mã hàng nào đang tồn dư thừa vượt mức cho phép?',
  'Top sản phẩm tồn đọng chậm luân chuyển cần xử lý?',
  // Dự báo nhu cầu theo mốc ngày linh hoạt (7 / 14 / 21 / 30 ngày)
  'Dự báo nhu cầu mã SW-BEP-001 trong 7 ngày tới?',
  'Dự báo nhu cầu mã SW-BEP-002 trong 14 ngày tới?',
  'Dự báo nhu cầu mã SW-BEP-001 trong 21 ngày tới?',
  'Dự báo nhu cầu mã SW-BEP-003 trong 30 ngày tới?',
  // Thống kê nhập / xuất kho
  'Thống kê nhập kho và xuất kho 30 ngày gần nhất?',
  'Tình hình biến động nhập xuất kho gần đây ra sao?',
  // Kiểm tra theo mã SKU / kho cụ thể
  'Kiểm tra tồn kho và gợi ý nhập cho mã SW-BEP-002?',
  'Dự báo nhu cầu mã P0001 tại kho S001 trong 14 ngày tới?',
]

export const QUICK_PROMPTS = QUICK_PROMPT_POOL.slice(0, 4)

function shuffleCopy(items, randomFn = Math.random) {
  const arr = [...items]
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(randomFn() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

export function pickQuickPrompts(previousPrompts = [], count = 4, randomFn = Math.random) {
  const prevSet = new Set(previousPrompts)
  const freshPool = QUICK_PROMPT_POOL.filter((item) => !prevSet.has(item))
  const picked = shuffleCopy(freshPool, randomFn).slice(0, count)

  if (picked.length < count) {
    const fallback = shuffleCopy(
      QUICK_PROMPT_POOL.filter((item) => prevSet.has(item)),
      randomFn,
    )
    picked.push(...fallback.slice(0, count - picked.length))
  }

  return picked
}

function isTableRow(line) {
  const trimmed = line.trim()
  return trimmed.startsWith('|') && trimmed.endsWith('|') && trimmed.includes('|')
}

function isTableSeparator(line) {
  return /^\|(?:\s*:?-{2,}:?\s*\|)+$/.test(line.trim())
}

function splitTableCells(line) {
  return line
    .trim()
    .slice(1, -1)
    .split('|')
    .map((cell) => cell.trim())
}

export function parseChatBlocks(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i].trim()
    if (!line) {
      i += 1
      continue
    }

    if (isTableRow(line) && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableCells(line)
      i += 2
      const rows = []
      while (i < lines.length && isTableRow(lines[i])) {
        rows.push(splitTableCells(lines[i]))
        i += 1
      }
      blocks.push({ type: 'table', headers, rows })
      continue
    }

    if (line.startsWith('- ')) {
      const items = []
      while (i < lines.length && lines[i].trim().startsWith('- ')) {
        items.push(lines[i].trim().slice(2).trim())
        i += 1
      }
      blocks.push({ type: 'list', items })
      continue
    }

    blocks.push({ type: 'paragraph', text: line })
    i += 1
  }

  return blocks
}
