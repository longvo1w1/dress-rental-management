import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { AuthProvider } from './app/providers/AuthProvider';
import { App } from './app/router/App';
import './shared/styles/style.css';
import './shared/styles/business.css';
import './shared/styles/court.css';
import './shared/styles/operations.css';
import './shared/styles/pos.css';
import './shared/styles/workforce.css';
import './shared/styles/ui-system.css';
import '@fontsource-variable/inter';
import './shared/styles/premium.css';
import './shared/styles/login.css';
import './shared/styles/studio.css';
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
