/**
 * Adresse de l'instance Home Assistant.
 *
 * C'est la ou echoue la majorite des installations, et toujours en silence :
 * une page servie en HTTPS ne peut pas appeler un Home Assistant en HTTP. Le
 * navigateur bloque la requete sans rien dire d'exploitable. Le champ refuse
 * donc l'adresse au moment de la saisie, en nommant la cause.
 */

export interface AdresseValide {
  ok: true;
  /** Adresse normalisee, sans barre oblique finale : `https://maison.exemple.fr`. */
  base: string;
  /** Probleme previsible qui n'empeche pas d'essayer. */
  avertissement: string | null;
}

export interface AdresseInvalide {
  ok: false;
  raison: string;
}

export type Adresse = AdresseValide | AdresseInvalide;

/**
 * Normalise l'adresse saisie et refuse celles qui ne peuvent pas fonctionner.
 *
 * `origine` est l'origine de la page (`location.origin`) : c'est elle qui
 * determine si le contenu mixte sera bloque.
 */
export function normaliserAdresse(saisie: string, origine: string): Adresse {
  const texte = saisie.trim();
  if (!texte) return { ok: false, raison: 'Indiquez l’adresse de Home Assistant.' };

  const pageEnHttps = origine.startsWith('https://');
  // Sans schema, on suppose celui de la page : sur une tablette qui ouvre
  // l'application en HTTP local, « homeassistant.local:8123 » doit marcher.
  const avecSchema = /^https?:\/\//i.test(texte) ? texte : `${pageEnHttps ? 'https' : 'http'}://${texte}`;

  let url: URL;
  try {
    url = new URL(avecSchema);
  } catch {
    return { ok: false, raison: 'Adresse illisible. Exemple : https://maison.exemple.fr' };
  }

  if (!url.hostname) return { ok: false, raison: 'Adresse illisible. Exemple : https://maison.exemple.fr' };

  if (pageEnHttps && url.protocol === 'http:') {
    return {
      ok: false,
      raison:
        'Cette page est en HTTPS : le navigateur bloquera tout appel vers une adresse en HTTP. ' +
        'Utilisez l’adresse HTTPS de Home Assistant (Nabu Casa ou reverse proxy), ' +
        'ou installez l’assistant depuis Home Assistant lui-même (dossier `www`).',
    };
  }

  const base = `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;

  // Un nom `.local` n'a presque jamais de certificat valide : l'appel echouera
  // sur une erreur TLS que le code ne peut pas distinguer d'une panne reseau.
  const avertissement =
    url.protocol === 'https:' && url.hostname.endsWith('.local')
      ? 'Un nom en `.local` n’a en général pas de certificat HTTPS valide : la connexion risque d’être refusée.'
      : null;

  return { ok: true, base, avertissement };
}

/**
 * Message affiche quand la requete n'aboutit pas du tout.
 *
 * `fetch` echoue de la meme facon — « Failed to fetch » — pour un blocage CORS,
 * un contenu mixte, un certificat refuse ou un serveur eteint. Le navigateur ne
 * donne pas la cause au script ; le message doit donc lister ce qu'il faut
 * verifier, dans l'ordre de frequence.
 */
export function diagnostiquerEchec(base: string, origine: string): string {
  const memeOrigine = base.startsWith(`${origine}/`) || base === origine;
  if (memeOrigine) {
    return 'Home Assistant ne répond pas. Vérifiez qu’il est démarré.';
  }
  if (origine.startsWith('https://') && base.startsWith('http://')) {
    return 'Requête bloquée : cette page est en HTTPS et Home Assistant en HTTP. Voir les réglages.';
  }
  return (
    'Home Assistant est injoignable depuis cette page. Les trois causes habituelles :\n' +
    `1. l’origine \`${origine}\` manque dans \`http: cors_allowed_origins:\` de \`configuration.yaml\` ;\n` +
    '2. l’appareil n’est pas sur le même réseau que Home Assistant ;\n' +
    '3. le certificat HTTPS de Home Assistant n’est pas accepté par ce navigateur.'
  );
}
