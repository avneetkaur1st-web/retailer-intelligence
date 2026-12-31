import { lazy, Suspense } from 'react'
import { Link, Outlet, Route, Routes } from 'react-router-dom'
import './App.css'
import { GuestOnlyRoute } from './components/auth/GuestOnlyRoute.tsx'
import { ProtectedRoute } from './components/auth/ProtectedRoute.tsx'
import { RequireBusinessSetup } from './components/auth/RequireBusinessSetup.tsx'
import { InvestorAppShell } from './components/layout/InvestorAppShell.tsx'
import { MarketingShell } from './components/layout/MarketingShell.tsx'
import { RetailerAppShell } from './components/layout/RetailerAppShell.tsx'
import { PageLoading } from './components/ui/PageLoading.tsx'
import { getButtonClasses } from './components/ui/buttonStyles.ts'
import { AuthProvider } from './context/AuthContext.tsx'
import { DemoGuard } from './demo/DemoGuard.tsx'
import { BusinessProvider } from './context/BusinessContext.tsx'
import { MarketLocationProvider } from './context/MarketLocationContext.tsx'

// Each page is its own download, so the first load carries only what it shows.
const AiCopilotPage = lazy(() => import('./pages/AiCopilotPage.tsx').then((m) => ({ default: m.AiCopilotPage })))
const AuthCallbackPage = lazy(() => import('./pages/AuthCallbackPage.tsx').then((m) => ({ default: m.AuthCallbackPage })))
const AuthPage = lazy(() => import('./pages/AuthPage.tsx').then((m) => ({ default: m.AuthPage })))
const BlindPitchMarketplacePage = lazy(() => import('./pages/BlindPitchMarketplacePage.tsx').then((m) => ({ default: m.BlindPitchMarketplacePage })))
const BusinessSetupPage = lazy(() => import('./pages/BusinessSetupPage.tsx').then((m) => ({ default: m.BusinessSetupPage })))
const BuyersPage = lazy(() => import('./pages/BuyersPage.tsx').then((m) => ({ default: m.BuyersPage })))
const CompetitorsPage = lazy(() => import('./pages/CompetitorsPage.tsx').then((m) => ({ default: m.CompetitorsPage })))
const GovernmentSchemesPage = lazy(() => import('./pages/GovernmentSchemesPage.tsx').then((m) => ({ default: m.GovernmentSchemesPage })))
const InsightsPage = lazy(() => import('./pages/InsightsPage.tsx').then((m) => ({ default: m.InsightsPage })))
const InventoryManagementPage = lazy(() => import('./pages/InventoryManagementPage.tsx').then((m) => ({ default: m.InventoryManagementPage })))
const LandingPage = lazy(() => import('./pages/LandingPage.tsx').then((m) => ({ default: m.LandingPage })))
const MySubmittedInterestsPage = lazy(() => import('./pages/MySubmittedInterestsPage.tsx').then((m) => ({ default: m.MySubmittedInterestsPage })))
const OperatingExpensesPage = lazy(() => import('./pages/OperatingExpensesPage.tsx').then((m) => ({ default: m.OperatingExpensesPage })))
const OwnerApprovalsPage = lazy(() => import('./pages/OwnerApprovalsPage.tsx').then((m) => ({ default: m.OwnerApprovalsPage })))
const PosCheckoutPage = lazy(() => import('./pages/PosCheckoutPage.tsx').then((m) => ({ default: m.PosCheckoutPage })))
const ProductionPage = lazy(() => import('./pages/ProductionPage.tsx').then((m) => ({ default: m.ProductionPage })))
const ProfileSettingsPage = lazy(() => import('./pages/ProfileSettingsPage.tsx').then((m) => ({ default: m.ProfileSettingsPage })))
const ResetPasswordPage = lazy(() => import('./pages/ResetPasswordPage.tsx').then((m) => ({ default: m.ResetPasswordPage })))
const RetailerDashboardPage = lazy(() => import('./pages/RetailerDashboardPage.tsx').then((m) => ({ default: m.RetailerDashboardPage })))
const SalesHistoryPage = lazy(() => import('./pages/SalesHistoryPage.tsx').then((m) => ({ default: m.SalesHistoryPage })))
const StaffAttendancePage = lazy(() => import('./pages/StaffAttendancePage.tsx').then((m) => ({ default: m.StaffAttendancePage })))
const StaffExpensesPage = lazy(() => import('./pages/StaffExpensesPage.tsx').then((m) => ({ default: m.StaffExpensesPage })))
const StaffPage = lazy(() => import('./pages/StaffPage.tsx').then((m) => ({ default: m.StaffPage })))
const StaffPayrollPage = lazy(() => import('./pages/StaffPayrollPage.tsx').then((m) => ({ default: m.StaffPayrollPage })))
const StaffReportsPage = lazy(() => import('./pages/StaffReportsPage.tsx').then((m) => ({ default: m.StaffReportsPage })))

