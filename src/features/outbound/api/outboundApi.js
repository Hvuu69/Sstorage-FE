import { normalizePage, request } from '../../../shared/api/http.js'

const base = '/api/v1/exports'

export const outboundApi = {
  list: async (query, options = {}) => normalizePage(await request(base, { query, signal: options.signal })),
  get: (id, options = {}) => request(`${base}/${id}`, { signal: options.signal }),
  createDealer: (requestId, note = '') => request(`${base}/dealer`, {
    method: 'POST', body: JSON.stringify({ requestId, note }),
  }),
  createDisposal: (payload) => request(`${base}/disposals`, {
    method: 'POST', body: JSON.stringify(payload),
  }),
  submit: (id) => request(`${base}/${id}/submit`, { method: 'POST' }),
  approve: (id) => request(`${base}/${id}/approve`, { method: 'POST' }),
  reject: (id, reason) => request(`${base}/${id}/reject`, {
    method: 'POST', body: JSON.stringify({ reason }),
  }),
  confirm: (id) => request(`${base}/${id}/confirm`, { method: 'POST' }),
  cancel: (id) => request(`${base}/${id}/cancel`, { method: 'POST' }),
  addEvidence: (id, { file, evidenceType, note = '', capturedAt }) => {
    const body = new FormData()
    body.append('file', file)
    body.append('evidenceType', evidenceType)
    if (note.trim()) body.append('note', note.trim())
    if (capturedAt) body.append('capturedAt', capturedAt)
    return request(`${base}/${id}/evidences`, { method: 'POST', body })
  },
  deleteEvidence: (id, evidenceId) => request(`${base}/${id}/evidences/${evidenceId}`, { method: 'DELETE' }),
  downloadEvidence: (id, evidenceId) => request(`${base}/${id}/evidences/${evidenceId}/content`, { responseType: 'blob' }),
}
