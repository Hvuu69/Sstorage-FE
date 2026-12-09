import {
  normalizePage,
  request,
} from '../../../shared/api/http.js'

export const auditApi = {
  list: async (query, options = {}) => {
    return normalizePage(
      await request('/api/v1/admin/audit', {
        query,
        signal: options.signal,
      })
    )
  },

  filters: (options = {}) => {
    return request('/api/v1/admin/audit/filters', {
      signal: options.signal,
    })
  },
}