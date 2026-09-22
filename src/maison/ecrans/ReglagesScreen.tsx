import { useMemo, useState } from 'react';
import type { Connexion } from '../hooks/useConnexion';
import { normaliserAdresse } from '../core/url';

/*
 * Reglages, et surtout : ce que l'application fait reellement.
 *
 * Trois choses doivent etre dites ici plutot que decouvertes plus tard — la
 * transcription passe par un service distant, un jeton de longue duree donne
 * les droits du compte qui l'a cree, et rien de tout cela ne fonctionne si
 * Home Assistant n'autorise pas l'origine de cette page.
 */

export interface ReglagesProps {
  connexion: Connexion;
  voix: SpeechSynthesisVoice[];
  syntheseSupportee: boolean;
  onTester: () => void;
  testEnCours: boolean;
  resultatTest: string | null;
}

export function ReglagesScreen({
  connexion,
  voix,
  syntheseSupportee,
  onTester,
  testEnCours,
  resultatTest,
}: ReglagesProps) {
  const { reglages, enregistrerReglages } = connexion;
  const [adresse, setAdresse] = useState(reglages.adresse);
  const [jetonLong, setJetonLong] = useState('');
  const origine = typeof window === 'undefined' ? '' : window.location.origin;

  const verdict = useMemo(
    () => (adresse.trim() ? normaliserAdresse(adresse, origine) : null),
    [adresse, origine],
  );

  const appliquerAdresse = () => {
    if (!verdict?.ok) return;
    enregistrerReglages({ ...reglages, adresse: verdict.base });
  };

  return (
    <div className="app__body">
      <section className="panel">
        <h2 className="panel__title">Home Assistant</h2>

        <label className="field">
          <span>Adresse</span>
          <input
            type="text"
            value={adresse}
            onChange={(e) => setAdresse(e.target.value)}
            onBlur={appliquerAdresse}
            placeholder="https://maison.exemple.fr"
            inputMode="url"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
          />
          {verdict && !verdict.ok && <span className="field__hint champ--erreur">{verdict.raison}</span>}
          {verdict?.ok && verdict.avertissement && (
            <span className="field__hint champ--alerte">{verdict.avertissement}</span>
          )}
          {verdict?.ok && !verdict.avertissement && <span className="field__hint">Enregistrée : {verdict.base}</span>}
        </label>

        {connexion.etat === 'connecte' ? (
          <>
            <p className="field__hint">
              {connexion.jetonLong
                ? 'Connecté par jeton de longue durée.'
                : 'Connecté avec un compte Home Assistant.'}
            </p>
            <div className="row">
              <button className="btn btn--small" onClick={onTester} disabled={testEnCours}>
                {testEnCours ? 'Test en cours…' : 'Tester la connexion'}
              </button>
              <button className="btn btn--small btn--ghost" onClick={connexion.deconnecter}>
                Déconnecter cet appareil
              </button>
            </div>
          </>
        ) : (
          <button
            className="btn btn--primary"
            onClick={() => {
              appliquerAdresse();
              connexion.connecter();
            }}
            disabled={!verdict?.ok || connexion.etat === 'echange'}
          >
            {connexion.etat === 'echange' ? 'Connexion…' : 'Se connecter à Home Assistant'}
          </button>
        )}

        {connexion.message && <div className="notice notice--error">{connexion.message}</div>}
        {resultatTest && (
          <div className={`notice ${resultatTest.startsWith('OK') ? 'notice--info' : 'notice--error'}`}>
            {resultatTest}
          </div>
        )}

        <p className="field__hint">
          La connexion ouvre la page de Home Assistant : chaque membre de la famille s’y identifie
          avec son propre compte et garde ses propres droits. Un appareil perdu se révoque depuis
          Home Assistant, dans le profil du compte concerné, sans toucher aux autres.
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Voix</h2>

        <label className="switch">
          <input
            type="checkbox"
            checked={reglages.reponseVocale}
            onChange={(e) => enregistrerReglages({ ...reglages, reponseVocale: e.target.checked })}
          />
          <span>
            <span className="switch__label">Lire la réponse à voix haute</span>
            <span className="switch__hint">
              L’écoute est suspendue pendant la lecture, sinon l’assistant se prendrait lui-même pour
              une nouvelle commande.
            </span>
          </span>
        </label>

        {syntheseSupportee && voix.length > 0 && (
          <label className="field">
            <span>Voix</span>
            <select
              value={reglages.voix ?? ''}
              onChange={(e) => enregistrerReglages({ ...reglages, voix: e.target.value || null })}
            >
              <option value="">Voix du système</option>
              {voix.map((v) => (
                <option key={v.name} value={v.name}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="field">
          <span>Mot de réveil (mode mains libres)</span>
          <input
            type="text"
            value={reglages.motDeReveil}
            onChange={(e) => enregistrerReglages({ ...reglages, motDeReveil: e.target.value })}
            placeholder="maison"
          />
          <span className="field__hint">
            Deux ou trois syllabes bien distinctes fonctionnent mieux qu’un mot court. Il est cherché
            n’importe où dans la phrase : « ok maison, allume le salon » marche aussi.
          </span>
        </label>
      </section>

      <section className="panel">
        <h2 className="panel__title">Ce que cette application transmet</h2>
        <p className="field__hint">
          La transcription de la voix est faite par le navigateur. Sur Chrome, l’audio est envoyé aux
          serveurs de Google : c’est le fonctionnement de la reconnaissance vocale du navigateur, et
          rien dans cette application ne peut le changer. Le texte obtenu, lui, ne va qu’à votre
          Home Assistant. Pour une chaîne entièrement locale, il faut passer par l’assistant vocal
          de Home Assistant lui-même (Whisper et Piper) ou par un boîtier dédié.
        </p>
      </section>

      <section className="panel">
        <h2 className="panel__title">Réglages avancés</h2>

        <label className="field">
          <span>Agent conversationnel</span>
          <input
            type="text"
            value={reglages.agentId}
            onChange={(e) => enregistrerReglages({ ...reglages, agentId: e.target.value.trim() })}
            placeholder="conversation.home_assistant"
            autoCapitalize="none"
            spellCheck={false}
          />
          <span className="field__hint">
            Vide : l’agent par défaut de Home Assistant. À renseigner seulement si vous avez ajouté
            un agent (un modèle de langage, par exemple) et voulez que la famille lui parle.
          </span>
        </label>

        <label className="field">
          <span>Langue</span>
          <input
            type="text"
            value={reglages.langue}
            onChange={(e) => enregistrerReglages({ ...reglages, langue: e.target.value.trim() || 'fr' })}
            placeholder="fr"
            autoCapitalize="none"
            spellCheck={false}
          />
        </label>

        <details className="repliable">
          <summary>Tablette murale : jeton de longue durée</summary>
          <p className="field__hint">
            Une tablette fixée au mur doit repartir après une coupure sans que personne ne se
            reconnecte. Un jeton de longue durée le permet, mais il donne <strong>tous les droits du
            compte qui l’a créé</strong> et ne peut pas être limité à cet appareil : créez-lui un
            compte Home Assistant dédié, <strong>non administrateur</strong>, et n’exposez à
            l’assistant que ce que la tablette doit piloter. Ne mettez jamais ce jeton sur un
            téléphone qui sort de la maison.
          </p>
          <label className="field">
            <span>Jeton</span>
            <input
              type="text"
              value={jetonLong}
              onChange={(e) => setJetonLong(e.target.value)}
              placeholder="eyJhbGciOi…"
              autoCapitalize="none"
              spellCheck={false}
            />
          </label>
          <button
            className="btn btn--small"
            disabled={!jetonLong.trim() || !verdict?.ok}
            onClick={() => {
              appliquerAdresse();
              connexion.utiliserJetonLong(jetonLong);
              setJetonLong('');
            }}
          >
            Utiliser ce jeton
          </button>
        </details>

        <details className="repliable">
          <summary>Home Assistant refuse les requêtes</summary>
          <p className="field__hint">
            Une page servie depuis une autre adresse que Home Assistant doit être autorisée
            explicitement. Ajoutez ceci à <code>configuration.yaml</code>, puis redémarrez Home
            Assistant :
          </p>
          <pre className="extrait">{`http:\n  cors_allowed_origins:\n    - ${origine}`}</pre>
          <p className="field__hint">
            Cette étape disparaît si vous servez l’application depuis Home Assistant lui-même
            (dossier <code>www</code> de la configuration) : l’origine est alors la même.
          </p>
        </details>
      </section>
    </div>
  );
}
