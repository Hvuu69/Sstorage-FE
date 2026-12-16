import { Navigate, Route, Routes } from 'react-router-dom'
import {
  appRoutes,
  canAccessRoute,
  firstRouteForRole,
  routeByPath,
} from './routeConfig.js'
import { useAuth } from '../features/auth/authContext.js'

import {
  ProtectedRoute,
  PublicOnlyRoute,
} from '../features/auth/ProtectedRoute.jsx'

import LoginPage from '../features/auth/pages/LoginPage.jsx'
import ForgotPasswordPage from '../features/auth/pages/ForgotPasswordPage.jsx'
import ChangeInitialPasswordPage from '../features/auth/pages/ChangeInitialPasswordPage.jsx'

import CategoryPage from '../features/categories/pages/CategoryPage.jsx'
import DashboardPage from '../features/dashboard/pages/DashboardPage.jsx'
import DealerPage from '../features/dealers/pages/DealerPage.jsx'
import DealerRequestPage from '../features/dealer-requests/pages/DealerRequestPage.jsx'

import {
  ForbiddenPage,
  NotFoundPage,
} from '../features/integration/ErrorPages.jsx'

import IdentificationPage from '../features/identification/pages/IdentificationPage.jsx'
import PendingFeaturePage from '../features/integration/PendingFeaturePage.jsx'
import SupplierPage from '../features/suppliers/pages/SupplierPage.jsx'

import ProductPage, {
  AuditPage,
  ImportPage,
} from '../features/products/pages/ProductPage.jsx'

import OutboundPage from '../features/outbound/pages/OutboundPage.jsx'

import UnitPage from '../features/units/pages/UnitPage.jsx'
import UserAdminPage from '../features/users/pages/UserAdminPage.jsx'
import RolesPage from '../features/roles/pages/RolesPage.jsx'
import StocktakingPage from '../features/stocktaking/pages/StocktakingPage.jsx'
import AlertsPage from '../features/alerts/pages/AlertsPage.jsx'
import AiForecastPage from '../features/ai-forecast/pages/AiForecastPage.jsx'
import ReportsPage from '../features/reports/pages/ReportsPage.jsx'
import InventoryPage from '../features/inventory/pages/InventoryPage.jsx'

// Nhật ký hệ thống dành riêng cho Admin
import AuditLogPage from '../features/audit/pages/AuditLogPage.jsx'

// Thông báo vận hành dành cho nhân viên kho
import NotificationsPage from '../features/notifications/pages/NotificationsPage.jsx'

import AuthLayout from '../shared/layout/AuthLayout.jsx'
import MainLayout from '../shared/layout/MainLayout.jsx'

const activePages = {
  dashboard: <DashboardPage />,
  products: <ProductPage />,
  categories: <CategoryPage />,
  units: <UnitPage />,
  dealers: <DealerPage />,
  'dealer-requests': <DealerRequestPage />,
  identification: <IdentificationPage />,
  users: <UserAdminPage />,
  roles: <RolesPage />,
  stocktaking: <StocktakingPage />,
  notifications: <NotificationsPage />,
  alerts: <AlertsPage />,
  'ai-forecast': <AiForecastPage />,
  reports: <ReportsPage />,
  inventory: <InventoryPage />,
  inbound: <ImportPage />,
  outbound: <OutboundPage />,
  audit: <AuditPage />,
  suppliers: <SupplierPage />,
}

function HomeRedirect() {
  const { currentUser } = useAuth()

  return (
    <Navigate
      to={firstRouteForRole(currentUser?.role)}
      replace
    />
  )
}

function AuthorizedPage({ route }) {
  const { currentUser } = useAuth()

  if (!canAccessRoute(currentUser?.role, route.path)) {
    return <Navigate to="/forbidden" replace />
  }

  // Không dùng chung component giữa hai chức năng.
  if (route.path === '/admin/audit') {
    return <AuditLogPage />
  }

  if (route.path === '/notifications') {
    return <NotificationsPage />
  }

  return (
    activePages[route.module] ??
    <PendingFeaturePage path={route.path} />
  )
}

export default function AppRouter() {
  return (
    <Routes>
      <Route element={<PublicOnlyRoute />}>
        <Route element={<AuthLayout />}>
          <Route
            path="/login"
            element={<LoginPage />}
          />

          <Route
            path="/forgot-password"
            element={<ForgotPasswordPage />}
          />
        </Route>
      </Route>

      <Route element={<ProtectedRoute />}>
        <Route element={<AuthLayout />}>
          <Route
            path="/change-password"
            element={<ChangeInitialPasswordPage />}
          />
        </Route>

        <Route
          path="/forbidden"
          element={<ForbiddenPage />}
        />

        <Route element={<MainLayout />}>
          <Route
            index
            element={<HomeRedirect />}
          />

          <Route
            path="/ai-assistant"
            element={<AuthorizedPage route={routeByPath('/ai-forecast')} />}
          />

          {appRoutes.map((route) => (
            <Route
              key={route.path}
              path={route.path}
              element={
                <AuthorizedPage route={route} />
              }
            />
          ))}
        </Route>
      </Route>

      <Route
        path="*"
        element={<NotFoundPage />}
      />
    </Routes>
  )
}
