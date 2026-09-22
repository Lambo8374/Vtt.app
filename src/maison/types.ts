import type { StatutReponse } from './core/reponse';

/** Une ligne du fil de conversation. */
export interface Echange {
  id: string;
  role: 'moi' | 'assistant';
  texte: string;
  /** Renseigne pour les reponses de l'assistant. */
  statut?: StatutReponse;
  /** Marche a suivre quand l'echec vient de la configuration de Home Assistant. */
  aide?: string | null;
}
