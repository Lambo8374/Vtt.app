import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '../styles.css';
import './maison.css';
import { Maison } from './Maison';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Maison />
  </StrictMode>,
);

// Comme pour l'application VTT : en developpement, le service worker servirait
// une version mise en cache et masquerait les modifications.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    // Chemin relatif a la page : la portee du service worker est ainsi limitee
    // a `/maison/`, et il ne prend pas la main sur l'application VTT.
    void navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
