import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  clientIdDepuis,
  corpsEchange,
  corpsRafraichissement,
  doitRafraichir,
  genererEtat,
  jetonsDepuisReponse,
  lireRetour,
  urlAutorisation,
  type Jetons,
} from '../core/auth';
import { creerClient, ErreurHa, type ClientHa } from '../core/ha';
import { ecrireReglages, lireReglages, type Reglages } from '../core/reglages';
import { diagnostiquerEchec, normaliserAdresse } from '../core/url';

/*
 * Session Home Assistant de cet appareil.
 *
 * Deux facons de s'authentifier coexistent, et ce n'est pas une hesitation :
 *
 * - Le flux OAuth2, pour les telephones de la famille. Chacun se connecte avec
 *   son compte Home Assistant, garde ses droits, et un appareil perdu se
 *   revoque seul depuis Home Assistant.
 *
 * - Un jeton de longue duree, pour une tablette murale qui doit redemarrer
 *   sans que personne ne se reconnecte. Il donne les droits du compte qui l'a
 *   cree : il faut lui dedier un compte non administrateur, ce que l'interface
 *   rappelle a l'endroit ou on le colle.
 */

const CLE_REGLAGES = 'maison.reglages';
const CLE_JETONS = 'maison.jetons';
const CLE_JETON_LONG = 'maison.jeton-long';
const CLE_ETAT = 'maison.etat-oauth';

export type EtatConnexion = 'non_configure' | 'deconnecte' | 'echange' | 'connecte';

export interface Connexion {
  reglages: Reglages;
  enregistrerReglages: (reglages: Reglages) => void;
  etat: EtatConnexion;
  /** Message a afficher sous le bouton de connexion. */
  message: string | null;
  /** true quand l'authentification se fait par jeton de longue duree. */
  jetonLong: boolean;
  client: ClientHa | null;
  connecter: () => void;
  deconnecter: () => void;
  utiliserJetonLong: (jeton: string) => void;
}

