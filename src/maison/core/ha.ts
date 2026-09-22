/**
 * Client de l'API REST de Home Assistant.
 *
 * Tout passe par l'agent conversationnel (`/api/conversation/process`) plutot
 * que par une analyse des phrases cote navigateur. C'est deliberé : Home
 * Assistant connait deja les pieces, les alias et les entites exposees, et ses
 * phrases francaises sont maintenues avec lui. Reimplementer cette analyse ici
 * reviendrait a maintenir un second inventaire de la maison, qui divergerait
 * du premier des la premiere ampoule ajoutee.
 */
import { lireReponseConversation, type ReponseAssistant } from './reponse';
import { diagnostiquerEchec } from './url';

export class ErreurHa extends Error {
  /** true quand seule une reconnexion peut debloquer la situation. */
  readonly reconnexion: boolean;

  constructor(message: string, options: { reconnexion?: boolean } = {}) {
    super(message);
    this.name = 'ErreurHa';
    this.reconnexion = options.reconnexion ?? false;
  }
}

export interface OptionsClient {
  base: string;
  /** Origine de la page, pour le diagnostic des requetes bloquees. */
  origine: string;
  /** Rend un jeton d'acces valide ; `force` impose un renouvellement. */
  obtenirJeton: (force?: boolean) => Promise<string>;
  fetchImpl?: typeof fetch;
}

export interface EtatEntite {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
}

export interface ClientHa {
  /** Soumet une phrase a l'agent conversationnel. */
  envoyerPhrase(
    texte: string,
    options?: { conversationId?: string | null; agentId?: string; langue?: string },
  ): Promise<ReponseAssistant>;
  appelerService(domaine: string, service: string, donnees?: Record<string, unknown>): Promise<void>;
  etats(): Promise<EtatEntite[]>;
  /** Verifie que l'API repond et que le jeton est accepte. */
  verifier(): Promise<void>;
}

export function creerClient({ base, origine, obtenirJeton, fetchImpl }: OptionsClient): ClientHa {
  const appeler = async (
    chemin: string,
    init: RequestInit = {},
    deuxiemeEssai = false,
  ): Promise<Response> => {
    const executer = fetchImpl ?? fetch;
    const jeton = await obtenirJeton(deuxiemeEssai);
    let reponse: Response;
    try {
      reponse = await executer(`${base}${chemin}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${jeton}`,
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      });
    } catch {
      // `fetch` echoue de la meme facon pour un blocage CORS, un contenu mixte,
      // un certificat refuse ou un serveur eteint : le navigateur ne donne pas
      // la cause au script.
      throw new ErreurHa(diagnostiquerEchec(base, origine));
    }

    if (reponse.status === 401 || reponse.status === 403) {
      // Le jeton peut avoir ete revoque cote Home Assistant : un renouvellement
      // force tranche entre « expire » et « revoque ».
      if (!deuxiemeEssai) return appeler(chemin, init, true);
      throw new ErreurHa('Home Assistant a refusé l’autorisation. Reconnectez ce compte.', {
        reconnexion: true,
      });
    }

    if (reponse.status === 404 && chemin.startsWith('/api/conversation')) {
      throw new ErreurHa(
        'Cette instance Home Assistant n’expose pas l’agent conversationnel. ' +
          'Ajoutez `conversation:` et `default_config:` à `configuration.yaml`.',
      );
    }

    if (!reponse.ok) {
      const detail = await reponse.text().catch(() => '');
      throw new ErreurHa(
        `Home Assistant a répondu ${reponse.status}${detail ? ` : ${detail.slice(0, 200)}` : ''}.`,
      );
    }

    return reponse;
  };

  return {
    async envoyerPhrase(texte, options = {}) {
      const corps: Record<string, unknown> = {
        text: texte,
        language: options.langue ?? 'fr',
      };
      if (options.conversationId) corps.conversation_id = options.conversationId;
      if (options.agentId) corps.agent_id = options.agentId;

      const reponse = await appeler('/api/conversation/process', {
        method: 'POST',
        body: JSON.stringify(corps),
      });
      return lireReponseConversation(await reponse.json());
    },

    async appelerService(domaine, service, donnees = {}) {
      await appeler(`/api/services/${domaine}/${service}`, {
        method: 'POST',
        body: JSON.stringify(donnees),
      });
    },

    async etats() {
      const reponse = await appeler('/api/states');
      const charge: unknown = await reponse.json();
      return Array.isArray(charge) ? (charge as EtatEntite[]) : [];
    },

    async verifier() {
      await appeler('/api/');
    },
  };
}
