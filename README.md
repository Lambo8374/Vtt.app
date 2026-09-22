# Vtt.app

Deux applications web indépendantes, dans un même dépôt parce qu'elles
partagent leurs fondations (jetons de couleur, composants d'interface, maintien
de l'écran, chaîne de construction et de publication). Chacune s'installe et se
met à jour séparément sur un téléphone.

**Vtt.app** — circuits VTT : enregistrer une sortie, suivre une trace existante,
créer un circuit. Distance, vitesse et dénivelé sont calculés à partir du signal
GPS du téléphone. Elle fonctionne hors connexion une fois installée, et ne
transmet aucune donnée : les sorties restent dans le navigateur de l'appareil.

**Maison** — assistant vocal familial pour Home Assistant : parler ou appuyer
sur une tuile pour piloter la maison, depuis n'importe quel téléphone ou
tablette. Voir [« Maison »](#maison--assistant-vocal-pour-home-assistant) plus
bas.

## Démarrer

```bash
npm install
npm run dev        # développement
npm test           # 153 tests unitaires (moteur de calcul et assistant)
npm run build      # bundle de production dans dist/
npm run test:e2e   # dans un vrai navigateur : écran maintenu, fin de sortie,
                   # suivi de trace, envoi d'une commande à Home Assistant
```

En développement, l'application VTT est servie sur `/` et l'assistant vocal sur
`/maison/`.

**Cible : Android.** Voir « Installer sur Android » ci-dessous.

La géolocalisation exige une origine sécurisée : `localhost` en développement,
**HTTPS** en production. Servi en HTTP sur une IP de réseau local, le navigateur
refuse l'accès à la position — l'application le signale explicitement plutôt que
de rester muette.

## Installer sur Android

L'application est publiée automatiquement sur GitHub Pages à chaque poussée, à
l'adresse **https://lambo8374.github.io/Vtt.app/**

### Une seule fois : activer la publication

1. Ouvrir **https://github.com/Lambo8374/Vtt.app/settings/pages**
2. Sous `Build and deployment`, choisir la source **GitHub Actions**.

Cette activation ne peut pas être automatisée : créer un site Pages par l'API
demande un droit d'administration sur le dépôt, que le jeton fourni aux
workflows n'a pas et qu'un workflow ne peut pas s'accorder lui-même.

### La publication se fait depuis `main`

En activant Pages, GitHub crée un environnement `github-pages` qui n'autorise
les déploiements que depuis la branche par défaut. **Une branche de travail ne
peut donc pas publier** : elle est construite et vérifiée, mais le site n'est
mis à jour qu'à la fusion dans `main`.

Le déploiement prend deux à trois minutes. Il construit, lance les 95 tests
unitaires et vérifie le maintien de l'écran dans un vrai navigateur avant de
publier : une régression n'est jamais mise en ligne.

Pour republier sans rien modifier : `Actions` → `Déploiement` → `Run workflow`
sur `main`.

### Sur le téléphone

1. Ouvrir **https://lambo8374.github.io/Vtt.app/** dans **Chrome**.
2. Menu `⋮` → **Ajouter à l'écran d'accueil** (ou **Installer l'application**).
3. Lancer l'application depuis l'icône : elle s'ouvre en plein écran, sans
   barre d'adresse.
4. Onglet **Rouler** → `Démarrer` : Chrome demande l'accès à la position.
   Choisir **Pendant l'utilisation de l'application**.

### Vérifier que tout est en place

Au démarrage d'une sortie, deux pastilles doivent être vertes en haut du
panneau : **Signal bon** et **Écran maintenu**. Si la seconde est rouge, voir
« Maintien de l'écran ».

### Réglages Android recommandés

Ces deux réglages conditionnent la qualité des traces :

- **Économiseur de batterie** : `Paramètres` → `Applications` → `Chrome` →
  `Batterie` → **Sans restriction**. C'est de loin la cause la plus fréquente
  d'un verrou d'écran refusé.
- **Position** : `Paramètres` → `Localisation` → `Services de localisation` →
  **Précision de la position Google** activée. Sans cela, la précision se
  dégrade nettement sous couvert forestier.

### Avant la première sortie hors réseau

Le cache ne contient que les fonds de carte déjà affichés. Parcourez la zone de
votre circuit sur la carte, en zoomant aux niveaux que vous utiliserez, pendant
que vous avez du réseau. Les tuiles consultées restent ensuite disponibles hors
connexion.

### Vos données

Tout reste sur le téléphone, dans le stockage du navigateur : rien n'est envoyé
à un serveur. Exportez vos sorties en GPX pour les conserver ailleurs. Effacer
les données de site de Chrome, ou désinstaller l'application, supprime les
sorties enregistrées.

Le site publié est public, mais il ne contient que l'application : aucune trace
n'y transite.

## Ce que fait l'application

**Rouler** — enregistrement en direct avec vitesse instantanée, distance,
dénivelé et temps en mouvement. L'écran est maintenu allumé pendant toute la
sortie, pause comprise. Un circuit peut être suivi en parallèle :
avancement, distance et dénivelé restants, alerte de sortie de trace et de
demi-tour. Une pause ouvre un nouveau tronçon, de sorte qu'un retour en navette
n'est pas comptabilisé.

**Créer** — le circuit se dessine en touchant la carte. Les segments se calent
sur les chemins existants via BRouter (profils VTT, randonnée, route), qui
fournit aussi l'altitude. En cas d'échec, le segment est tracé en ligne droite
et l'application le dit. Les altitudes manquantes peuvent être complétées depuis
un modèle numérique de terrain.

**Mes traces** — import et export GPX, profil altimétrique interactif, temps
par kilomètre.

## La fiabilité des chiffres

C'est le cœur du problème, et la raison d'être du dossier `src/core/`. Les
mesures ci-dessous proviennent de traces synthétiques bruitées à ±8 m, l'ordre
de grandeur d'un téléphone ; elles sont reproductibles par `npm test`.

### Dénivelé

Sommer naïvement les écarts d'altitude positifs donne **9 400 m de D+ sur un
parcours plat d'une heure**. Le signal oscille, et chaque oscillation est
comptée comme une montée.

Le traitement applique un filtre médian (qui supprime les pics isolés sans les
étaler), puis une moyenne glissante, puis une hystérésis : une variation n'est
comptée qu'au-delà d'un seuil. Résultat : **moins de 25 m de D+ fantôme par
heure sur le plat**, et une montée réelle de 400 m restituée à 3 % près.

Les réglages par défaut viennent d'une recherche sur grille arbitrant entre
trois scénarios — plat, montée longue, bosses courtes. Ils sous-estiment les
bosses courtes d'environ 25 %. Ce compromis est structurel : à ±8 m de bruit,
une bosse de 15 m d'amplitude n'est pas séparable du bruit sans perdre de
l'amplitude. **Seul un baromètre le lève vraiment** — c'est la raison pour
laquelle les montres GPS en embarquent un.

### Distance

La somme brute des segments **surestime de 24 %** : deux mesures successives
distantes de 5 m avec 4 m de bruit décrivent un zigzag, pas une ligne droite.

Le traitement enchaîne trois étapes : rejet des points trop imprécis ou
impossibles, lissage de Kalman pondéré par la précision annoncée par le
récepteur, puis détection d'arrêt. L'écart tombe à **+2 à +4 %**.

Une base d'accumulation minimale a été essayée pour corriger le reste. Elle
ramène l'erreur du rectiligne de +3,9 % à +0,2 %, mais **dégrade les lacets
serrés de −7 % à −16 %** : le pire cas empire. Elle a donc été écartée, et la
mesure est consignée dans `src/core/metrics.ts` pour éviter qu'on la
réintroduise.

### Arrêts

Un récepteur immobile pendant dix minutes « parcourt » plus de 2 km. Un seuil
sur la longueur d'un segment ne suffit pas : à l'arrêt sous couvert forestier,
deux mesures peuvent être distantes de 8 m.

Le critère retenu est le rapport entre le déplacement net sur une fenêtre et le
chemin parcouru dans cette fenêtre. À l'arrêt il s'effondre ; en mouvement il
reste proche de 1. C'est insensible à l'amplitude du bruit, contrairement à un
seuil absolu.

### Cohérence

La somme des dénivelés par kilomètre est **exactement** égale au dénivelé total.
Ce n'est pas automatique : relancer l'hystérésis sur chaque tranche repart d'une
altitude de référence neuve et produit un écart que l'utilisateur constate en
additionnant la colonne. Les deux chiffres partagent la même passe de calcul.

## Suivi de trace

Chercher naïvement le point le plus proche du circuit fait sauter la progression
dès qu'une portion en croise une autre. Le recalage se limite donc à une fenêtre
autour de la position précédente.

Sur un aller-retour emprunté dans les deux sens, les deux branches se
superposent exactement : l'écart latéral ne les distingue pas. Le cap de
déplacement sert alors à départager, par une pénalité appliquée au choix du
segment — jamais à l'écart renvoyé, pour ne pas déclencher de fausse alerte de
sortie de trace.

## Maintien de l'écran

Si l'écran s'éteint, le navigateur suspend `watchPosition` et la trace est
coupée. Le maintien de l'écran n'est donc pas un confort mais la condition pour
que l'enregistrement soit exploitable.

**Aucune API web ne permet de forcer l'écran allumé.** Le navigateur peut
refuser le verrou — batterie faible, économiseur d'énergie — et le système peut
le reprendre à tout moment. Ce qui est fait, et qui suffit en pratique sur
Android :

- le verrou est demandé dès le départ et **maintenu pendant les pauses**, une
  pause au sommet étant justement un moment où l'écran s'éteindrait ;
- il est **repris immédiatement** dès qu'il est perdu, sans attendre : le
  système le révoque régulièrement, et laisser passer dix secondes suffit à ce
  que l'écran s'éteigne ;
- il est repris au retour de visibilité — il est systématiquement perdu quand on
  change d'application — et un chien de garde toutes les dix secondes rattrape
  les révocations silencieuses ;
- sur un navigateur sans l'API (Android ancien), un repli par lecture vidéo
  prend le relais. Il est annoncé comme secours, sans prétendre à la même
  fiabilité ;
- l'état réel est affiché en permanence à côté de la qualité du signal. **Un
  verrou refusé se voit pendant qu'il est encore possible d'y remédier**, et non
  à l'arrivée devant une trace coupée en deux.

Le réglage se désactive dans l'onglet Rouler, avec un avertissement explicite.

Sur Android, l'API Screen Wake Lock couvre Chrome, Edge, Samsung Internet et
Firefox récents. Si le verrou est malgré tout refusé, la cause est presque
toujours l'économiseur de batterie : il faut l'exclure pour le navigateur et
allonger le délai de mise en veille de l'écran.

Ces comportements sont vérifiés dans un vrai navigateur par `npm run test:e2e`,
qui simule une révocation par le système et un refus — deux cas impossibles à
provoquer autrement, et invisibles aux tests unitaires.

## Limites connues

**L'enregistrement dépend de l'écran allumé.** C'est la contrainte d'une
application web : le relevé GPS s'arrête si l'écran s'éteint malgré le verrou.
Sur Android le verrou tient en pratique, mais un économiseur de batterie agressif
peut le reprendre — d'où l'indicateur permanent. Sur iOS, le suivi s'arrête de
toute façon au verrouillage, sans recours. S'affranchir complètement de cette
contrainte suppose un portage natif (Capacitor et un greffon de géolocalisation
en arrière-plan) : `src/core/` ne dépend ni de React ni du DOM précisément pour
que le moteur se réutilise alors tel quel.

**Le dénivelé vient du GPS, pas d'un baromètre.** Voir plus haut : attendre
mieux que ±10 % sur une sortie vallonnée n'est pas réaliste.

**Les fonds de carte sont des services communautaires.** Leurs conditions
d'usage interdisent le téléchargement en masse. Le cache hors-ligne ne conserve
que les tuiles réellement affichées et reste plafonné (`public/sw.js`).

**Le calage sur les chemins et les altitudes dépendent de services publics
gratuits** (BRouter, OpenTopoData), sans garantie de disponibilité ni de débit.
L'application retombe toujours sur un comportement dégradé annoncé, jamais sur
une valeur inventée.

## Maison — assistant vocal pour Home Assistant

Adresse publiée : **https://lambo8374.github.io/Vtt.app/maison/**

Dire « allume la lumière du salon » depuis le téléphone de n'importe qui dans la
maison, ou appuyer sur une tuile quand la voix ne passe pas. Trois onglets :
**Parler**, **Raccourcis**, **Réglages**.

### Ce qu'elle n'invente pas

La phrase dictée est envoyée telle quelle à l'agent conversationnel de Home
Assistant (`POST /api/conversation/process`). C'est lui qui reconnaît la
commande, connaît les pièces, les alias et les appareils exposés.

L'alternative — analyser les phrases dans le navigateur et appeler les services
directement — reviendrait à tenir ici un second inventaire de la maison, qui
divergerait du premier dès la première ampoule ajoutée. Rien dans cette
application ne connaît le nom d'une seule de vos entités, y compris les
raccourcis, qui ne sont que des phrases.

### Ce qu'elle apporte par rapport à Assist

**Posez-vous la question avant d'installer quoi que ce soit.** Home Assistant
embarque déjà Assist, accessible par le micro du tableau de bord et par
l'application mobile officielle. Si cela vous suffit, cette application ne vous
apportera rien — et l'application officielle fera mieux qu'elle sur la
notification, l'arrière-plan et les capteurs du téléphone.

Elle a été faite pour trois situations qu'Assist couvre mal :

- **Une tablette murale en écoute permanente.** Mode mains libres avec mot de
  réveil, écran maintenu allumé, écoute relancée automatiquement. Assist dans un
  navigateur demande un appui à chaque phrase.
- **Une interface réduite à ce qui sert.** Un tableau de bord Home Assistant
  complet est une mauvaise interface pour un enfant ou pour quelqu'un qui veut
  juste éteindre le couloir.
- **Des tuiles d'une phrase.** Quatre gros boutons battent la voix dans une
  pièce bruyante, et fonctionnent sur un téléphone dont le micro est refusé.

Elle ne remplace pas Assist : elle s'en sert.

### Installation

Deux chemins. Le premier évite deux problèmes de configuration au lieu de les
résoudre — c'est celui à préférer.

**Depuis Home Assistant** *(recommandé)*. Construire (`npm run build`), copier
`dist/maison/` et `dist/assets/` dans le dossier `www/` de la configuration de
Home Assistant, puis ouvrir `https://<votre-ha>/local/maison/`. L'application est
alors servie par Home Assistant lui-même : même origine, donc ni CORS à
autoriser, ni contenu mixte possible.

**Depuis GitHub Pages.** Ouvrir l'adresse publiée, saisir l'adresse de Home
Assistant dans les réglages. Deux conditions :

1. **Home Assistant doit être joignable en HTTPS** (Nabu Casa, ou un reverse
   proxy avec un certificat valide). Une page en HTTPS ne peut pas appeler une
   adresse en `http://192.168.x.x` : le navigateur bloque la requête. Le champ
   d'adresse refuse la saisie plutôt que de laisser découvrir le blocage plus
   tard.
2. **L'origine doit être autorisée** dans `configuration.yaml`, suivi d'un
   redémarrage :

```yaml
http:
  cors_allowed_origins:
    - https://lambo8374.github.io
```

Dans les deux cas, les appareils à piloter doivent être **exposés à
l'assistant** (`Paramètres` → `Modules complémentaires et assistants` →
`Assistants` → `Exposer`). Une entité non exposée fait répondre « je ne trouve
pas cet appareil » — l'application le distingue d'une phrase incomprise et
affiche la marche à suivre.

### Connexion : un compte par personne, pas un jeton partagé

La connexion passe par le flux OAuth2 de Home Assistant, le même que
l'application mobile officielle : chacun s'identifie avec **son** compte, garde
**ses** droits, et un téléphone perdu se révoque depuis Home Assistant sans
toucher aux autres appareils. Le jeton d'accès est renouvelé automatiquement.

Un jeton de longue durée reste possible, pour une tablette murale qui doit
repartir seule après une coupure. C'est le moins bon des deux : il porte les
droits du compte qui l'a créé, souvent administrateur, et ne peut pas être
limité à un appareil. Si vous l'utilisez, créez-lui un compte Home Assistant
dédié **non administrateur** et n'exposez à l'assistant que ce que la tablette
doit piloter.

### Ce qui sort de la maison

**La transcription de la voix n'est pas locale.** Elle est faite par le
navigateur : sur Chrome, l'audio part vers les serveurs de Google. C'est le
fonctionnement de la reconnaissance vocale du navigateur, et rien dans cette
application ne peut y changer quoi que ce soit — c'est dit dans les réglages
plutôt que caché ici. Seul le texte obtenu est transmis, à votre Home Assistant
uniquement.

Pour une chaîne entièrement locale, il faut la chaîne vocale de Home Assistant
(Whisper et Piper) avec un boîtier dédié ou un satellite ESPHome. Cette
application ne remplace pas ce matériel.

### Mode mains libres

L'écoute permanente n'est pas une case à cocher mais une boucle de relance : le
moteur de reconnaissance s'arrête de lui-même après quelques secondes de
silence, y compris en mode continu. La relance est donc automatique, avec deux
garde-fous.

- **L'assistant ne s'écoute pas parler.** L'écoute est gelée pendant la lecture
  de la réponse, faute de quoi la réponse serait transcrite et renvoyée comme
  une nouvelle commande.
- **Un micro refusé n'entraîne pas une boucle infinie.** Les erreurs
  irrattrapables arrêtent l'écoute et s'affichent ; les erreurs réseau sont
  réessayées cinq fois, en espaçant, puis abandonnent en le disant.

Une phrase sans le mot de réveil est ignorée sans laisser de trace : ce qui se
dit dans la pièce ne part pas vers Home Assistant. Dire le mot de réveil seul
ouvre une fenêtre de huit secondes pendant laquelle la phrase suivante est prise
pour la commande.

L'écran est maintenu allumé en mains libres, par le même module que
l'enregistrement d'une sortie VTT (`src/hooks/useWakeLock.ts`), et son état réel
est affiché.

### Limites connues

**Firefox ne sait pas transcrire la voix.** L'API de reconnaissance vocale du
navigateur n'y est pas implémentée. L'application le dit et la saisie écrite
reste utilisable ; pour la voix, il faut Chrome, Edge ou Safari.

**La reconnaissance comprend mal les jeunes enfants.** Les modèles sont
entraînés sur des voix adultes. C'est la raison d'être des raccourcis, et non
un repli de second ordre.

**Le mot de réveil est détecté dans le navigateur, pas par un vrai détecteur.**
Le moteur transcrit en continu puis le texte est comparé : cela consomme de la
batterie et suppose l'application au premier plan. Une tablette sur secteur s'en
accommode ; un téléphone dans une poche, non. Un vrai mot de réveil suppose un
satellite vocal.

**Rien n'est restreint côté application.** Masquer un réglage dans l'interface
n'empêche personne d'appeler l'API avec le même jeton. Ce qu'un appareil peut
piloter se décide dans Home Assistant — droits du compte et entités exposées —
jamais ici.

## Organisation

```
src/core/       moteur de calcul, sans React ni DOM, entièrement testé
  geo.ts        distances, caps, projection sur segment
  filters.ts    filtres médian et de Kalman, hystérésis, détection d'arrêt
  metrics.ts    métriques de sortie, tranches, agrégation des tronçons
  follow.ts     suivi de trace et recalage
  route.ts      construction et densification des circuits
  gpx.ts        lecture et écriture GPX, sans dépendance au DOM
  elevation.ts  modèle numérique de terrain
  routing.ts    calage sur les chemins
  db.ts         stockage IndexedDB
src/hooks/      géolocalisation, maintien de l'écran, enregistrement
src/components/ carte, profil altimétrique, tuiles de mesures
src/screens/    Rouler, Créer, Mes traces, détail d'une sortie

src/maison/     assistant vocal Home Assistant, application indépendante
  core/         logique pure et testée, sans React ni DOM
    url.ts      adresse de Home Assistant, contenu mixte, diagnostic CORS
    auth.ts     flux OAuth2, jetons, renouvellement
    ha.ts       client REST, agent conversationnel, services
    reponse.ts  lecture des réponses de l'agent
    phrase.ts   mot de réveil, normalisation des phrases dictées
    reglages.ts, raccourcis.ts  réglages de l'appareil
  hooks/        reconnaissance vocale, synthèse, session Home Assistant
  ecrans/       Parler, Raccourcis, Réglages

tests/          153 tests, témoins des méthodes naïves inclus
e2e/            dans un vrai navigateur : maintien de l'écran, fin de sortie,
                suivi de trace, commande envoyée à Home Assistant
scripts/        génération des icônes de l'assistant (lancé à la main)
```

Les mesures sont en unités SI dans tout le moteur (mètres, m/s, millisecondes).
La conversion pour l'affichage est isolée dans `src/core/format.ts`.
