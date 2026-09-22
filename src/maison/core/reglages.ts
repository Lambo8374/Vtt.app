/**
 * Reglages de l'assistant, propres a chaque appareil.
 *
 * Ils sont relus a chaque demarrage depuis un stockage qui peut contenir
 * n'importe quoi : version precedente de l'application, JSON tronque par un
 * onglet ferme en pleine ecriture. Une lecture qui jette ferait ecran blanc au
 * lancement ; toutes les valeurs douteuses sont donc remplacees par leur
 * valeur par defaut, champ par champ.
 */

export interface Reglages {
  /** Adresse normalisee de Home Assistant, sans barre oblique finale. */
  adresse: string;
  /** Agent conversationnel vise. Vide : celui par defaut de Home Assistant. */
  agentId: string;
  langue: string;
  motDeReveil: string;
  /** Ecoute permanente, pour une tablette posee dans une piece. */
  mainsLibres: boolean;
  /** Lecture a voix haute de la reponse. */
  reponseVocale: boolean;
  /** Nom de la voix de synthese choisie. `null` : celle du systeme. */
  voix: string | null;
}

export const REGLAGES_PAR_DEFAUT: Reglages = {
  adresse: '',
  agentId: '',
  langue: 'fr',
  motDeReveil: 'maison',
  mainsLibres: false,
  reponseVocale: true,
  voix: null,
};

export function lireReglages(brut: string | null): Reglages {
  if (!brut) return { ...REGLAGES_PAR_DEFAUT };
  let charge: unknown;
  try {
    charge = JSON.parse(brut);
  } catch {
    return { ...REGLAGES_PAR_DEFAUT };
  }
  if (typeof charge !== 'object' || charge === null) return { ...REGLAGES_PAR_DEFAUT };
  const c = charge as Record<string, unknown>;

  return {
    adresse: texte(c.adresse, REGLAGES_PAR_DEFAUT.adresse).replace(/\/+$/, ''),
    agentId: texte(c.agentId, REGLAGES_PAR_DEFAUT.agentId),
    langue: texte(c.langue, REGLAGES_PAR_DEFAUT.langue) || REGLAGES_PAR_DEFAUT.langue,
    // Un mot de reveil vide declencherait l'assistant sur n'importe quel bruit
    // reconnu : on revient a la valeur par defaut plutot que de le permettre.
    motDeReveil: texte(c.motDeReveil, REGLAGES_PAR_DEFAUT.motDeReveil) || REGLAGES_PAR_DEFAUT.motDeReveil,
    mainsLibres: booleen(c.mainsLibres, REGLAGES_PAR_DEFAUT.mainsLibres),
    reponseVocale: booleen(c.reponseVocale, REGLAGES_PAR_DEFAUT.reponseVocale),
    voix: typeof c.voix === 'string' && c.voix ? c.voix : null,
  };
}

export function ecrireReglages(reglages: Reglages): string {
  return JSON.stringify(reglages);
}

function texte(valeur: unknown, defaut: string): string {
  return typeof valeur === 'string' ? valeur.trim() : defaut;
}

function booleen(valeur: unknown, defaut: boolean): boolean {
  return typeof valeur === 'boolean' ? valeur : defaut;
}
