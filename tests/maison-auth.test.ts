import { describe, expect, it } from 'vitest';
import {
  clientIdDepuis,
  corpsEchange,
  corpsRafraichissement,
  doitRafraichir,
  genererEtat,
  jetonsDepuisReponse,
  lireRetour,
  urlAutorisation,
} from '../src/maison/core/auth';

describe('identifiant de l application', () => {
  it('réduit l URL au dossier qui sert l application', () => {
    expect(clientIdDepuis('https://exemple.fr/Vtt.app/maison/index.html?code=1#x')).toBe(
      'https://exemple.fr/Vtt.app/maison/',
    );
  });

  it('reste identique après un retour d autorisation', () => {
    const propre = clientIdDepuis('https://exemple.fr/maison/');
    const apresRetour = clientIdDepuis('https://exemple.fr/maison/?code=abc&state=xyz');
    expect(apresRetour).toBe(propre);
  });
});

describe('demande d autorisation', () => {
  it('redirige vers la page d autorisation avec les trois paramètres', () => {
    const url = new URL(urlAutorisation('https://ha.exemple.fr', 'https://app.exemple.fr/maison/', 'etat-1'));
    expect(url.pathname).toBe('/auth/authorize');
    expect(url.searchParams.get('client_id')).toBe('https://app.exemple.fr/maison/');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.exemple.fr/maison/');
    expect(url.searchParams.get('state')).toBe('etat-1');
  });

  it('tire un état différent à chaque appel', () => {
    expect(genererEtat()).not.toBe(genererEtat());
    expect(genererEtat()).toHaveLength(32);
  });
});

describe('retour d autorisation', () => {
  it('lit le code et l état', () => {
    expect(lireRetour('?code=abc&state=xyz')).toEqual({ type: 'code', code: 'abc', etat: 'xyz' });
  });

  it('rend null pour une ouverture normale', () => {
    expect(lireRetour('')).toBeNull();
    expect(lireRetour('?onglet=reglages')).toBeNull();
  });

  it('traduit un refus', () => {
    const retour = lireRetour('?error=access_denied');
    expect(retour).toMatchObject({ type: 'refus' });
  });
});

describe('jetons', () => {
  it('calcule l expiration à partir de la durée annoncée', () => {
    const jetons = jetonsDepuisReponse(
      { access_token: 'a', refresh_token: 'r', expires_in: 1800 },
      1_000_000,
    );
    expect(jetons).toEqual({ acces: 'a', rafraichissement: 'r', expireLe: 1_000_000 + 1_800_000 });
  });

  it('conserve le jeton de rafraîchissement, que le renouvellement ne renvoie pas', () => {
    const jetons = jetonsDepuisReponse({ access_token: 'a2', expires_in: 60 }, 0, 'r-initial');
    expect(jetons?.rafraichissement).toBe('r-initial');
  });

  it('refuse une réponse sans jeton exploitable', () => {
    expect(jetonsDepuisReponse({ access_token: 'a' }, 0)).toBeNull();
    expect(jetonsDepuisReponse(null, 0)).toBeNull();
  });

  it('renouvelle avant l expiration, pas après', () => {
    const jetons = { acces: 'a', rafraichissement: 'r', expireLe: 100_000 };
    expect(doitRafraichir(jetons, 0)).toBe(false);
    // Dans la marge : le jeton expirerait pendant l appel.
    expect(doitRafraichir(jetons, 60_000)).toBe(true);
    expect(doitRafraichir(jetons, 200_000)).toBe(true);
  });
});

describe('corps des demandes de jeton', () => {
  it('échange un code d autorisation', () => {
    const corps = new URLSearchParams(corpsEchange('code-1', 'https://app/maison/'));
    expect(corps.get('grant_type')).toBe('authorization_code');
    expect(corps.get('code')).toBe('code-1');
    expect(corps.get('client_id')).toBe('https://app/maison/');
  });

  it('renouvelle un jeton d accès', () => {
    const corps = new URLSearchParams(corpsRafraichissement('r-1', 'https://app/maison/'));
    expect(corps.get('grant_type')).toBe('refresh_token');
    expect(corps.get('refresh_token')).toBe('r-1');
  });
});
