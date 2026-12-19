import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {requestPersistentStorage} from './storage';
import './index.css';

if ('serviceWorker' in navigator) {
  registerSW({immediate: true});
}
requestPersistentStorage();

createRoot(document.getElementById('root')!).render(<App />);
