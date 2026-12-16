
import {
  normalizePage,
  request,
} from '../../../shared/api/http.js'

const BASE_URL = '/api/v1/notifications'

export const notificationApi = {
  list: async (query = {}, options = {}) => {
    const response = await request(BASE_URL, {
      query,
      signal: options.signal,
    })

    return normalizePage(response)
  },

  unreadCount: (query = {}, options = {}) => {
    return request(`${BASE_URL}/unread-count`, {
      query,
      signal: options.signal,
    })
  },

  markRead: (id) => {
    return request(`${BASE_URL}/${id}/read`, {
      method: 'PATCH',
    })
  },

  markAllRead: () => {
    return request(`${BASE_URL}/read-all`, {
      method: 'PATCH',
    })
  },
}
