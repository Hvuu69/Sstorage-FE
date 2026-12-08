import { ROLES } from '../../../app/routeConfig.js'
import { request } from '../../../shared/api/http.js'

const validRoles = new Set(Object.values(ROLES))

export function toCurrentUser(response) {
  const email = response?.email ?? response?.username
  const role = response?.role ?? response?.roles?.find((candidate) => validRoles.has(candidate))

  if (!response?.accessToken || !email || !validRoles.has(role)) {
    throw new Error('Máy chủ trả về thông tin đăng nhập không hợp lệ.')
  }

  return {
    userId: response.userId ?? response.id ?? email,
    email,
    fullName: response.fullName ?? response.name ?? email,
    role,
    dealerId: response.dealerId ?? null,
    mustChangePassword: response.mustChangePassword === true,
    accessToken: response.accessToken,
  }
}

export const authApi = {
  changeInitialPassword: ({ password, confirmPassword }) => request('/api/auth/change-initial-password', {
    method: 'POST', body: JSON.stringify({ password, confirmPassword }),
  }),
  login: async ({ email, password }) => {
    const response = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email: email.trim(), password }),
      skipAuth: true,
    })
    return toCurrentUser(response)
  },
  restoreSession: async (currentUser) => {
    if (currentUser?.previewOnly) return currentUser
    if (!currentUser?.accessToken) return null
    const profile = await request('/api/auth/me')
    return toCurrentUser({ ...profile, accessToken: currentUser.accessToken })
  },
}
