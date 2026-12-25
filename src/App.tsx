import { Link, Outlet, Route, Routes } from 'react-router-dom'
import './App.css'
import { GuestOnlyRoute } from './components/auth/GuestOnlyRoute.tsx'
import { ProtectedRoute } from './components/auth/ProtectedRoute.tsx'
import { RequireBusinessSetup } from './components/auth/RequireBusinessSetup.tsx'
import { InvestorAppShell } from './components/layout/InvestorAppShell.tsx'
import { MarketingShell } from './components/layout/MarketingShell.tsx'
import { RetailerAppShell } from './components/layout/RetailerAppShell.tsx'
import { getButtonClasses } from './components/ui/buttonStyles.ts'
import { AuthProvider } from './context/AuthContext.tsx'
import { BusinessProvider } from './context/BusinessContext.tsx'
import { DemoMarketplaceProvider } from './context/DemoMarketplaceContext.tsx'
import { MarketLocationProvider } from './context/MarketLocationContext.tsx'
import { AiCopilotPage } from './pages/AiCopilotPage.tsx'
import { AuthCallbackPage } from './pages/AuthCallbackPage.tsx'
import { AuthPage } from './pages/AuthPage.tsx'
import { BlindPitchMarketplacePage } from './pages/BlindPitchMarketplacePage.tsx'
import { BusinessSetupPage } from './pages/BusinessSetupPage.tsx'
import { BuyersPage } from './pages/BuyersPage.tsx'
import { CompetitorsPage } from './pages/CompetitorsPage.tsx'
import { GovernmentSchemesPage } from './pages/GovernmentSchemesPage.tsx'
import { InsightsPage } from './pages/InsightsPage.tsx'
import { InventoryManagementPage } from './pages/InventoryManagementPage.tsx'
import { LandingPage } from './pages/LandingPage.tsx'
import { MySubmittedInterestsPage } from './pages/MySubmittedInterestsPage.tsx'
import { OperatingExpensesPage } from './pages/OperatingExpensesPage.tsx'
import { OwnerApprovalsPage } from './pages/OwnerApprovalsPage.tsx'
import { PosCheckoutPage } from './pages/PosCheckoutPage.tsx'
import { ProductionPage } from './pages/ProductionPage.tsx'
import { ProfileSettingsPage } from './pages/ProfileSettingsPage.tsx'
import { ResetPasswordPage } from './pages/ResetPasswordPage.tsx'
import { RetailerDashboardPage } from './pages/RetailerDashboardPage.tsx'
import { SalesHistoryPage } from './pages/SalesHistoryPage.tsx'
import { StaffAttendancePage } from './pages/StaffAttendancePage.tsx'
import { StaffExpensesPage } from './pages/StaffExpensesPage.tsx'
import { StaffPage } from './pages/StaffPage.tsx'
import { StaffPayrollPage } from './pages/StaffPayrollPage.tsx'
import { StaffReportsPage } from './pages/StaffReportsPage.tsx'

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
      <DemoMarketplaceProvider>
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
                <AuthPage />
              </GuestOnlyRoute>
            }
          />
          <Route path="/auth/callback" element={<AuthCallbackPage />} />
          <Route path="/auth/reset-password" element={<ResetPasswordPage />} />

          <Route element={<ProtectedRoute allowedRoles={['retailer']} />}>
            <Route element={<BusinessScopeLayout />}>
              <Route path="/business-setup" element={<BusinessSetupPage />} />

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
      </DemoMarketplaceProvider>
    </AuthProvider>
  )
}

export default App
