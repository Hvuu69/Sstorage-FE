import { buildQuery, request } from '../../../shared/api/http.js'

const env = import.meta.env ?? {}
const DIRECT_ML_BASE = (env.VITE_ML_API_BASE_URL ?? '').replace(/\/$/, '')

async function mlRequest(subPath, options = {}) {
  if (DIRECT_ML_BASE) {
    const { query, headers, ...fetchOptions } = options
    const url = `${DIRECT_ML_BASE}/api/ml${subPath}${buildQuery(query)}`
    const response = await fetch(url, {
      ...fetchOptions,
      headers: {
        Accept: 'application/json',
        ...(fetchOptions.body ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
    })
    if (!response.ok) {
      let problem = null
      try { problem = await response.json() } catch { /* ignore */ }
      throw new Error(problem?.detail ?? problem?.message ?? `ML service error (${response.status})`)
    }
    return response.json()
  }

  return request(`/api/v1/ml${subPath}`, options)
}

export const aiForecastApi = {
  health: (options = {}) => mlRequest('/health', { signal: options.signal }),

  catalog: (query = {}, options = {}) => mlRequest('/catalog', { query, signal: options.signal }),

  models: (query = {}, options = {}) => mlRequest('/models', { query, signal: options.signal }),

  etlStatus: (options = {}) => mlRequest('/etl/status', { signal: options.signal }),

  runEtl: (payload = { run_async: true }) =>
    mlRequest('/etl/run', { method: 'POST', body: JSON.stringify(payload) }),

  train: (payload = { run_async: true }) =>
    mlRequest('/train', { method: 'POST', body: JSON.stringify(payload) }),

  jobStatus: (jobId, options = {}) => mlRequest(`/jobs/${jobId}`, { signal: options.signal }),

  forecast: (payload, options = {}) =>
    mlRequest('/forecast', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options.signal,
    }),

  listRiskAlerts: (query = {}, options = {}) =>
    mlRequest('/risk-alerts', { query, signal: options.signal }),

  evaluateRiskAlerts: (payload) =>
    mlRequest('/risk-alerts/evaluate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  liveWmsSummary: (options = {}) => mlRequest('/live-wms/summary', { signal: options.signal }),

  inventoryReport: (query = {}, options = {}) =>
    mlRequest('/reports/inventory', { query, signal: options.signal }),

  chat: (payload, options = {}) =>
    mlRequest('/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options.signal,
    }),

  listChatSessions: (query = {}, options = {}) =>
    mlRequest('/chat/sessions', { query, signal: options.signal }),

  createChatSession: (payload = {}, options = {}) =>
    mlRequest('/chat/sessions', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options.signal,
    }),

  getChatSession: (sessionId, query = {}, options = {}) =>
    mlRequest(`/chat/sessions/${encodeURIComponent(sessionId)}`, {
      query,
      signal: options.signal,
    }),

  updateChatSession: (sessionId, payload = {}, options = {}) =>
    mlRequest(`/chat/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
      signal: options.signal,
    }),

  deleteChatSession: (sessionId, query = {}, options = {}) =>
    mlRequest(`/chat/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'DELETE',
      query,
      signal: options.signal,
    }),

  listUserMemories: (query = {}, options = {}) =>
    mlRequest('/chat/memories', { query, signal: options.signal }),

  upsertUserMemory: (payload = {}, options = {}) =>
    mlRequest('/chat/memories', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: options.signal,
    }),

  deleteUserMemory: (memoryId, query = {}, options = {}) =>
    mlRequest(`/chat/memories/${encodeURIComponent(memoryId)}`, {
      method: 'DELETE',
      query,
      signal: options.signal,
    }),
}
