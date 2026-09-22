import { useEffect, useRef, useState } from 'react';
import type { EtatReconnaissance } from '../hooks/useReconnaissance';
import type { Echange } from '../types';

/*
 * Ecran principal : on parle, Home Assistant repond.
 *
 * La saisie ecrite n'est pas un repli de second ordre. La reconnaissance
 * vocale manque sur Firefox, se fait refuser le micro, ou ne comprend pas une
 * voix d'enfant : sans champ de saisie, l'application serait inutilisable pour
 * une partie de la famille. Il est donc toujours visible.
 */

export interface ParlerProps {
  connecte: boolean;
  echanges: Echange[];
  occupe: boolean;
  reconnaissance: EtatReconnaissance;
  mainsLibres: boolean;
  motDeReveil: string;
  /** Ecoute la commande sans exiger le mot de reveil, juste apres un reveil. */
  attenteCommande: boolean;
  ecranMaintenu: boolean;
  onBasculerMainsLibres: (actif: boolean) => void;
  onMicro: () => void;
  onEnvoyer: (texte: string) => void;
  onAllerAuxReglages: () => void;
}

export function ParlerScreen({
  connecte,
  echanges,
  occupe,
  reconnaissance,
  mainsLibres,
  motDeReveil,
  attenteCommande,
  ecranMaintenu,
  onBasculerMainsLibres,
  onMicro,
  onEnvoyer,
  onAllerAuxReglages,
}: ParlerProps) {
  const [saisie, setSaisie] = useState('');
  const fil = useRef<HTMLDivElement | null>(null);

  // Le dernier echange doit rester visible sans que personne n'ait a faire
  // defiler : sur une tablette murale, personne ne touche l'ecran.
  useEffect(() => {
    fil.current?.scrollTo({ top: fil.current.scrollHeight, behavior: 'smooth' });
  }, [echanges, reconnaissance.partiel, occupe]);

  const envoyer = () => {
    const texte = saisie.trim();
    if (!texte || !connecte) return;
    setSaisie('');
    onEnvoyer(texte);
  };

  return (
    <>
      <header className="maison-entete">
        <div className="row">
          <span className={`badge ${connecte ? 'badge--good' : 'badge--bad'}`}>
            <span className="badge__dot" aria-hidden="true" />
            {connecte ? 'Home Assistant' : 'Non connecté'}
          </span>
          {reconnaissance.ecoute && (
            <span className="badge badge--good">
              <span className="badge__dot" aria-hidden="true" />
              {attenteCommande ? 'Je vous écoute' : mainsLibres ? `Dites « ${motDeReveil} »` : 'Parlez'}
            </span>
          )}
          {mainsLibres && (
            <span className={`badge ${ecranMaintenu ? 'badge--good' : 'badge--warn'}`}>
              <span className="badge__dot" aria-hidden="true" />
              {ecranMaintenu ? 'Écran maintenu' : 'Écran non maintenu'}
            </span>
          )}
        </div>
      </header>

      <div className="app__body maison-fil" ref={fil}>
        {!connecte && (
          <div className="notice notice--warn">
            Cet appareil n’est pas encore relié à Home Assistant.{' '}
            <button className="btn btn--small btn--ghost" onClick={onAllerAuxReglages}>
              Ouvrir les réglages
            </button>
          </div>
        )}

        {reconnaissance.indisponible && (
          <div className="notice notice--info">{reconnaissance.indisponible}</div>
        )}

        {reconnaissance.erreur && <div className="notice notice--error">{reconnaissance.erreur}</div>}

        {connecte && echanges.length === 0 && (
          <p className="empty">
            Appuyez sur le micro et dites par exemple
            <br />« allume la lumière du salon ».
          </p>
        )}

        {echanges.map((echange) => (
          <article
            key={echange.id}
            className={`bulle bulle--${echange.role} ${
              echange.statut && echange.statut !== 'ok' ? 'bulle--probleme' : ''
            }`}
          >
            <p className="bulle__texte">{echange.texte}</p>
            {echange.aide && <p className="bulle__aide">{echange.aide}</p>}
          </article>
        ))}

        {reconnaissance.partiel && (
          <article className="bulle bulle--moi bulle--partiel">
            <p className="bulle__texte">{reconnaissance.partiel}</p>
          </article>
        )}

        {occupe && (
          <article className="bulle bulle--assistant bulle--partiel">
            <p className="bulle__texte">…</p>
          </article>
        )}
      </div>

      <div className="maison-commande">
        <button
          type="button"
          className={`micro ${reconnaissance.ecoute ? 'micro--actif' : ''}`}
          onClick={onMicro}
          disabled={!connecte || Boolean(reconnaissance.indisponible)}
          aria-pressed={reconnaissance.ecoute}
          aria-label={reconnaissance.ecoute ? 'Arrêter l’écoute' : 'Parler'}
        >
          <span aria-hidden="true">{reconnaissance.ecoute ? '■' : '🎙'}</span>
        </button>

        <label className="switch maison-mains-libres">
          <input
            type="checkbox"
            checked={mainsLibres}
            onChange={(e) => onBasculerMainsLibres(e.target.checked)}
            disabled={Boolean(reconnaissance.indisponible)}
          />
          <span>
            <span className="switch__label">Mains libres</span>
            <span className="switch__hint">
              Écoute permanente : dites « {motDeReveil} » puis votre demande. L’écran reste allumé et
              le micro est ouvert en continu.
            </span>
          </span>
        </label>

        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            envoyer();
          }}
        >
          <input
            type="text"
            value={saisie}
            onChange={(e) => setSaisie(e.target.value)}
            placeholder="… ou écrivez votre demande"
            aria-label="Demande écrite"
            enterKeyHint="send"
          />
          <button type="submit" className="btn btn--primary btn--small" disabled={!connecte || !saisie.trim()}>
            Envoyer
          </button>
        </form>
      </div>
    </>
  );
}
