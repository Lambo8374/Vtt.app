import { describe, expect, it } from 'vitest';
import { detecterReveil, normaliser, retirerAppel } from '../src/maison/core/phrase';

describe('normalisation des phrases dictées', () => {
  it('efface accents, casse et ponctuation', () => {
    expect(normaliser('Éteins la lumière, s’il te plaît !')).toBe('eteins la lumiere s il te plait');
  });

  it('écrase les espaces multiples', () => {
    expect(normaliser('  ok   maison  ')).toBe('ok maison');
  });
});

describe('mot de réveil', () => {
  it('rend la commande qui suit le mot de réveil', () => {
    const reveil = detecterReveil('Ok maison, allume la lumière du salon', 'maison');
    expect(reveil?.commande).toBe('allume la lumière du salon');
  });

  it('garde les accents de la commande, que Home Assistant utilise', () => {
    const reveil = detecterReveil('maison éteins la lumière', 'maison');
    expect(reveil?.commande).toBe('éteins la lumière');
  });

  it('tolère un mot de réveil de plusieurs mots', () => {
    const reveil = detecterReveil('Dis maison chérie, ferme les volets', 'maison chérie');
    expect(reveil?.commande).toBe('ferme les volets');
  });

  it('ignore une phrase sans mot de réveil', () => {
    expect(detecterReveil('allume la lumière du salon', 'maison')).toBeNull();
  });

  it('accepte un début de phrase parasite', () => {
    const reveil = detecterReveil('euh alors maison allume le couloir', 'maison');
    expect(reveil?.commande).toBe('allume le couloir');
  });

  it('rend une commande vide quand seul le mot de réveil est dit', () => {
    expect(detecterReveil('Maison ?', 'maison')?.commande).toBe('');
  });

  it('ne réagit pas à un mot qui contient le mot de réveil', () => {
    expect(detecterReveil('la maisonnette est fermée', 'maison')).toBeNull();
  });
});

describe('mots d appel en tête de phrase', () => {
  it('retire ok, hey et dis', () => {
    expect(retirerAppel('Ok, allume la cuisine')).toBe('allume la cuisine');
    expect(retirerAppel('Hey dis allume la cuisine')).toBe('allume la cuisine');
  });

  it('laisse la phrase intacte quand elle commence par la commande', () => {
    expect(retirerAppel('allume la cuisine')).toBe('allume la cuisine');
  });
});
