/**
 * Genere les icones PNG de l'assistant vocal a partir de la meme geometrie que
 * `public/maison/icons/icon.svg`.
 *
 * Les PNG ne sont pas facultatifs : Android les demande pour l'icone de l'ecran
 * d'accueil, et la version « maskable » evite que le systeme ne rogne le dessin
 * en lui appliquant sa propre forme. Les garder dans le depot sans le script
 * qui les produit rendrait toute retouche impossible — d'ou ce fichier, qui
 * n'est lance qu'a la main :
 *
 *   node scripts/icones-maison.mjs
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SORTIE = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'maison', 'icons');

const FOND = [0x1b, 0x9a, 0x73];
const BLANC = [0xff, 0xff, 0xff];

/** Geometrie dans un carre de 512, reprise telle quelle par le SVG. */
const G = {
  coin: 112,
  toit: { sommet: [256, 92], gauche: [68, 252], droite: [444, 252] },
  corps: { x0: 116, x1: 396, y0: 252, y1: 420, coin: 24 },
  barres: [
    { x: 186, hauteur: 56 },
    { x: 256, hauteur: 108 },
    { x: 326, hauteur: 76 },
  ],
  largeurBarre: 36,
  centreBarres: 336,
};

const dansTriangle = (x, y, a, b, c) => {
  const signe = (p, q, r) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1]);
  const d1 = signe([x, y], a, b);
  const d2 = signe([x, y], b, c);
  const d3 = signe([x, y], c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
};

/** Rectangle a coins arrondis, chaque coin pouvant etre droit. */
const dansRectArrondi = (x, y, x0, y0, x1, y1, r, coins = 'tous') => {
  if (x < x0 || x > x1 || y < y0 || y > y1) return false;
  if (r <= 0) return true;
  const hautArrondi = coins === 'tous' || coins === 'haut';
  const basArrondi = coins === 'tous' || coins === 'bas';
  const cx = x < x0 + r ? x0 + r : x > x1 - r ? x1 - r : null;
  const cy = y < y0 + r ? (hautArrondi ? y0 + r : null) : y > y1 - r ? (basArrondi ? y1 - r : null) : null;
  if (cx === null || cy === null) return true;
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

/** Couleur du dessin en un point, dans le repere 512 x 512. */
function couleur(x, y, { fondPlein }) {
  if (!fondPlein && !dansRectArrondi(x, y, 0, 0, 512, 512, G.coin)) return null;

  const maison =
    dansTriangle(x, y, G.toit.sommet, G.toit.gauche, G.toit.droite) ||
    dansRectArrondi(x, y, G.corps.x0, G.corps.y0, G.corps.x1, G.corps.y1, G.corps.coin, 'bas');

  if (!maison) return FOND;

  // Les barres sont creusees dans la silhouette : le fond apparait au travers,
  // ce qui garde un dessin lisible a 48 pixels sans aucun trait fin.
  const demi = G.largeurBarre / 2;
  for (const barre of G.barres) {
    const y0 = G.centreBarres - barre.hauteur / 2;
    const y1 = G.centreBarres + barre.hauteur / 2;
    if (dansRectArrondi(x, y, barre.x - demi, y0, barre.x + demi, y1, demi)) return FOND;
  }
  return BLANC;
}

/** Trois echantillons par axe : assez pour lisser les diagonales du toit. */
const SOUS_ECHANTILLONS = 3;

function dessiner(taille, { echelle = 1, fondPlein = false } = {}) {
  const pixels = Buffer.alloc(taille * taille * 3);
  const pas = 512 / taille;
  for (let py = 0; py < taille; py++) {
    for (let px = 0; px < taille; px++) {
      let r = 0;
      let v = 0;
      let b = 0;
      for (let sy = 0; sy < SOUS_ECHANTILLONS; sy++) {
        for (let sx = 0; sx < SOUS_ECHANTILLONS; sx++) {
          const x = (px + (sx + 0.5) / SOUS_ECHANTILLONS) * pas;
          const y = (py + (sy + 0.5) / SOUS_ECHANTILLONS) * pas;
          // L'echelle reduit le dessin autour du centre, pour laisser la marge
          // que le systeme rogne sur une icone « maskable ».
          const cx = 256 + (x - 256) / echelle;
          const cy = 256 + (y - 256) / echelle;
          const c = couleur(cx, cy, { fondPlein }) ?? (fondPlein ? FOND : BLANC);
          r += c[0];
          v += c[1];
          b += c[2];
        }
      }
      const n = SOUS_ECHANTILLONS * SOUS_ECHANTILLONS;
      const i = (py * taille + px) * 3;
      pixels[i] = Math.round(r / n);
      pixels[i + 1] = Math.round(v / n);
      pixels[i + 2] = Math.round(b / n);
    }
  }
  return pixels;
}

const TABLE_CRC = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buffer) {
  let c = -1;
  for (const octet of buffer) c = TABLE_CRC[(c ^ octet) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function bloc(type, donnees) {
  const corps = Buffer.concat([Buffer.from(type, 'ascii'), donnees]);
  const longueur = Buffer.alloc(4);
  longueur.writeUInt32BE(donnees.length);
  const controle = Buffer.alloc(4);
  controle.writeUInt32BE(crc32(corps));
  return Buffer.concat([longueur, corps, controle]);
}

function encoderPng(taille, pixels) {
  const entete = Buffer.alloc(13);
  entete.writeUInt32BE(taille, 0);
  entete.writeUInt32BE(taille, 4);
  entete[8] = 8; // profondeur
  entete[9] = 2; // couleur verite, sans canal alpha
  // Chaque ligne est precedee de son octet de filtre, ici « aucun ».
  const lignes = Buffer.alloc(taille * (taille * 3 + 1));
  for (let y = 0; y < taille; y++) {
    pixels.copy(lignes, y * (taille * 3 + 1) + 1, y * taille * 3, (y + 1) * taille * 3);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloc('IHDR', entete),
    bloc('IDAT', deflateSync(lignes, { level: 9 })),
    bloc('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(SORTIE, { recursive: true });
const fichiers = [
  ['icon-192.png', 192, {}],
  ['icon-512.png', 512, {}],
  // La zone sure d'une icone « maskable » est le disque central : le dessin est
  // reduit et le fond couvre tout le carre.
  ['icon-maskable.png', 512, { echelle: 0.72, fondPlein: true }],
];
for (const [nom, taille, options] of fichiers) {
  writeFileSync(join(SORTIE, nom), encoderPng(taille, dessiner(taille, options)));
  console.log(`${nom} : ${taille} x ${taille}`);
}
