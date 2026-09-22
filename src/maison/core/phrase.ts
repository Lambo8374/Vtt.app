/**
 * Detection du mot de reveil et nettoyage des phrases dictees.
 *
 * La reconnaissance vocale rend un texte ponctue et accentue, jamais deux fois
 * le meme pour une phrase identique : « OK Maison, allume... », « Ok, maison
 * allume... ». La comparaison se fait donc sur une forme normalisee, mais la
 * commande transmise a Home Assistant garde le texte d'origine : ses accents
 * et sa ponctuation aident sa reconnaissance d'intentions.
 */

/** Mots d'appel toleres devant le mot de reveil, sans qu'il faille les dicter. */
const PREFIXES = new Set(['ok', 'okay', 'hey', 'he', 'eh', 'dis', 'salut', 'bonjour']);

/** Abaisse la casse, retire accents et ponctuation, ecrase les espaces. */
export function normaliser(texte: string): string {
  return texte
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Decoupe en mots, en conservant le texte d'origine de chacun. */
function mots(texte: string): { origine: string; normalise: string }[] {
  return texte
    .split(/\s+/)
    .map((origine) => ({ origine, normalise: normaliser(origine) }))
    .filter((m) => m.normalise !== '');
}

export interface Reveil {
  /** Commande restante, telle que dictee. Vide si seul le mot de reveil a ete dit. */
  commande: string;
}

/**
 * Cherche le mot de reveil et renvoie ce qui le suit.
 *
 * Renvoie `null` si le mot de reveil est absent : en mode mains libres, la
 * phrase est alors ignoree sans rien envoyer a Home Assistant.
 *
 * Le mot de reveil peut compter plusieurs mots (« ok maison »). Il est cherche
 * n'importe ou dans la phrase, et non seulement au debut : la reconnaissance
 * rend souvent un debut de phrase parasite (« euh », « alors ») avant lui.
 */
export function detecterReveil(texte: string, motDeReveil: string): Reveil | null {
  const cible = mots(motDeReveil).map((m) => m.normalise);
  if (cible.length === 0) return { commande: texte.trim() };

  const dits = mots(texte);
  for (let i = 0; i + cible.length <= dits.length; i++) {
    const correspond = cible.every((mot, j) => dits[i + j].normalise === mot);
    if (!correspond) continue;
    // Tout ce qui precede le mot de reveil est jete : un « ok » ou un « euh »
    // en tete n'a donc pas besoin d'etre traite a part.
    const suite = dits.slice(i + cible.length);
    return { commande: suite.map((m) => m.origine).join(' ').replace(/^[\s,.;:!?]+/, '').trim() };
  }
  return null;
}

/**
 * Retire un mot d'appel isole en tete de phrase.
 *
 * Utile apres un reveil : la phrase suivante commence souvent par « alors »
 * ou par le mot d'appel repete, que Home Assistant ne sait pas ignorer.
 */
export function retirerAppel(texte: string): string {
  const dits = mots(texte);
  let debut = 0;
  while (debut < dits.length && PREFIXES.has(dits[debut].normalise)) debut++;
  if (debut === 0) return texte.trim();
  return dits
    .slice(debut)
    .map((m) => m.origine)
    .join(' ')
    .replace(/^[\s,.;:!?]+/, '')
    .trim();
}
