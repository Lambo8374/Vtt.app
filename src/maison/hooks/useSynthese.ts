import { useCallback, useEffect, useRef, useState } from 'react';

/*
 * Lecture a voix haute de la reponse de Home Assistant.
 *
 * La liste des voix n'est pas disponible au premier rendu : les systemes la
 * chargent en differe et previennent par `voiceschanged`. Choisir la voix tout
 * de suite donnerait la voix anglaise par defaut, qui lit le francais de facon
 * incomprehensible.
 *
 * Sur iOS, la synthese reste muette tant qu'elle n'a pas ete declenchee une
 * premiere fois par un geste de l'utilisateur. Le premier appui sur le bouton
 * du micro fait donc office de deverrouillage.
 */

export interface EtatSynthese {
  supporte: boolean;
  /** Voix disponibles pour la langue demandee. */
  voix: SpeechSynthesisVoice[];
  parle: boolean;
  parler: (texte: string) => void;
  couper: () => void;
  /** A appeler depuis un geste de l'utilisateur, pour debloquer iOS. */
  deverrouiller: () => void;
}

export function useSynthese(options: { langue: string; voixChoisie: string | null }): EtatSynthese {
  const { langue, voixChoisie } = options;
  const supporte = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const [toutes, setToutes] = useState<SpeechSynthesisVoice[]>([]);
  const [parle, setParle] = useState(false);
  const deverrouille = useRef(false);

  const deverrouiller = useCallback(() => {
    if (!supporte || deverrouille.current) return;
    // Un enonce muet suffit a lever le verrou ; il doit partir depuis le geste
    // lui-meme, pas depuis la reponse asynchrone de Home Assistant.
    const silence = new SpeechSynthesisUtterance(' ');
    silence.volume = 0;
    window.speechSynthesis.speak(silence);
    deverrouille.current = true;
  }, [supporte]);

  useEffect(() => {
    if (!supporte) return;
    const relire = () => setToutes(window.speechSynthesis.getVoices());
    relire();
    window.speechSynthesis.addEventListener('voiceschanged', relire);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', relire);
  }, [supporte]);

  const prefixe = langue.split('-')[0].toLowerCase();
  const voix = toutes.filter((v) => v.lang.toLowerCase().startsWith(prefixe));

  const couper = useCallback(() => {
    if (!supporte) return;
    window.speechSynthesis.cancel();
    setParle(false);
  }, [supporte]);

  const parler = useCallback(
    (texte: string) => {
      if (!supporte || !texte.trim()) return;
      // Une phrase deja en cours serait mise en file d'attente : on la coupe,
      // la reponse la plus recente etant la seule qui ait encore du sens.
      window.speechSynthesis.cancel();

      const enonce = new SpeechSynthesisUtterance(texte);
      enonce.lang = langue;
      const choisie =
        (voixChoisie && toutes.find((v) => v.name === voixChoisie)) ||
        toutes.find((v) => v.lang.toLowerCase().startsWith(prefixe)) ||
        null;
      if (choisie) enonce.voice = choisie;
      enonce.onend = () => setParle(false);
      enonce.onerror = () => setParle(false);

      setParle(true);
      window.speechSynthesis.speak(enonce);
      deverrouille.current = true;
    },
    [langue, prefixe, supporte, toutes, voixChoisie],
  );

  useEffect(() => () => {
    if (supporte) window.speechSynthesis.cancel();
  }, [supporte]);

  return { supporte, voix, parle, parler, couper, deverrouiller };
}
