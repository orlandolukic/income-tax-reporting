import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { AuthProvider } from "./auth/AuthContext";
import ProtectedRoute from "./auth/ProtectedRoute";
import { AuthenticatedLayout } from "./components/layout/AuthenticatedLayout";
import { TooltipProvider } from "./components/ui/tooltip";
import { ThemeProvider } from "./context/ThemeProvider";
import EditCompanyDataPage from "./pages/EditCompanyDataPage";
import GlobalSettingsPage from "./pages/GlobalSettingsPage";
import GpdgCalculatorPage from "./pages/GpdgCalculatorPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import MigrationPage from "./pages/MigrationPage";
import CompanyBalancePage from "./pages/CompanyBalancePage";
import CompanyFetchPage from "./pages/CompanyFetchPage";
import PreClosingPage from "./pages/PreClosingPage";
import Pb1Page from "./pages/Pb1Page";
import SubmissionPage from "./pages/SubmissionPage";

export default function App() {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={0}>
        <AuthProvider>
          <BrowserRouter>
            <Routes>
              <Route path="/login" element={<LoginPage />} />
              <Route
                element={
                  <ProtectedRoute>
                    <AuthenticatedLayout />
                  </ProtectedRoute>
                }
              >
                <Route path="/" element={<HomePage />} />
                <Route path="/edit-company-data" element={<EditCompanyDataPage />} />
                {/* The page's former address. */}
                <Route path="/company-registry" element={<Navigate to="/edit-company-data" replace />} />
                <Route path="/migration" element={<MigrationPage />} />
                <Route path="/global-settings" element={<GlobalSettingsPage />} />
                <Route path="/gpdg-calculator" element={<GpdgCalculatorPage />} />
                <Route path="/companies/:year/:row/predzakljucne" element={<PreClosingPage />} />
                <Route path="/companies/:year/:row/preuzimanje" element={<CompanyFetchPage />} />
                <Route path="/companies/:year/:row/salda" element={<CompanyBalancePage />} />
                <Route path="/companies/:year/:row/pb1" element={<Pb1Page />} />
                <Route path="/companies/:year/:row/pb1/:tab" element={<Pb1Page />} />
                {/* One route, so changing the step keeps the page and what it read (user, 2026-12-14). */}
                <Route path="/companies/:year/:row/predaja/:step?" element={<SubmissionPage />} />
              </Route>
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </BrowserRouter>
        </AuthProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
