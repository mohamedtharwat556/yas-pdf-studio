import { BrowserRouter } from 'react-router-dom';
import AppRoutes from './router';
import SettingsProvider from './providers/SettingsProvider';
import LicenseGate from '../features/license/LicenseGate';

export default function App() {
  return (
    <BrowserRouter>
      <SettingsProvider>
        <LicenseGate>
          <AppRoutes />
        </LicenseGate>
      </SettingsProvider>
    </BrowserRouter>
  );
}