export function useConnexion(): Connexion {
  const origine = typeof window === 'undefined' ? '' : window.location.origin;
  const clientId = useMemo(
    () => (typeof window === 'undefined' ? '' : clientIdDepuis(window.location.href)),
    [],
  );

  const [reglages, setReglages] = useState<Reglages>(() =>
    lireReglages(typeof localStorage === 'undefined' ? null : localStorage.getItem(CLE_REGLAGES)),
  );
  const [jetons, setJetons] = useState<Jetons | null>(() => lireJetonsStockes());
  const [jetonLong, setJetonLong] = useState<string>(
    () => (typeof localStorage === 'undefined' ? '' : localStorage.getItem(CLE_JETON_LONG)) ?? '',
  );
  const [echange, setEchange] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const jetonsRef = useRef(jetons);
  jetonsRef.current = jetons;
  const jetonLongRef = useRef(jetonLong);
  jetonLongRef.current = jetonLong;
  const adresseRef = useRef(reglages.adresse);
  adresseRef.current = reglages.adresse;
  // Un seul rafraichissement a la fois : deux appels simultanes qui echouent
  // sur un jeton expire invalideraient le jeton de rafraichissement.
  const enCours = useRef<Promise<Jetons> | null>(null);

  const enregistrerReglages = useCallback((suivants: Reglages) => {
    setReglages(suivants);
    localStorage.setItem(CLE_REGLAGES, ecrireReglages(suivants));
  }, []);

  const oublierSession = useCallback(() => {
    localStorage.removeItem(CLE_JETONS);
    localStorage.removeItem(CLE_JETON_LONG);
    setJetons(null);
    setJetonLong('');
  }, []);

  const rafraichir = useCallback(
    async (courants: Jetons): Promise<Jetons> => {
      const reponse = await fetch(`${adresseRef.current}/auth/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: corpsRafraichissement(courants.rafraichissement, clientId),
      }).catch(() => {
        throw new ErreurHa(diagnostiquerEchec(adresseRef.current, origine));
      });

      if (!reponse.ok) {
        oublierSession();
        throw new ErreurHa('La session a expiré. Reconnectez-vous à Home Assistant.', {
          reconnexion: true,
        });
      }

      const suivants = jetonsDepuisReponse(await reponse.json(), Date.now(), courants.rafraichissement);
      if (!suivants) {
        oublierSession();
        throw new ErreurHa('Réponse d’authentification inattendue.', { reconnexion: true });
      }
      localStorage.setItem(CLE_JETONS, JSON.stringify(suivants));
      setJetons(suivants);
      return suivants;
    },
    [clientId, oublierSession, origine],
  );

  const obtenirJeton = useCallback(
    async (force = false): Promise<string> => {
      if (jetonLongRef.current) {
        // Un jeton de longue duree ne se renouvelle pas : s'il est refuse,
        // c'est qu'il a ete revoque.
        if (force) {
          throw new ErreurHa('Le jeton de longue durée a été refusé. Créez-en un nouveau.', {
            reconnexion: true,
          });
        }
        return jetonLongRef.current;
      }

      const courants = jetonsRef.current;
      if (!courants) throw new ErreurHa('Aucune session ouverte.', { reconnexion: true });
      if (!force && !doitRafraichir(courants, Date.now())) return courants.acces;

      enCours.current ??= rafraichir(courants).finally(() => {
        enCours.current = null;
      });
      return (await enCours.current).acces;
    },
    [rafraichir],
  );

  // Retour du flux OAuth : la page est rouverte avec un code a echanger.
  useEffect(() => {
    const retour = lireRetour(window.location.search);
    if (!retour) return;

    const nettoyerUrl = () =>
      window.history.replaceState(null, '', window.location.pathname + window.location.hash);

    if (retour.type === 'refus') {
      setMessage(retour.message);
      sessionStorage.removeItem(CLE_ETAT);
      nettoyerUrl();
      return;
    }

    const attendu = sessionStorage.getItem(CLE_ETAT);
    sessionStorage.removeItem(CLE_ETAT);
    if (!attendu || attendu !== retour.etat) {
      // Un code arrivant avec un `state` inconnu n'a pas ete demande depuis cet
      // appareil : on refuse de l'echanger plutot que d'ouvrir une session.
      setMessage('Connexion abandonnée : la réponse ne correspond pas à la demande.');
      nettoyerUrl();
      return;
    }

    const base = adresseRef.current;
    setEchange(true);
    nettoyerUrl();

    void (async () => {
      try {
        const reponse = await fetch(`${base}/auth/token`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: corpsEchange(retour.code, clientIdDepuis(window.location.href)),
        });
        if (!reponse.ok) {
          setMessage(`Home Assistant a refusé l’échange du code (${reponse.status}).`);
          return;
        }
        const suivants = jetonsDepuisReponse(await reponse.json(), Date.now());
        if (!suivants) {
          setMessage('Réponse d’authentification inattendue.');
          return;
        }
        localStorage.setItem(CLE_JETONS, JSON.stringify(suivants));
        setJetons(suivants);
        setMessage(null);
      } catch {
        setMessage(diagnostiquerEchec(base, window.location.origin));
      } finally {
        setEchange(false);
      }
    })();
  }, []);

  const connecter = useCallback(() => {
    const adresse = normaliserAdresse(reglages.adresse, origine);
    if (!adresse.ok) {
      setMessage(adresse.raison);
      return;
    }
    // L'adresse doit etre enregistree avant de quitter la page : au retour,
    // c'est elle qui sert a echanger le code.
    enregistrerReglages({ ...reglages, adresse: adresse.base });
    const etat = genererEtat();
    sessionStorage.setItem(CLE_ETAT, etat);
    window.location.href = urlAutorisation(adresse.base, clientId, etat);
  }, [clientId, enregistrerReglages, origine, reglages]);

  const utiliserJetonLong = useCallback((jeton: string) => {
    const propre = jeton.trim();
    if (!propre) return;
    localStorage.setItem(CLE_JETON_LONG, propre);
    localStorage.removeItem(CLE_JETONS);
    setJetonLong(propre);
    setJetons(null);
    setMessage(null);
  }, []);

  const deconnecter = useCallback(() => {
    oublierSession();
    setMessage(null);
  }, [oublierSession]);

  const client = useMemo(() => {
    if (!reglages.adresse || (!jetons && !jetonLong)) return null;
    return creerClient({ base: reglages.adresse, origine, obtenirJeton });
  }, [jetonLong, jetons, obtenirJeton, origine, reglages.adresse]);

  const etat: EtatConnexion = echange
    ? 'echange'
    : !reglages.adresse
      ? 'non_configure'
      : jetons || jetonLong
        ? 'connecte'
        : 'deconnecte';

  return {
    reglages,
    enregistrerReglages,
    etat,
    message,
    jetonLong: jetonLong !== '',
    client,
    connecter,
    deconnecter,
    utiliserJetonLong,
  };
}

function lireJetonsStockes(): Jetons | null {
  if (typeof localStorage === 'undefined') return null;
  const brut = localStorage.getItem(CLE_JETONS);
  if (!brut) return null;
  try {
    const charge: unknown = JSON.parse(brut);
    if (typeof charge !== 'object' || charge === null) return null;
    const c = charge as Record<string, unknown>;
    if (typeof c.acces !== 'string' || typeof c.rafraichissement !== 'string') return null;
    return {
      acces: c.acces,
      rafraichissement: c.rafraichissement,
      expireLe: typeof c.expireLe === 'number' ? c.expireLe : 0,
    };
  } catch {
    return null;
  }
}
