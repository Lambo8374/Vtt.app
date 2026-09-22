import { useState } from 'react';
import { newId } from '../../core/id';
import type { Raccourci } from '../core/raccourcis';

/*
 * Grille de phrases toutes faites.
 *
 * Chaque tuile envoie sa phrase a l'agent conversationnel, exactement comme la
 * voix. Rien n'est cable sur une entite : une installation qui change de
 * lampes n'a rien a modifier ici tant que les noms restent les memes dans
 * Home Assistant.
 */

export interface RaccourcisProps {
  raccourcis: Raccourci[];
  connecte: boolean;
  occupe: boolean;
  onLancer: (phrase: string) => void;
  onEnregistrer: (raccourcis: Raccourci[]) => void;
}

export function RaccourcisScreen({
  raccourcis,
  connecte,
  occupe,
  onLancer,
  onEnregistrer,
}: RaccourcisProps) {
  const [edition, setEdition] = useState(false);
  const [brouillon, setBrouillon] = useState<Raccourci | null>(null);

  const enregistrer = (raccourci: Raccourci) => {
    const existe = raccourcis.some((r) => r.id === raccourci.id);
    onEnregistrer(existe ? raccourcis.map((r) => (r.id === raccourci.id ? raccourci : r)) : [...raccourcis, raccourci]);
    setBrouillon(null);
  };

  return (
    <>
      <div className="app__body">
        <div className="panel">
          <div className="row">
            <h2 className="panel__title">Raccourcis</h2>
            <span className="spacer" />
            <button className="btn btn--small btn--ghost" onClick={() => setEdition((e) => !e)}>
              {edition ? 'Terminer' : 'Modifier'}
            </button>
          </div>
          <p className="field__hint">
            Chaque tuile envoie sa phrase à Home Assistant, comme si vous la disiez. Les exemples
            livrés nomment des pièces qui n’existent probablement pas chez vous : modifiez-les.
          </p>
        </div>

        {raccourcis.length === 0 && <p className="empty">Aucun raccourci. Appuyez sur « Modifier » pour en ajouter.</p>}

        <div className="tuiles">
          {raccourcis.map((raccourci) => (
            <div key={raccourci.id} className="tuile-enveloppe">
              <button
                type="button"
                className="tuile"
                disabled={!connecte || occupe || edition}
                onClick={() => onLancer(raccourci.phrase)}
              >
                <span className="tuile__icone" aria-hidden="true">
                  {raccourci.icone}
                </span>
                <span className="tuile__libelle">{raccourci.libelle}</span>
              </button>
              {edition && (
                <div className="tuile-actions">
                  <button className="btn btn--small btn--ghost" onClick={() => setBrouillon(raccourci)}>
                    Modifier
                  </button>
                  <button
                    className="btn btn--small btn--ghost"
                    onClick={() => onEnregistrer(raccourcis.filter((r) => r.id !== raccourci.id))}
                  >
                    Supprimer
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>

        {edition && (
          <div className="controls">
            <button
              className="btn btn--primary"
              onClick={() => setBrouillon({ id: newId(), libelle: '', phrase: '', icone: '▶' })}
            >
              Ajouter un raccourci
            </button>
          </div>
        )}
      </div>

      {brouillon && (
        <EditeurRaccourci
          raccourci={brouillon}
          onAnnuler={() => setBrouillon(null)}
          onEnregistrer={enregistrer}
        />
      )}
    </>
  );
}

function EditeurRaccourci({
  raccourci,
  onAnnuler,
  onEnregistrer,
}: {
  raccourci: Raccourci;
  onAnnuler: () => void;
  onEnregistrer: (raccourci: Raccourci) => void;
}) {
  const [libelle, setLibelle] = useState(raccourci.libelle);
  const [phrase, setPhrase] = useState(raccourci.phrase);
  const [icone, setIcone] = useState(raccourci.icone);

  const valide = phrase.trim().length > 0;

  return (
    <div className="modal" role="dialog" aria-modal="true" aria-label="Modifier le raccourci">
      <div className="modal__card">
        <h2 className="modal__title">Raccourci</h2>

        <label className="field">
          <span>Phrase envoyée à Home Assistant</span>
          <input
            type="text"
            value={phrase}
            onChange={(e) => setPhrase(e.target.value)}
            placeholder="Allume la lumière de la cuisine"
          />
        </label>

        <label className="field">
          <span>Libellé de la tuile</span>
          <input
            type="text"
            value={libelle}
            onChange={(e) => setLibelle(e.target.value)}
            placeholder="Cuisine"
          />
          <span className="field__hint">Vide : la phrase elle-même est affichée.</span>
        </label>

        <label className="field">
          <span>Icône</span>
          <input type="text" value={icone} onChange={(e) => setIcone(e.target.value.slice(0, 4))} />
        </label>

        <div className="modal__actions">
          <button className="btn btn--ghost" onClick={onAnnuler}>
            Annuler
          </button>
          <button
            className="btn btn--primary"
            disabled={!valide}
            onClick={() =>
              onEnregistrer({
                id: raccourci.id,
                phrase: phrase.trim(),
                libelle: libelle.trim() || phrase.trim(),
                icone: icone.trim() || '▶',
              })
            }
          >
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
}
