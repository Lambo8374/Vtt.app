import { useCallback, useEffect, useRef, useState } from 'react';
import { newId } from '../core/id';
import { useWakeLock } from '../hooks/useWakeLock';
import { ParlerScreen } from './ecrans/ParlerScreen';
import { RaccourcisScreen } from './ecrans/RaccourcisScreen';
import { ReglagesScreen } from './ecrans/ReglagesScreen';
import { ErreurHa } from './core/ha';
import { detecterReveil, retirerAppel } from './core/phrase';
import { ecrireRaccourcis, lireRaccourcis, type Raccourci } from './core/raccourcis';
import { useConnexion } from './hooks/useConnexion';
import { useReconnaissance } from './hooks/useReconnaissance';
import { useSynthese } from './hooks/useSynthese';
import type { Echange } from './types';

type Onglet = 'parler' | 'raccourcis' | 'reglages';

const CLE_RACCOURCIS = 'maison.raccourcis';

/**
 * Delai pendant lequel la phrase suivante est prise pour une commande, sans
 * avoir a redire le mot de reveil.
 */
const ATTENTE_COMMANDE_MS = 8000;

/**
 * Au-dela, Home Assistant a de toute facon oublie le fil : reprendre le meme
 * identifiant de conversation ferait repondre a cote.
 */
const FIL_EXPIRE_MS = 5 * 60_000;

/**
 * Le fil est plafonne : une tablette murale laissee en marche des semaines
 * accumulerait sinon des milliers d'echanges en memoire.
 */
const ECHANGES_MAX = 40;

