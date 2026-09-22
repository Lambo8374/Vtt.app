import { describe, expect, it } from 'vitest';
import { lireReponseConversation } from '../src/maison/core/reponse';

const action = (speech: string) => ({
  response: {
    speech: { plain: { speech, extra_data: null } },
    response_type: 'action_done',
    data: { targets: [], success: [], failed: [] },
  },
  conversation_id: 'fil-1',
});

const erreur = (code: string, speech = '') => ({
  response: {
    speech: { plain: { speech, extra_data: null } },
    response_type: 'error',
    data: { code },
  },
  conversation_id: null,
});

describe('réponse de l agent conversationnel', () => {
  it('rend la phrase et l identifiant du fil', () => {
    const reponse = lireReponseConversation(action('Allumé'));
    expect(reponse).toMatchObject({ texte: 'Allumé', statut: 'ok', conversationId: 'fil-1' });
  });

  it('ne reste pas muette quand l action réussit sans phrase', () => {
    expect(lireReponseConversation(action('')).texte).toBe('C’est fait.');
  });

  it('distingue une phrase non comprise', () => {
    const reponse = lireReponseConversation(erreur('no_intent_match', 'Désolé, je n’ai pas compris'));
    expect(reponse.statut).toBe('non_compris');
    expect(reponse.aide).toContain('alias');
  });

  it('distingue un appareil non exposé à l assistant', () => {
    const reponse = lireReponseConversation(erreur('no_valid_targets'));
    expect(reponse.statut).toBe('cible_inconnue');
    expect(reponse.aide).toContain('Exposer');
  });

  it('range les autres codes d erreur à part, sans aide inventée', () => {
    const reponse = lireReponseConversation(erreur('failed_to_handle'));
    expect(reponse.statut).toBe('erreur');
    expect(reponse.aide).toBeNull();
  });

  it('survit à une charge inattendue', () => {
    for (const charge of [null, 42, {}, { response: 'texte' }, { response: {} }]) {
      const reponse = lireReponseConversation(charge);
      expect(reponse.texte).not.toBe('');
      expect(['ok', 'erreur']).toContain(reponse.statut);
    }
  });
});
