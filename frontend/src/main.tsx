import { initNative } from './lib/native';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './app/App';
import './index.css';

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
// Inside the Android/iPhone app: native back button, status bar, downloads, external links. No-op in browsers.
void initNative();