function NotFoundPlaceholder() {
  return (
    <div className="max-w-7xl mx-auto px-gutter-md sm:px-gutter-lg py-section">
      <div className="rounded-md bg-surface-container border border-outline-variant p-gutter-xl text-center flex flex-col items-center gap-gutter-md">
        <h1 className="font-headline text-headline-md text-on-surface">
          Page Not Found
        </h1>
        <p className="font-body text-body-md text-on-surface-variant">
          The requested route does not exist in this frontend demo.
        </p>
        <Link
          to="/"
          className={getButtonClasses({ variant: 'primary', size: 'md' })}
        >
          Back to Home
        </Link>
      </div>
    </div>
  )
}

function BusinessScopeLayout() {
  return (
    <BusinessProvider>
      <MarketLocationProvider>
        <Outlet />
      </MarketLocationProvider>
    </BusinessProvider>
  )
}

export function App() {
  return (
    <AuthProvider>
      <DemoGuard>
      <Routes>
          <Route
            path="/"
            element={
              <MarketingShell>
                <LandingPage />
              </MarketingShell>
            }
          />

          <Route
            path="/auth"
            element={
              <GuestOnlyRoute>
                <Suspense fallback={<PageLoading />}>
                <AuthPage />
              </Suspense>
              </GuestOnlyRoute>
            }
          />
          <Route path="/auth/callback" element={<Suspense fallback={<PageLoading />}>
                <AuthCallbackPage />
              </Suspense>} />
          <Route path="/auth/reset-password" element={<Suspense fallback={<PageLoading />}>
                <ResetPasswordPage />
              </Suspense>} />

          <Route element={<ProtectedRoute allowedRoles={['retailer']} />}>
            <Route element={<BusinessScopeLayout />}>
              <Route path="/business-setup" element={<Suspense fallback={<PageLoading />}>
                <BusinessSetupPage />
              </Suspense>} />

              <Route element={<RequireBusinessSetup />}>
                <Route
                  path="/dashboard"
                  element={
                    <RetailerAppShell pageTitle="Retailer Dashboard">
                      <RetailerDashboardPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/pos"
                  element={
                    <RetailerAppShell pageTitle="POS Checkout">
                      <PosCheckoutPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/sales"
                  element={
                    <RetailerAppShell pageTitle="Sales History">
                      <SalesHistoryPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/copilot"
                  element={
                    <RetailerAppShell pageTitle="AI Co-Pilot" maxWidth="6xl">
                      <AiCopilotPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/inventory"
                  element={
                    <RetailerAppShell pageTitle="Inventory Management">
                      <InventoryManagementPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/production"
                  element={
                    <RetailerAppShell pageTitle="Production">
                      <ProductionPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/staff"
                  element={
                    <RetailerAppShell pageTitle="Staff">
                      <StaffPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/staff/attendance"
                  element={
                    <RetailerAppShell pageTitle="Attendance">
                      <StaffAttendancePage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/staff/payroll"
                  element={
                    <RetailerAppShell pageTitle="Payroll">
                      <StaffPayrollPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/staff/expenses"
                  element={
                    <RetailerAppShell pageTitle="Staff Expenses">
                      <StaffExpensesPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/staff/reports"
                  element={
                    <RetailerAppShell pageTitle="Staff Reports">
                      <StaffReportsPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/operating-expenses"
                  element={
                    <RetailerAppShell pageTitle="Operating Expenses">
                      <OperatingExpensesPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/market/buyers"
                  element={
                    <RetailerAppShell pageTitle="Market Intelligence">
                      <BuyersPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/market/competitors"
                  element={
                    <RetailerAppShell pageTitle="Market Intelligence">
                      <CompetitorsPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/market/insights"
                  element={
                    <RetailerAppShell pageTitle="Market Intelligence">
                      <InsightsPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/schemes"
                  element={
                    <RetailerAppShell pageTitle="Government Scheme Matcher">
                      <GovernmentSchemesPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/approvals"
                  element={
                    <RetailerAppShell pageTitle="Investor Interest & Owner Approval">
                      <OwnerApprovalsPage />
                    </RetailerAppShell>
                  }
                />
                <Route
                  path="/profile"
                  element={
                    <RetailerAppShell pageTitle="Profile & Account Settings">
                      <ProfileSettingsPage />
                    </RetailerAppShell>
                  }
                />
              </Route>
            </Route>
          </Route>

          <Route element={<ProtectedRoute allowedRoles={['investor']} />}>
            <Route
              path="/marketplace"
              element={
                <InvestorAppShell pageTitle="Blind Pitch Marketplace">
                  <BlindPitchMarketplacePage />
                </InvestorAppShell>
              }
            />
            <Route
              path="/marketplace/interests"
              element={
                <InvestorAppShell pageTitle="My Submitted Interests">
                  <MySubmittedInterestsPage />
                </InvestorAppShell>
              }
            />
            <Route
              path="/marketplace/profile"
              element={
                <InvestorAppShell pageTitle="Profile & Account Settings">
                  <ProfileSettingsPage />
                </InvestorAppShell>
              }
            />
          </Route>

          <Route
            path="*"
            element={
              <MarketingShell>
                <NotFoundPlaceholder />
              </MarketingShell>
            }
          />
        </Routes>
      </DemoGuard>
    </AuthProvider>
  )
}

export default App
