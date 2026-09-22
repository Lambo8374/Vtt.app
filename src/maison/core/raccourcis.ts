/**
 * Raccourcis : des phrases toutes faites, declenchees d'un doigt.
 *
 * Ils ne doublent pas la commande vocale, ils la remplacent quand elle ne
 * passe pas : une piece bruyante, un enfant que la reconnaissance comprend mal,
 * un telephone dont le micro est refuse. Chaque raccourci est une phrase
 * envoyee au meme agent conversationnel — il n'y a donc rien a configurer de
 * plus que dans Home Assistant, et aucune liste d'entites a tenir a jour ici.
 */
import { newId } from '../../core/id';

export interface Raccourci {
  id: string;
  libelle: string;
  /** Phrase transmise telle quelle a Home Assistant. */
  phrase: string;
  /** Un caractere affiche en grand sur la tuile. */
  icone: string;
}

/**
 * Exemples livres au premier lancement.
 *
 * Ils ne marcheront pas tels quels : ils nomment des pieces et des appareils
 * qui n'existent que dans l'installation de chacun. C'est assume — une tuile
 * qui repond « je ne trouve pas cet appareil » montre ou la modifier, la ou une
 * grille vide ne montre rien du tout.
 */
export const RACCOURCIS_PAR_DEFAUT: Omit<Raccourci, 'id'>[] = [
  { libelle: 'Lumière du salon', phrase: 'Allume la lumière du salon', icone: '💡' },
  { libelle: 'Tout éteindre', phrase: 'Éteins toutes les lumières', icone: '🌙' },
  { libelle: 'Volets', phrase: 'Ferme les volets', icone: '🪟' },
  { libelle: 'Température', phrase: 'Quelle température fait-il dans le salon ?', icone: '🌡️' },
];

export function raccourcisParDefaut(): Raccourci[] {
  return RACCOURCIS_PAR_DEFAUT.map((r) => ({ ...r, id: newId() }));
}

export function lireRaccourcis(brut: string | null): Raccourci[] {
  if (brut === null) return raccourcisParDefaut();
  let charge: unknown;
  try {
    charge = JSON.parse(brut);
  } catch {
    return raccourcisParDefaut();
  }
  if (!Array.isArray(charge)) return raccourcisParDefaut();

  // Une liste vidée volontairement doit le rester : on ne reinjecte pas les
  // exemples, qui reviendraient a chaque ouverture.
  return charge.flatMap((element): Raccourci[] => {
    if (typeof element !== 'object' || element === null) return [];
    const e = element as Record<string, unknown>;
    const phrase = typeof e.phrase === 'string' ? e.phrase.trim() : '';
    if (!phrase) return [];
    const libelle = typeof e.libelle === 'string' && e.libelle.trim() ? e.libelle.trim() : phrase;
    return [
      {
        id: typeof e.id === 'string' && e.id ? e.id : newId(),
        libelle,
        phrase,
        icone: typeof e.icone === 'string' && e.icone ? e.icone.slice(0, 4) : '▶',
      },
    ];
  });
}

export function ecrireRaccourcis(raccourcis: Raccourci[]): string {
  return JSON.stringify(raccourcis);
}