export function Maison() {
  const connexion = useConnexion();
  const { reglages, client } = connexion;
  const [onglet, setOnglet] = useState<Onglet>('parler');
  const [echanges, setEchanges] = useState<Echange[]>([]);
  const [occupe, setOccupe] = useState(false);
  const [attenteCommande, setAttenteCommande] = useState(false);
  const [raccourcis, setRaccourcis] = useState<Raccourci[]>(() =>
    lireRaccourcis(localStorage.getItem(CLE_RACCOURCIS)),
  );
  const [testEnCours, setTestEnCours] = useState(false);
  const [resultatTest, setResultatTest] = useState<string | null>(null);

  const synthese = useSynthese({ langue: reglages.langue, voixChoisie: reglages.voix });
  const ecran = useWakeLock(reglages.mainsLibres);

  const conversation = useRef<{ id: string | null; le: number }>({ id: null, le: 0 });
  const attenteJusqua = useRef(0);
  const clientRef = useRef(client);
  clientRef.current = client;
  const reglagesRef = useRef(reglages);
  reglagesRef.current = reglages;
  const parlerRef = useRef(synthese.parler);
  parlerRef.current = synthese.parler;

  const ajouter = useCallback((echange: Echange) => {
    setEchanges((precedents) => [...precedents, echange].slice(-ECHANGES_MAX));
  }, []);

  const envoyer = useCallback(
    async (texte: string) => {
      const phrase = texte.trim();
      const courant = clientRef.current;
      if (!phrase || !courant) return;

      attenteJusqua.current = 0;
      setAttenteCommande(false);
      ajouter({ id: newId(), role: 'moi', texte: phrase });
      setOccupe(true);

      const fil = conversation.current;
      const reprendreLeFil = fil.id && Date.now() - fil.le < FIL_EXPIRE_MS;

      try {
        const reponse = await courant.envoyerPhrase(phrase, {
          conversationId: reprendreLeFil ? fil.id : null,
          agentId: reglagesRef.current.agentId || undefined,
          langue: reglagesRef.current.langue,
        });
        conversation.current = { id: reponse.conversationId, le: Date.now() };
        ajouter({
          id: newId(),
          role: 'assistant',
          texte: reponse.texte,
          statut: reponse.statut,
          aide: reponse.aide,
        });
        if (reglagesRef.current.reponseVocale) parlerRef.current(reponse.texte);
      } catch (erreur) {
        const message =
          erreur instanceof ErreurHa ? erreur.message : 'Échec inattendu de l’envoi de la demande.';
        ajouter({ id: newId(), role: 'assistant', texte: message, statut: 'erreur' });
        // Une session morte ne se repare pas depuis le fil de conversation :
        // on amene directement la ou se trouve le bouton de reconnexion.
        if (erreur instanceof ErreurHa && erreur.reconnexion) setOnglet('reglages');
      } finally {
        setOccupe(false);
      }
    },
    [ajouter],
  );

  const onPhrase = useCallback(
    (texte: string) => {
      const { mainsLibres, motDeReveil } = reglagesRef.current;
      if (!mainsLibres) {
        void envoyer(retirerAppel(texte));
        return;
      }

      // Juste apres un reveil, la phrase suivante est la commande attendue.
      if (Date.now() < attenteJusqua.current) {
        void envoyer(retirerAppel(texte));
        return;
      }

      const reveil = detecterReveil(texte, motDeReveil);
      // Sans mot de reveil, la phrase appartient a la conversation de la piece,
      // pas a l'assistant : elle est ignoree sans laisser de trace.
      if (!reveil) return;

      if (reveil.commande) {
        void envoyer(reveil.commande);
        return;
      }

      attenteJusqua.current = Date.now() + ATTENTE_COMMANDE_MS;
      setAttenteCommande(true);
    },
    [envoyer],
  );

  const reconnaissance = useReconnaissance({
    langue: reglages.langue,
    continu: reglages.mainsLibres,
    gele: synthese.parle || occupe,
    onPhrase,
  });

  const { demarrer, arreter } = reconnaissance;

  // Le mode mains libres n'a pas de bouton a presser : il s'arme de lui-meme,
  // mais seulement une fois l'appareil relie a Home Assistant.
  useEffect(() => {
    if (reglages.mainsLibres && connexion.etat === 'connecte') demarrer();
    else if (!reglages.mainsLibres) arreter();
  }, [arreter, connexion.etat, demarrer, reglages.mainsLibres]);

  // L'indicateur « je vous ecoute » doit s'eteindre quand le delai passe.
  useEffect(() => {
    if (!attenteCommande) return;
    const minuterie = window.setTimeout(() => setAttenteCommande(false), ATTENTE_COMMANDE_MS);
    return () => clearTimeout(minuterie);
  }, [attenteCommande]);

  const enregistrerRaccourcis = useCallback((suivants: Raccourci[]) => {
    setRaccourcis(suivants);
    localStorage.setItem(CLE_RACCOURCIS, ecrireRaccourcis(suivants));
  }, []);

  const tester = useCallback(async () => {
    if (!clientRef.current) return;
    setTestEnCours(true);
    setResultatTest(null);
    try {
      await clientRef.current.verifier();
      setResultatTest('OK — Home Assistant répond et accepte cet appareil.');
    } catch (erreur) {
      setResultatTest(erreur instanceof ErreurHa ? erreur.message : 'Échec inattendu du test.');
    } finally {
      setTestEnCours(false);
    }
  }, []);

  const connecte = connexion.etat === 'connecte' && client !== null;

  return (
    <div className="app">
      {onglet === 'parler' && (
        <ParlerScreen
          connecte={connecte}
          echanges={echanges}
          occupe={occupe}
          reconnaissance={reconnaissance}
          mainsLibres={reglages.mainsLibres}
          motDeReveil={reglages.motDeReveil}
          attenteCommande={attenteCommande}
          ecranMaintenu={ecran.held}
          onBasculerMainsLibres={(actif) => {
            synthese.deverrouiller();
            connexion.enregistrerReglages({ ...reglages, mainsLibres: actif });
          }}
          onMicro={() => {
            synthese.deverrouiller();
            if (reconnaissance.ecoute) arreter();
            else demarrer();
          }}
          onEnvoyer={(texte) => void envoyer(texte)}
          onAllerAuxReglages={() => setOnglet('reglages')}
        />
      )}

      {onglet === 'raccourcis' && (
        <RaccourcisScreen
          raccourcis={raccourcis}
          connecte={connecte}
          occupe={occupe}
          onLancer={(phrase) => {
            synthese.deverrouiller();
            setOnglet('parler');
            void envoyer(phrase);
          }}
          onEnregistrer={enregistrerRaccourcis}
        />
      )}

      {onglet === 'reglages' && (
        <ReglagesScreen
          connexion={connexion}
          voix={synthese.voix}
          syntheseSupportee={synthese.supporte}
          onTester={() => void tester()}
          testEnCours={testEnCours}
          resultatTest={resultatTest}
        />
      )}

      <nav className="tabbar">
        <BoutonOnglet courant={onglet} valeur="parler" icone="🎙" libelle="Parler" onChoisir={setOnglet} />
        <BoutonOnglet courant={onglet} valeur="raccourcis" icone="⊞" libelle="Raccourcis" onChoisir={setOnglet} />
        <BoutonOnglet courant={onglet} valeur="reglages" icone="⚙" libelle="Réglages" onChoisir={setOnglet} />
      </nav>
    </div>
  );
}

function BoutonOnglet({
  courant,
  valeur,
  icone,
  libelle,
  onChoisir,
}: {
  courant: Onglet;
  valeur: Onglet;
  icone: string;
  libelle: string;
  onChoisir: (onglet: Onglet) => void;
}) {
  return (
    <button
      className="tabbar__item"
      aria-current={courant === valeur ? 'page' : undefined}
      onClick={() => onChoisir(valeur)}
    >
      <span className="tabbar__icon" aria-hidden="true">
        {icone}
      </span>
      {libelle}
    </button>
  );
}
