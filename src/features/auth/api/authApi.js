import { ROLES } from '../../../app/routeConfig.js'
import { request } from '../../../shared/api/http.js'

const validRoles = new Set(Object.values(ROLES))

export function toCurrentUser(response) {
  const email = response?.email ?? response?.username
  const role = response?.role ?? response?.roles?.find((candidate) => validRoles.has(candidate))

  if (!response?.accessToken || !email || !validRoles.has(role)) {
    throw new Error('Máy chủ trả về thông tin đăng nhập không hợp lệ.')
  }

  const user = {
    userId: response.userId ?? response.id ?? email,
    email,
    fullName: response.fullName ?? response.name ?? email,
    role,
    dealerId: response.dealerId ?? null,
    accessToken: response.accessToken,
  }
  if (response.mustChangePassword === true) user.mustChangePassword = true
  return user
}

const anonymousPost = (path, body) => request(path, {
  method: 'POST',
  body: JSON.stringify(body),
  skipAuth: true,
  skipAuthRedirect: true,
})

export const authApi = {
  requestPasswordReset: ({ email }) => anonymousPost('/api/auth/password-reset/request', { email: email.trim() }),
  verifyPasswordResetOtp: ({ email, otp }) => anonymousPost('/api/auth/password-reset/verify', { email: email.trim(), otp }),
  completePasswordReset: ({ email, resetToken, password, confirmPassword }) => anonymousPost('/api/auth/password-reset/complete', {
    email: email.trim(), resetToken, password, confirmPassword,
  }),
  changeInitialPassword: ({ password, confirmPassword }) => request('/api/auth/change-initial-password', {
    method: 'POST',
    body: JSON.stringify({ password, confirmPassword }),
  }),
  login: async ({ email, password }) => {
    const response = await anonymousPost('/api/auth/login', { email: email.trim(), password })
    return toCurrentUser(response)
  },
  restoreSession: async (currentUser) => {
    if (currentUser?.previewOnly) return currentUser
    if (!currentUser?.accessToken) return null
    const profile = await request('/api/auth/me')
    return toCurrentUser({ ...profile, accessToken: currentUser.accessToken })
  },
}
