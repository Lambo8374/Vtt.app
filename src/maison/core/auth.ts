/**
 * Connexion a Home Assistant par son flux OAuth2 (IndieAuth).
 *
 * C'est le meme mecanisme que l'application mobile officielle, et il repond a
 * la contrainte posee par un usage familial : chaque personne se connecte avec
 * son propre compte Home Assistant. Ses droits sont ceux de son compte, et
 * revoquer un telephone perdu se fait depuis Home Assistant, sans toucher aux
 * autres appareils.
 *
 * L'alternative — un jeton de longue duree colle dans chaque appareil — donne
 * au contraire a tout le monde les droits du compte qui l'a cree, souvent
 * administrateur, sans moyen de revoquer un seul appareil. Elle reste possible
 * pour une tablette murale dediee, mais ce n'est pas le chemin par defaut.
 *
 * Cote Home Assistant, `client_id` doit etre une URL : celle de l'application.
 * Home Assistant accepte une redirection vers la meme origine que `client_id`,
 * ce qui est le cas ici puisque l'application se redirige vers elle-meme.
 */

export interface Jetons {
  acces: string;
  rafraichissement: string;
  /** Instant d'expiration du jeton d'acces, en epoch ms. */
  expireLe: number;
}

/** Marge avant expiration : un jeton qui expire pendant l'appel est inutilisable. */
const MARGE_MS = 60_000;

/**
 * Identifiant de l'application : l'URL du dossier qui la sert.
 *
 * Il doit rester stable d'une connexion a l'autre — Home Assistant lie le
 * jeton de rafraichissement a cette valeur — donc ni parametres de requete
 * (la redirection en ajoute un), ni ancre, ni nom de fichier.
 */
export function clientIdDepuis(href: string): string {
  const url = new URL(href);
  url.hash = '';
  url.search = '';
  url.pathname = url.pathname.replace(/[^/]*$/, '');
  return url.href;
}

export function genererEtat(): string {
  const octets = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(octets);
  } else {
    for (let i = 0; i < octets.length; i++) octets[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(octets, (o) => o.toString(16).padStart(2, '0')).join('');
}

export function urlAutorisation(base: string, clientId: string, etat: string): string {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: clientId,
    state: etat,
  });
  return `${base}/auth/authorize?${params.toString()}`;
}

export type RetourAuth =
  | { type: 'code'; code: string; etat: string }
  | { type: 'refus'; message: string };

/**
 * Lit la redirection renvoyee par Home Assistant.
 *
 * Renvoie `null` quand la page n'est pas un retour d'autorisation, ce qui est
 * le cas a chaque ouverture normale de l'application.
 */
export function lireRetour(search: string): RetourAuth | null {
  const params = new URLSearchParams(search);
  const erreur = params.get('error');
  if (erreur) {
    return {
      type: 'refus',
      message:
        erreur === 'access_denied'
          ? 'Connexion refusée dans Home Assistant.'
          : `Home Assistant a refusé la connexion (${erreur}).`,
    };
  }
  const code = params.get('code');
  const etat = params.get('state');
  if (!code) return null;
  return { type: 'code', code, etat: etat ?? '' };
}

export function doitRafraichir(jetons: Jetons, maintenant: number, marge = MARGE_MS): boolean {
  return jetons.expireLe - marge <= maintenant;
}

/**
 * Construit les jetons a partir de la reponse de `/auth/token`.
 *
 * Le rafraichissement ne renvoie pas de nouveau jeton de rafraichissement :
 * l'ancien doit etre conserve, faute de quoi la session est perdue au premier
 * renouvellement.
 */
export function jetonsDepuisReponse(
  charge: unknown,
  maintenant: number,
  rafraichissementPrecedent?: string,
): Jetons | null {
  if (typeof charge !== 'object' || charge === null) return null;
  const c = charge as Record<string, unknown>;
  const acces = typeof c.access_token === 'string' ? c.access_token : '';
  const rafraichissement =
    typeof c.refresh_token === 'string' ? c.refresh_token : (rafraichissementPrecedent ?? '');
  if (!acces || !rafraichissement) return null;
  const duree = typeof c.expires_in === 'number' && c.expires_in > 0 ? c.expires_in : 1800;
  return { acces, rafraichissement, expireLe: maintenant + duree * 1000 };
}

/** Corps de la demande d'echange du code d'autorisation contre des jetons. */
export function corpsEchange(code: string, clientId: string): string {
  return new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    client_id: clientId,
  }).toString();
}

/** Corps de la demande de renouvellement du jeton d'acces. */
export function corpsRafraichissement(rafraichissement: string, clientId: string): string {
  return new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: rafraichissement,
    client_id: clientId,
  }).toString();
}
