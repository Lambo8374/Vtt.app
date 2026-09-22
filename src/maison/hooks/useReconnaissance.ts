import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * Reconnaissance vocale du navigateur (Web Speech API).
 *
 * Deux choses la rendent plus delicate qu'il n'y parait :
 *
 * 1. Le moteur s'arrete tout seul. Apres quelques secondes de silence, il
 *    declenche `onend` meme en mode continu. Une ecoute permanente n'est donc
 *    pas un reglage, c'est une boucle de relance — avec le garde-fou qui va
 *    avec, sans quoi un micro refuse relance a l'infini.
 *
 * 2. Il s'entend parler. Si la synthese vocale repond pendant que le moteur
 *    ecoute, la reponse est transcrite et renvoyee a Home Assistant comme une
 *    nouvelle commande. L'ecoute est donc gelee pendant que l'assistant parle.
 *
 * A savoir, et dit tel quel dans l'interface : sur Chrome, l'audio est envoye
 * aux serveurs de Google pour y etre transcrit. Rien ici ne peut y changer
 * quoi que ce soit ; le seul choix honnete est de le dire.
 */

interface Alternative {
  transcript: string;
}

interface ResultatReconnaissance extends ArrayLike<Alternative> {
  isFinal: boolean;
}

interface EvenementResultat {
  resultIndex: number;
  results: ArrayLike<ResultatReconnaissance>;
}

interface EvenementErreur {
  error: string;
}

interface Moteur {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  abort(): void;
  onstart: (() => void) | null;
  onresult: ((e: EvenementResultat) => void) | null;
  onerror: ((e: EvenementErreur) => void) | null;
  onend: (() => void) | null;
}

type ConstructeurMoteur = new () => Moteur;

function constructeur(): ConstructeurMoteur | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: ConstructeurMoteur;
    webkitSpeechRecognition?: ConstructeurMoteur;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Erreurs sur lesquelles relancer ne sert a rien : l'ecoute s'arrete. */
const FATALES: Record<string, string> = {
  'not-allowed': 'Le micro est refusé pour ce site. Autorisez-le dans les réglages du navigateur, puis rouvrez l’application.',
  'service-not-allowed': 'La reconnaissance vocale est désactivée sur cet appareil.',
  'audio-capture': 'Aucun micro accessible sur cet appareil.',
};

/** Relance apres une fin normale : assez court pour ne pas manquer une phrase. */
const RELANCE_MS = 400;

/** Relance apres une erreur reseau : inutile de marteler un service injoignable. */
const RELANCE_ERREUR_MS = 3000;

/** Au-dela, c'est une panne et non un alea : on arrete et on le dit. */
const ECHECS_MAX = 5;

export interface EtatReconnaissance {
  supporte: boolean;
  /** Raison pour laquelle la dictee est indisponible sur cet appareil. */
  indisponible: string | null;
  ecoute: boolean;
  /** Transcription en cours, affichee pendant que la personne parle. */
  partiel: string;
  erreur: string | null;
  demarrer: () => void;
  arreter: () => void;
}

