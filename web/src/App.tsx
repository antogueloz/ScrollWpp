import { Navigate, Route, Routes } from 'react-router-dom';
import { ProtectedRoute } from './components/ProtectedRoute';
import { SuperAdminLogin } from './pages/super-admin/SuperAdminLogin';
import { SuperAdminDashboard } from './pages/super-admin/SuperAdminDashboard';
import { PanelLogin } from './pages/panel/PanelLogin';
import { PanelLayout } from './pages/panel/PanelLayout';
import { PanelOverview } from './pages/panel/PanelOverview';
import { PanelBusiness } from './pages/panel/PanelBusiness';
import { PanelDataSource } from './pages/panel/PanelDataSource';
import { PanelCatalog } from './pages/panel/PanelCatalog';
import { PanelProformas } from './pages/panel/PanelProformas';
import { PanelReservations } from './pages/panel/PanelReservations';
import { PanelMedicalRecords } from './pages/panel/PanelMedicalRecords';
import { PanelCustomers } from './pages/panel/PanelCustomers';
import { PanelReports } from './pages/panel/PanelReports';
import { PanelAiSettings } from './pages/panel/PanelAiSettings';
import { PanelConversations } from './pages/panel/PanelConversations';

export function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/panel" replace />} />

      {/* Super Admin */}
      <Route path="/super-admin/login" element={<SuperAdminLogin />} />
      <Route
        path="/super-admin"
        element={
          <ProtectedRoute scope="super" redirectTo="/super-admin/login">
            <SuperAdminDashboard />
          </ProtectedRoute>
        }
      />

      {/* Panel de Empresa */}
      <Route path="/panel/login" element={<PanelLogin />} />
      <Route
        path="/panel"
        element={
          <ProtectedRoute scope="panel" redirectTo="/panel/login">
            <PanelLayout />
          </ProtectedRoute>
        }
      >
        <Route index element={<PanelOverview />} />
        <Route path="negocio" element={<PanelBusiness />} />
        <Route path="fuente-datos" element={<PanelDataSource />} />
        <Route path="catalogo" element={<PanelCatalog />} />
        <Route path="proformas" element={<PanelProformas />} />
        <Route path="reservas" element={<PanelReservations />} />
        <Route path="historiales" element={<PanelMedicalRecords />} />
        <Route path="clientes" element={<PanelCustomers />} />
        <Route path="reportes" element={<PanelReports />} />
        <Route path="ia" element={<PanelAiSettings />} />
        <Route path="conversaciones" element={<PanelConversations />} />
      </Route>

      <Route path="*" element={<Navigate to="/panel" replace />} />
    </Routes>
  );
}
