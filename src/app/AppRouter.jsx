import { Navigate, Route, Routes } from 'react-router-dom'
import { appRoutes, canAccessRoute, firstRouteForRole } from './routeConfig.js'
import { useAuth } from '../features/auth/authContext.js'
import { ProtectedRoute, PublicOnlyRoute } from '../features/auth/ProtectedRoute.jsx'
import LoginPage from '../features/auth/pages/LoginPage.jsx'
import ChangeInitialPasswordPage from '../features/auth/pages/ChangeInitialPasswordPage.jsx'
import CategoryPage from '../features/categories/pages/CategoryPage.jsx'
import DashboardPage from '../features/dashboard/pages/DashboardPage.jsx'
import { ForbiddenPage, NotFoundPage } from '../features/integration/ErrorPages.jsx'
import PendingFeaturePage from '../features/integration/PendingFeaturePage.jsx'
import ProductPage from '../features/products/pages/ProductPage.jsx'
import UnitPage from '../features/units/pages/UnitPage.jsx'
import UserAdminPage from '../features/users/pages/UserAdminPage.jsx'
import RolesPage from '../features/roles/pages/RolesPage.jsx'
import AuditLogPage from '../features/audit/pages/AuditLogPage.jsx'
import AuthLayout from '../shared/layout/AuthLayout.jsx'
import MainLayout from '../shared/layout/MainLayout.jsx'

const activePages = { dashboard: <DashboardPage />, products: <ProductPage />, categories: <CategoryPage />, units: <UnitPage />, users: <UserAdminPage />, roles: <RolesPage />, audit: <AuditLogPage /> }

function HomeRedirect() {
  const { currentUser } = useAuth()
  return <Navigate to={firstRouteForRole(currentUser?.role)} replace />
}

function AuthorizedPage({ route }) {
  const { currentUser } = useAuth()
  if (!canAccessRoute(currentUser?.role, route.path)) return <Navigate to="/forbidden" replace />
  return activePages[route.module] ?? <PendingFeaturePage path={route.path} />
}

export default function AppRouter() {
  return <Routes>
    <Route element={<PublicOnlyRoute />}><Route element={<AuthLayout />}><Route path="/login" element={<LoginPage />} /></Route></Route>
    <Route element={<ProtectedRoute />}>
      <Route element={<AuthLayout />}><Route path="/change-password" element={<ChangeInitialPasswordPage />} /></Route>
      <Route path="/forbidden" element={<ForbiddenPage />} />
      <Route element={<MainLayout />}>
        <Route index element={<HomeRedirect />} />
        {appRoutes.map((route) => <Route key={route.path} path={route.path} element={<AuthorizedPage route={route} />} />)}
      </Route>
    </Route>
    <Route path="*" element={<NotFoundPage />} />
  </Routes>
}
