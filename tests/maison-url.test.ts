import { describe, expect, it } from 'vitest';
import { diagnostiquerEchec, normaliserAdresse } from '../src/maison/core/url';

const PAGE_HTTPS = 'https://lambo8374.github.io';
const PAGE_HTTP = 'http://192.168.1.20:5173';

describe('adresse de Home Assistant', () => {
  it('retire la barre oblique finale', () => {
    const verdict = normaliserAdresse('https://maison.exemple.fr/', PAGE_HTTPS);
    expect(verdict.ok && verdict.base).toBe('https://maison.exemple.fr');
  });

  it('conserve le port et un eventuel chemin', () => {
    const verdict = normaliserAdresse('https://exemple.fr:8123/ha/', PAGE_HTTPS);
    expect(verdict.ok && verdict.base).toBe('https://exemple.fr:8123/ha');
  });

  it('refuse une adresse en clair depuis une page sécurisée', () => {
    const verdict = normaliserAdresse('http://192.168.1.10:8123', PAGE_HTTPS);
    expect(verdict.ok).toBe(false);
    expect(!verdict.ok && verdict.raison).toContain('HTTPS');
  });

  it('accepte la meme adresse depuis une page en clair', () => {
    const verdict = normaliserAdresse('192.168.1.10:8123', PAGE_HTTP);
    expect(verdict.ok && verdict.base).toBe('http://192.168.1.10:8123');
  });

  it('complete le schéma manquant avec celui de la page', () => {
    const verdict = normaliserAdresse('maison.exemple.fr', PAGE_HTTPS);
    expect(verdict.ok && verdict.base).toBe('https://maison.exemple.fr');
  });

  it('signale un nom .local sans le refuser', () => {
    const verdict = normaliserAdresse('https://homeassistant.local:8123', PAGE_HTTPS);
    expect(verdict.ok).toBe(true);
    expect(verdict.ok && verdict.avertissement).toContain('certificat');
  });

  it('refuse une saisie vide ou illisible', () => {
    expect(normaliserAdresse('   ', PAGE_HTTPS).ok).toBe(false);
    expect(normaliserAdresse('https://', PAGE_HTTPS).ok).toBe(false);
  });
});

describe('diagnostic d une requête bloquée', () => {
  it('ne parle pas de CORS quand la page est servie par Home Assistant', () => {
    const message = diagnostiquerEchec('https://maison.exemple.fr', 'https://maison.exemple.fr');
    expect(message).not.toContain('cors_allowed_origins');
  });

  it('cite l origine exacte à autoriser', () => {
    const message = diagnostiquerEchec('https://maison.exemple.fr', PAGE_HTTPS);
    expect(message).toContain('cors_allowed_origins');
    expect(message).toContain(PAGE_HTTPS);
  });

  it('nomme le contenu mixte en priorité', () => {
    const message = diagnostiquerEchec('http://192.168.1.10:8123', PAGE_HTTPS);
    expect(message).toContain('HTTPS');
    expect(message).not.toContain('cors_allowed_origins');
  });
});
