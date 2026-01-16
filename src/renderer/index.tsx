// ============================================
// LIGHTHAUS V1 - REACT ENTRY POINT
// ============================================

import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './components/App';
import './styles/globals.css';

// Mount React app
const container = document.getElementById('root');
if (container) {
  const root = createRoot(container);
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

// Signal that app is ready
window.addEventListener('load', () => {
  window.dispatchEvent(new CustomEvent('lighthaus-ready'));
});
