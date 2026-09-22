import { describe, expect, it } from 'vitest';
import { creerClient, ErreurHa } from '../src/maison/core/ha';

const BASE = 'https://ha.exemple.fr';
const ORIGINE = 'https://lambo8374.github.io';

interface Appel {
  url: string;
  init: RequestInit;
}

/** Fabrique un client et enregistre les appels reellement emis. */
function client(reponses: (appel: Appel) => Response, options: { jeton?: () => Promise<string> } = {}) {
  const appels: Appel[] = [];
  const instance = creerClient({
    base: BASE,
    origine: ORIGINE,
    obtenirJeton: options.jeton ?? (async () => 'jeton-1'),
    fetchImpl: (async (url: string, init: RequestInit = {}) => {
      const appel = { url, init };
      appels.push(appel);
      return reponses(appel);
    }) as unknown as typeof fetch,
  });
  return { instance, appels };
}

const json = (charge: unknown, status = 200) =>
  new Response(JSON.stringify(charge), { status, headers: { 'Content-Type': 'application/json' } });

const REPONSE_OK = {
  response: {
    speech: { plain: { speech: 'Allumé' } },
    response_type: 'action_done',
    data: {},
  },
  conversation_id: 'fil-1',
};

describe('client Home Assistant', () => {
  it('envoie la phrase à l agent conversationnel, avec le jeton', async () => {
    const { instance, appels } = client(() => json(REPONSE_OK));
    const reponse = await instance.envoyerPhrase('Allume le salon', { langue: 'fr' });

    expect(reponse.texte).toBe('Allumé');
    expect(appels).toHaveLength(1);
    expect(appels[0].url).toBe(`${BASE}/api/conversation/process`);
    expect((appels[0].init.headers as Record<string, string>).Authorization).toBe('Bearer jeton-1');
    expect(JSON.parse(String(appels[0].init.body))).toEqual({ text: 'Allume le salon', language: 'fr' });
  });

  it('n envoie l identifiant de fil et l agent que s ils sont fournis', async () => {
    const { instance, appels } = client(() => json(REPONSE_OK));
    await instance.envoyerPhrase('Allume', { conversationId: 'fil-1', agentId: 'conversation.autre' });
    expect(JSON.parse(String(appels[0].init.body))).toMatchObject({
      conversation_id: 'fil-1',
      agent_id: 'conversation.autre',
    });
  });

  it('renouvelle le jeton une fois sur un refus, puis rejoue l appel', async () => {
    let demandes = 0;
    const jeton = async (force?: boolean) => {
      demandes++;
      return force ? 'jeton-2' : 'jeton-1';
    };
    const { instance, appels } = client(
      (appel) =>
        (appel.init.headers as Record<string, string>).Authorization === 'Bearer jeton-2'
          ? json(REPONSE_OK)
          : json({}, 401),
      { jeton },
    );

    await expect(instance.envoyerPhrase('Allume')).resolves.toMatchObject({ statut: 'ok' });
    expect(appels).toHaveLength(2);
    expect(demandes).toBe(2);
  });

  it('abandonne après un second refus, en demandant une reconnexion', async () => {
    const { instance, appels } = client(() => json({}, 401));
    const echec = await instance.envoyerPhrase('Allume').catch((e: unknown) => e);
    expect(echec).toBeInstanceOf(ErreurHa);
    expect((echec as ErreurHa).reconnexion).toBe(true);
    expect(appels).toHaveLength(2);
  });

  it('explique qu un 404 sur la conversation vient de la configuration', async () => {
    const { instance } = client(() => new Response('', { status: 404 }));
    await expect(instance.envoyerPhrase('Allume')).rejects.toThrow(/conversation/i);
  });

  it('traduit une requête bloquée en diagnostic exploitable', async () => {
    const instance = creerClient({
      base: BASE,
      origine: ORIGINE,
      obtenirJeton: async () => 'jeton-1',
      fetchImpl: (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch,
    });
    await expect(instance.envoyerPhrase('Allume')).rejects.toThrow(/cors_allowed_origins/);
  });

  it('appelle un service avec son domaine et ses données', async () => {
    const { instance, appels } = client(() => json({}));
    await instance.appelerService('light', 'turn_on', { entity_id: 'light.salon' });
    expect(appels[0].url).toBe(`${BASE}/api/services/light/turn_on`);
    expect(JSON.parse(String(appels[0].init.body))).toEqual({ entity_id: 'light.salon' });
  });

  it('rend une liste vide plutôt que de jeter sur des états inattendus', async () => {
    const { instance } = client(() => json({ message: 'API running.' }));
    await expect(instance.etats()).resolves.toEqual([]);
  });
});
