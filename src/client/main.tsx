import { createRoot } from 'react-dom/client';
import { App } from './App';
import './styles.css';

if (/SamsungBrowser/i.test(navigator.userAgent)) document.documentElement.classList.add('samsung');

createRoot(document.getElementById('root')!).render(<App />);
