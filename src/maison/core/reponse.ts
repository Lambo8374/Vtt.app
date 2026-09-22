/**
 * Lecture de la reponse de l'agent conversationnel de Home Assistant.
 *
 * Deux des echecs possibles ne sont pas des pannes mais des defauts de
 * configuration, et ce sont les plus frequents sur une installation familiale :
 * la phrase n'est reconnue par aucune intention, ou l'appareil vise n'est pas
 * expose a l'assistant. Les distinguer evite de chercher un probleme reseau la
 * ou il faut cocher une case dans Home Assistant.
 */

export type StatutReponse = 'ok' | 'non_compris' | 'cible_inconnue' | 'erreur';

export interface ReponseAssistant {
  /** Phrase a lire et a afficher. Jamais vide. */
  texte: string;
  statut: StatutReponse;
  /** Marche a suivre quand l'echec vient de la configuration. */
  aide: string | null;
  /** A renvoyer avec la phrase suivante pour garder le fil du dialogue. */
  conversationId: string | null;
}

const AIDE_NON_COMPRIS =
  'Home Assistant n’a reconnu aucune commande dans cette phrase. Essayez une formulation plus simple ' +
  '(« allume la lumière du salon »), ou ajoutez un alias à l’appareil dans Home Assistant.';

const AIDE_CIBLE =
  'L’appareil visé n’est pas exposé à l’assistant. Dans Home Assistant : ' +
  'Paramètres → Modules complémentaires et assistants → Assistants → Exposer.';

/** Codes d'erreur renvoyes par Home Assistant quand la cible est introuvable. */
const CODES_CIBLE = new Set(['no_valid_targets', 'no_area', 'no_domain', 'no_device_class']);

export function lireReponseConversation(charge: unknown): ReponseAssistant {
  const racine = estObjet(charge) ? charge : null;
  const conversationId = typeof racine?.conversation_id === 'string' ? racine.conversation_id : null;
  const reponse = estObjet(racine?.response) ? racine.response : null;

  if (!reponse) {
    return {
      texte: 'Réponse inattendue de Home Assistant.',
      statut: 'erreur',
      aide: null,
      conversationId,
    };
  }

  const speech = estObjet(reponse.speech) ? reponse.speech : null;
  const plain = estObjet(speech?.plain) ? speech.plain : null;
  const dit = typeof plain?.speech === 'string' ? plain.speech.trim() : '';
  const type = typeof reponse.response_type === 'string' ? reponse.response_type : '';
  const code = estObjet(reponse.data) && typeof reponse.data.code === 'string' ? reponse.data.code : '';

  if (type === 'error') {
    if (code === 'no_intent_match') {
      return {
        texte: dit || 'Je n’ai pas compris.',
        statut: 'non_compris',
        aide: AIDE_NON_COMPRIS,
        conversationId,
      };
    }
    if (CODES_CIBLE.has(code)) {
      return {
        texte: dit || 'Je ne trouve pas cet appareil.',
        statut: 'cible_inconnue',
        aide: AIDE_CIBLE,
        conversationId,
      };
    }
    return {
      texte: dit || 'Home Assistant a signalé une erreur.',
      statut: 'erreur',
      aide: null,
      conversationId,
    };
  }

  // Une action reussie ne s'accompagne pas toujours d'une phrase : laisser
  // l'interface muette donnerait l'impression que rien ne s'est passe.
  return {
    texte: dit || (type === 'action_done' ? 'C’est fait.' : 'Terminé.'),
    statut: 'ok',
    aide: null,
    conversationId,
  };
}

function estObjet(valeur: unknown): valeur is Record<string, unknown> {
  return typeof valeur === 'object' && valeur !== null;
}
