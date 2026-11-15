import { BrowserRouter } from 'react-router-dom';
import AppRoutes from './router';
import SettingsProvider from './providers/SettingsProvider';

export default function App() {
  return (
    <BrowserRouter>
      <SettingsProvider>
        <AppRoutes />
      </SettingsProvider>
    </BrowserRouter>
  );
}
