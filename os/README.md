# Socle

Un système d'exploitation pour PC, assemblé à partir de modules. Barre des
tâches, menu et fenêtres comme sous Windows ; liberté de tout changer comme sous
Linux.

Socle n'a pas de noyau à lui. Il repose sur **Debian 13** et le noyau Linux, qui
apportent les pilotes et les correctifs de sécurité. Un noyau écrit de zéro ne
saurait piloter ni le Wi-Fi, ni la carte graphique, ni la plupart des disques :
il ne démarrerait utilement sur presque aucun PC. Ce qui est propre à Socle : le
gestionnaire de modules, le Centre Socle, l'installateur préréglé et la chaîne
de fabrication.

## Installer sur un PC

Il faut une clé USB de 4 Go ou plus, **qui sera effacée**.

1. Télécharger l'image : onglet `Actions` du dépôt → `Image Socle` → dernière
   exécution verte → `socle-iso`, en étant connecté à GitHub. Décompresser le
   fichier `.zip`.
2. Écrire l'`.iso` sur la clé avec [Rufus](https://rufus.ie) (mode « Image DD »)
   ou [balenaEtcher](https://etcher.balena.io).
3. Démarrer le PC sur la clé (touche `F12`, `F9`, `F8` ou `Échap` à l'allumage,
   selon la marque).
4. Essayer le Wi-Fi, le son et l'écran. À ce stade rien n'est écrit sur le PC.
5. Cliquer sur `Installer sur ce PC`.
6. À la fin, retirer la clé pendant le redémarrage, sinon le PC risque de repartir
   dessus.

Pour garder Windows à côté : le sauvegarder, suspendre BitLocker, désactiver le
démarrage rapide de Windows, puis choisir `Installer à côté` dans l'installateur.

### Sur quelles machines

| Machine | |
|---|---|
| PC 64 bits Intel ou AMD, BIOS ou UEFI, Secure Boot actif ou non | Oui |
| Mac à processeur Intel | Souvent, Wi-Fi et son à vérifier. Puce T2 : non |
| Mac Apple Silicon, PC ARM (Snapdragon), Raspberry Pi | Non |
| PC 32 bits, d'avant 2006 environ | Non |

2 Go de mémoire au minimum, 4 Go conseillés, 12 Go de disque. Sur un PC sorti
depuis moins d'un an, ajouter le module `noyau-recent`.

## Ajouter et retirer des modules

Avec la souris : `Centre Socle`, dans le menu. En ligne de commande :

```bash
socle liste                        # tout ce qui existe
sudo socle ajouter bureautique
sudo socle retirer bureautique
sudo socle maj                     # système et modules
```

Avant chaque changement, Socle crée un point de restauration (sur disque Btrfs,
le choix par défaut de l'installateur) et garde les dix derniers. `Timeshift`, dans
le menu, permet d'y revenir. Si un ajout échoue, il est annulé.

Pour reproduire une machine sur une autre :

```bash
socle exporter > mon-pc.toml       # sur le premier PC
sudo socle importer mon-pc.toml    # sur le second
```

## Créer un module

```bash
sudo socle creer mon-module
sudo nano /etc/socle/modules/mon-module/module.toml
sudo socle ajouter mon-module
```

Un module est un dossier :

```
mon-module/
  module.toml          paquets, services, dépendances
  fichiers/            copié tel quel vers /  (fichiers/etc/motd → /etc/motd)
  apres-ajout.sh       facultatif, lancé en administrateur
  avant-retrait.sh     facultatif, lancé en administrateur
```

```toml
nom = "Serveur multimédia"
description = "Partage films et musique sur le réseau de la maison"
categorie = "Personnel"
requiert = ["bureau"]             # autres modules nécessaires
conflits = []

[paquets]
debian = ["minidlna"]             # dépôts Debian
exclure = []                      # paquets recommandés dont on se passe
retroportages = []                # versions plus récentes (trixie-backports)
flatpak = []                      # applications Flathub

[services]
activer = ["minidlna.service"]

[utilisateurs]
groupes = []                      # groupes à donner aux comptes existants
```

`socle verifier DOSSIER` contrôle un module. Un module local portant le nom d'un
module fourni le remplace.

Pour partager des modules, les mettre dans un dépôt Git, un dossier par module :

```bash
sudo socle catalogue ajouter amis https://exemple.org/modules.git
sudo socle ajouter amis/leur-module
```

Un module s'exécute avec tous les droits. N'ajouter que des catalogues dont on
connaît l'auteur.

## Fabriquer sa propre image

`socle.conf` règle le nom, la version, la langue et les modules inclus.

```bash
sudo apt install mmdebstrap debian-archive-keyring xorriso squashfs-tools \
                 mtools dosfstools qemu-system-x86 qemu-system-gui ovmf
sudo ./construire.sh               # résultat dans sortie/
./essayer.sh                       # dans une machine virtuelle
```

GitHub fait de même à chaque modification de `os/`, et ne propose l'image au
téléchargement que si elle atteint le bureau en BIOS et en UEFI.

| Dossier | Contenu |
|---|---|
| `modules/` | Les modules fournis, y compris le noyau et le bureau |
| `systeme/` | La commande `socle` et le Centre Socle |
| `demarrage/` | Le menu de la clé USB |
| `tests/` | Tests du moteur, essais de démarrage et de fin d'installation |

## Limites connues

- Les logiciels Windows ne fonctionnent pas tous. Microsoft 365 installé, Adobe
  et les jeux à anti-triche ne passent en général pas.
- Les PC installés reçoivent les mises à jour de Debian, mais pas encore celles
  de Socle lui-même : il faudrait héberger un dépôt de paquets signé.
- Le nom « Socle » est provisoire et sa disponibilité comme marque n'a pas été
  vérifiée. À faire avant toute diffusion publique.
