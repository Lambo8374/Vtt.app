import { describe, expect, it } from 'vitest';
import { ecrireRaccourcis, lireRaccourcis, raccourcisParDefaut } from '../src/maison/core/raccourcis';
import { ecrireReglages, lireReglages, REGLAGES_PAR_DEFAUT } from '../src/maison/core/reglages';

describe('réglages', () => {
  it('rend les valeurs par défaut sans stockage', () => {
    expect(lireReglages(null)).toEqual(REGLAGES_PAR_DEFAUT);
  });

  it('survit à un stockage corrompu', () => {
    expect(lireReglages('{"adresse":')).toEqual(REGLAGES_PAR_DEFAUT);
    expect(lireReglages('"texte"')).toEqual(REGLAGES_PAR_DEFAUT);
  });

  it('remplace champ par champ ce qui n est pas du bon type', () => {
    const lus = lireReglages(JSON.stringify({ adresse: 'https://ha/', mainsLibres: 'oui', voix: 42 }));
    expect(lus.adresse).toBe('https://ha');
    expect(lus.mainsLibres).toBe(false);
    expect(lus.voix).toBeNull();
    expect(lus.langue).toBe('fr');
  });

  it('refuse un mot de réveil vide, qui déclencherait sur n importe quel bruit', () => {
    expect(lireReglages(JSON.stringify({ motDeReveil: '   ' })).motDeReveil).toBe('maison');
  });

  it('fait un aller-retour sans perte', () => {
    const reglages = { ...REGLAGES_PAR_DEFAUT, adresse: 'https://ha', mainsLibres: true, voix: 'Amélie' };
    expect(lireReglages(ecrireReglages(reglages))).toEqual(reglages);
  });
});

describe('raccourcis', () => {
  it('propose des exemples au premier lancement', () => {
    expect(lireRaccourcis(null).length).toBeGreaterThan(0);
  });

  it('respecte une liste vidée volontairement', () => {
    expect(lireRaccourcis('[]')).toEqual([]);
  });

  it('écarte les entrées sans phrase', () => {
    const lus = lireRaccourcis(JSON.stringify([{ libelle: 'Vide' }, { phrase: 'Allume', libelle: 'Salon' }]));
    expect(lus).toHaveLength(1);
    expect(lus[0].libelle).toBe('Salon');
  });

  it('retombe sur la phrase quand le libellé manque', () => {
    const lus = lireRaccourcis(JSON.stringify([{ phrase: 'Ferme les volets' }]));
    expect(lus[0].libelle).toBe('Ferme les volets');
    expect(lus[0].id).not.toBe('');
  });

  it('fait un aller-retour sans perte', () => {
    const raccourcis = raccourcisParDefaut();
    expect(lireRaccourcis(ecrireRaccourcis(raccourcis))).toEqual(raccourcis);
  });
});