export function useReconnaissance(options: {
  langue: string;
  /** Ecoute permanente avec relance automatique. */
  continu: boolean;
  /** Gele l'ecoute — typiquement pendant que l'assistant parle. */
  gele: boolean;
  onPhrase: (texte: string) => void;
}): EtatReconnaissance {
  const { langue, continu, gele, onPhrase } = options;

  const [ecoute, setEcoute] = useState(false);
  const [partiel, setPartiel] = useState('');
  const [erreur, setErreur] = useState<string | null>(null);

  const moteur = useRef<Moteur | null>(null);
  const voulu = useRef(false);
  const echecs = useRef(0);
  const minuterie = useRef<number | null>(null);
  // Lus depuis les gestionnaires d'evenements, qui survivent au rendu courant.
  const onPhraseRef = useRef(onPhrase);
  onPhraseRef.current = onPhrase;
  const continuRef = useRef(continu);
  continuRef.current = continu;
  const geleRef = useRef(gele);
  geleRef.current = gele;
  const langueRef = useRef(langue);
  langueRef.current = langue;
  const lancerRef = useRef<(() => void) | null>(null);

  const supporte = constructeur() !== null;
  const indisponible = !supporte
    ? 'Ce navigateur ne sait pas transcrire la voix. Chrome ou Edge le savent ; Firefox non. La saisie écrite reste disponible.'
    : typeof window !== 'undefined' && !window.isSecureContext
      ? 'Le micro exige une page sécurisée (HTTPS). La saisie écrite reste disponible.'
      : null;

  const annulerRelance = useCallback(() => {
    if (minuterie.current != null) {
      clearTimeout(minuterie.current);
      minuterie.current = null;
    }
  }, []);

  const planifier = useCallback(
    (delai: number) => {
      annulerRelance();
      minuterie.current = window.setTimeout(() => {
        minuterie.current = null;
        lancerRef.current?.();
      }, delai);
    },
    [annulerRelance],
  );

  const lancer = useCallback(() => {
    if (moteur.current || !voulu.current || geleRef.current) return;
    const Moteur = constructeur();
    if (!Moteur) return;

    const m = new Moteur();
    m.lang = langueRef.current;
    m.continuous = continuRef.current;
    m.interimResults = true;
    m.maxAlternatives = 1;

    m.onstart = () => {
      setEcoute(true);
      setErreur(null);
    };

    m.onresult = (e) => {
      echecs.current = 0;
      let encours = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const resultat = e.results[i];
        const texte = resultat[0]?.transcript ?? '';
        if (resultat.isFinal) {
          const phrase = texte.trim();
          if (phrase) onPhraseRef.current(phrase);
        } else {
          encours += texte;
        }
      }
      setPartiel(encours.trim());
    };

    m.onerror = (e) => {
      const fatale = FATALES[e.error];
      if (fatale) {
        voulu.current = false;
        annulerRelance();
        setErreur(fatale);
        return;
      }
      // `no-speech` et `aborted` sont la respiration normale du moteur : la
      // relance est geree par `onend`, sans rien afficher.
      if (e.error === 'network') {
        echecs.current++;
        setErreur('Transcription indisponible : le service de reconnaissance n’est pas joignable.');
      }
    };

    m.onend = () => {
      moteur.current = null;
      setEcoute(false);
      setPartiel('');
      if (!voulu.current) return;
      if (!continuRef.current) {
        // Appui sur le bouton : une phrase, puis on rend la main.
        voulu.current = false;
        return;
      }
      if (echecs.current >= ECHECS_MAX) {
        voulu.current = false;
        setErreur('Écoute interrompue : la reconnaissance vocale échoue de façon répétée.');
        return;
      }
      if (!geleRef.current) planifier(echecs.current > 0 ? RELANCE_ERREUR_MS : RELANCE_MS);
    };

    try {
      m.start();
      moteur.current = m;
    } catch {
      // `start` jette si le moteur tourne deja : la relance suivante suffira.
      moteur.current = null;
    }
  }, [annulerRelance, planifier]);

  lancerRef.current = lancer;

  const demarrer = useCallback(() => {
    if (!supporte || indisponible) return;
    echecs.current = 0;
    voulu.current = true;
    setErreur(null);
    lancer();
  }, [indisponible, lancer, supporte]);

  const arreter = useCallback(() => {
    voulu.current = false;
    annulerRelance();
    moteur.current?.abort();
    moteur.current = null;
    setEcoute(false);
    setPartiel('');
  }, [annulerRelance]);

  // Gel pendant que l'assistant parle, reprise ensuite.
  useEffect(() => {
    if (gele) {
      annulerRelance();
      moteur.current?.abort();
      moteur.current = null;
      setEcoute(false);
      setPartiel('');
    } else if (voulu.current && continuRef.current) {
      planifier(RELANCE_MS);
    }
  }, [annulerRelance, gele, planifier]);

  // Un changement de mode ou de langue ne prend effet qu'au prochain demarrage
  // du moteur : on le relance pour ne pas laisser une ecoute dans l'ancien mode.
  useEffect(() => {
    if (!voulu.current) return;
    moteur.current?.abort();
    moteur.current = null;
    planifier(RELANCE_MS);
  }, [continu, langue, planifier]);

  useEffect(
    () => () => {
      voulu.current = false;
      if (minuterie.current != null) clearTimeout(minuterie.current);
      moteur.current?.abort();
      moteur.current = null;
    },
    [],
  );

  return { supporte, indisponible, ecoute, partiel, erreur, demarrer, arreter };
}
