/**
 * Assistant vocal : une demande doit réellement partir vers Home Assistant.
 *
 * C'est le seul point qui ne se vérifie pas par un test unitaire. Entre le
 * champ de saisie et l'appel réseau, il y a le stockage local, le montage de la
 * session, la construction du client et l'en-tête d'autorisation : une erreur
 * dans n'importe lequel de ces maillons donne une application qui s'affiche
 * normalement et ne pilote rien.
 *
 * Home Assistant est simulé par interception réseau. Les en-têtes CORS y sont
 * reproduits volontairement, y compris la requête préalable `OPTIONS` : c'est
 * exactement ce qu'une vraie instance doit renvoyer, et l'oublier ici masquerait
 * le problème le plus fréquent en production.
 */
import { PHONE, URL } from './lib.mjs';

export const name = 'Assistant vocal Maison';

const HA = 'https://ha.test';
const JETON = 'jeton-de-test';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization,content-type',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS',
};

function reponseConversation(phrase) {
  return {
    response: {
      speech: { plain: { speech: phrase, extra_data: null } },
      response_type: 'action_done',
      data: { targets: [], success: [], failed: [] },
    },
    conversation_id: 'fil-e2e',
  };
}

export async function run({ browser, check }) {
  const ctx = await browser.newContext({ viewport: PHONE, locale: 'fr-FR' });
  const demandes = [];

  await ctx.route(`${HA}/**`, async (route) => {
    const requete = route.request();
    if (requete.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers: CORS });
      return;
    }
    const corps = requete.postData();
    demandes.push({
      url: requete.url(),
      autorisation: await requete.headerValue('authorization'),
      corps: corps ? JSON.parse(corps) : null,
    });
    await route.fulfill({
      status: 200,
      headers: { ...CORS, 'Content-Type': 'application/json' },
      body: JSON.stringify(reponseConversation('Lumière du salon allumée')),
    });
  });

  // L'appareil est deja relie : le flux OAuth ouvrirait la page de Home
  // Assistant, qui n'existe pas ici. Le jeton de longue duree couvre le meme
  // chemin de code cote client.
  await ctx.addInitScript(
    ([ha, jeton]) => {
      localStorage.setItem('maison.reglages', JSON.stringify({ adresse: ha, langue: 'fr', reponseVocale: false }));
      localStorage.setItem('maison.jeton-long', jeton);
      localStorage.setItem(
        'maison.raccourcis',
        JSON.stringify([{ id: 'r1', libelle: 'Bonne nuit', phrase: 'Bonne nuit', icone: '🌙' }]),
      );
    },
    [HA, JETON],
  );

  const page = await ctx.newPage();
  const erreurs = [];
  page.on('pageerror', (e) => erreurs.push(e.message));

  await page.goto(`${URL}maison/`, { waitUntil: 'networkidle' });

  check('connexion reconnue au démarrage', await page.locator('.badge--good').first().textContent(), 'Home Assistant');

  await page.getByLabel('Demande écrite').fill('Allume la lumière du salon');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await page.waitForTimeout(600);

  check('une requête est partie', demandes.length, 1);
  check('vers l’agent conversationnel', demandes[0]?.url, `${HA}/api/conversation/process`);
  check('avec le jeton en en-tête', demandes[0]?.autorisation, `Bearer ${JETON}`);
  check('avec la phrase dictée', demandes[0]?.corps?.text, 'Allume la lumière du salon');
  check('dans la langue réglée', demandes[0]?.corps?.language, 'fr');

  const derniere = page.locator('.bulle--assistant').last();
  check('la réponse est affichée', await derniere.textContent(), 'Lumière du salon allumée');

  // Le fil de conversation doit etre repris : sans lui, « et dans la cuisine ? »
  // repartirait de zero a chaque phrase.
  await page.getByLabel('Demande écrite').fill('Et dans la cuisine ?');
  await page.getByRole('button', { name: 'Envoyer' }).click();
  await page.waitForTimeout(600);
  check('le fil de conversation est repris', demandes[1]?.corps?.conversation_id, 'fil-e2e');

  // Un raccourci doit emprunter exactement le meme chemin que la voix.
  await page.getByRole('button', { name: 'Raccourcis' }).click();
  await page.getByRole('button', { name: /Bonne nuit/ }).click();
  await page.waitForTimeout(600);
  check('le raccourci envoie sa phrase', demandes[2]?.corps?.text, 'Bonne nuit');
  check('et ramène au fil de conversation', await page.locator('.maison-fil').count(), 1);

  check('aucune erreur de page', erreurs.length, 0);

  await ctx.close();
}
