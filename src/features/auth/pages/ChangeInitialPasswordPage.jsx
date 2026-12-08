import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { firstRouteForRole } from '../../../app/routeConfig.js'
import { Field, Input } from '../../../shared/ui/FormControls.jsx'
import { authApi, toCurrentUser } from '../api/authApi.js'
import { useAuth } from '../authContext.js'

export default function ChangeInitialPasswordPage() {
  const { currentUser, establishSession } = useAuth()
  const navigate = useNavigate()
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)

  async function submit(event) {
    event.preventDefault()
    setError('')
    if (password !== confirmPassword) {
      setError('Mật khẩu xác nhận không khớp.')
      return
    }
    setSubmitting(true)
    try {
      const profile = await authApi.changeInitialPassword({ password, confirmPassword })
      establishSession(toCurrentUser({ ...profile, accessToken: currentUser.accessToken }))
      navigate(firstRouteForRole(currentUser.role), { replace: true })
    } catch (requestError) {
      setError(requestError.message || 'Không thể đổi mật khẩu. Vui lòng thử lại.')
    } finally {
      setSubmitting(false)
    }
  }

  return <div className="auth-card">
    <div className="eyebrow">SMARTWH · BẢO MẬT TÀI KHOẢN</div>
    <h2>Đặt mật khẩu mới</h2>
    <p>Tài khoản của bạn đang dùng mật khẩu tạm. Hãy đặt mật khẩu riêng để tiếp tục.</p>
    <form className="login-form" onSubmit={submit}>
      <Field label="Mật khẩu mới" hint="Tối thiểu 8 ký tự.">
        <Input type="password" autoComplete="new-password" minLength={8} maxLength={72} value={password} onChange={(event) => setPassword(event.target.value)} required autoFocus disabled={submitting} />
      </Field>
      <Field label="Xác nhận mật khẩu mới">
        <Input type="password" autoComplete="new-password" minLength={8} maxLength={72} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} required disabled={submitting} />
      </Field>
      {error && <p className="login-error" role="alert">{error}</p>}
      <button className="btn primary login-submit" type="submit" disabled={submitting}>
        {submitting ? 'Đang cập nhật…' : 'Lưu mật khẩu mới'}
      </button>
    </form>
  </div>
}
