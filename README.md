# Tile Puzzle

Un puzzle à tuiles sur de belles images libres, à jouer dans le navigateur, sur ordinateur comme sur téléphone : **https://puzzle.robinluiz.fr**

L'image est découpée en tuiles, puis mélangée. On fait glisser une tuile sur une autre pour les échanger. Deux tuiles qui se retrouvent côte à côte comme dans l'image fusionnent : elles forment un bloc, de n'importe quelle forme, qui se déplace d'un seul tenant. Le puzzle est terminé quand il ne reste qu'un seul bloc : l'image entière.

## Jouer

1. **Choisir une image** : une galerie par thème, une recherche par mot, l'image du jour de Wikimedia Commons, ou une photo importée depuis l'appareil.
2. **Choisir le découpage** : un niveau, de « Très facile » (2 × 2) à « Expert » (8 × 8), ou n'importe quel nombre de tuiles de 2 à 20 en largeur (X) et en hauteur (Y).
3. **Remettre l'image en ordre** en faisant glisser les tuiles et les blocs.

La partie en cours est conservée dans le navigateur : on la reprend depuis le menu.

### Règles des blocs

- Deux tuiles fusionnent quand elles sont voisines dans l'image **et** posées dans le même ordre sur le plateau, où qu'elles soient : la tuile de gauche à gauche, celle du haut en haut.
- Un bloc déposé ailleurs échange sa place avec ce qu'il recouvre : les tuiles recouvertes vont dans les cases qu'il libère.
- Les blocs recouverts, même en partie, restent entiers quand ils ont la place de se reloger dans les cases libres.
- Quand la place manque, le plus gros l'emporte : le bloc déplacé détache les tuiles qu'il recouvre des blocs qui ne sont pas plus gros que lui, et il est refusé par un bloc plus gros.
- Un bloc ne sort jamais du plateau.

Pendant le déplacement, la zone d'arrivée est dessinée en bleu si le dépôt est accepté, en rouge s'il est refusé.

Le plus gros bloc mal placé peut toujours être ramené à sa place : aucune position n'est sans issue.

### Commandes

| Action | Souris ou doigt | Clavier |
|---|---|---|
| Déplacer une tuile ou un bloc | glisser-déposer | |
| Nouveau mélange | Mélanger | `S` |
| Revenir au mélange de départ | Recommencer | `R` |
| Entourer en vert les tuiles à leur place | Solution | `Espace` |
| Voir l'image entière | Modèle | `M` |
| Revenir au menu | ← Menu | `Échap` |

Mélanger et Recommencer demandent une confirmation quand une partie est entamée.

## Images

Les images viennent de [Wikimedia Commons](https://commons.wikimedia.org/), parmi ses [images remarquables](https://commons.wikimedia.org/wiki/Commons:Featured_pictures) : les meilleures photos et reproductions du projet, choisies par vote de la communauté et publiées sous licences libres ou dans le domaine public.

- `src/catalog.json` liste, par thème, les identifiants des images proposées. `npm run catalog` le reconstruit depuis Commons ; les catégories retenues et les filtres (format, taille, proportions, sujets écartés) sont dans `scripts/build-catalog.ts`.
- Le jeu demande à Commons, au moment d'afficher une galerie, les adresses des vignettes et le crédit de chaque image : titre, auteur et licence sont affichés avant et pendant la partie, avec un lien vers la page de l'image.
- La recherche interroge Commons en direct, parmi les images remarquables seulement.
- Une image importée reste dans le navigateur : elle n'est envoyée nulle part.

## Développement

Node 24, TypeScript, sans framework ; esbuild assemble `src/main.ts` en `public/app.js`.

```sh
npm install
npm run dev      # serveur local avec reconstruction à chaque modification
npm test         # règles du jeu, géométrie, lecture des réponses de Commons
npm run check    # typage
npm run build    # public/app.js minifié
```

| Fichier | Rôle |
|---|---|
| `src/engine.ts` | règles : fusion, déplacement des blocs, mélange, fin de partie |
| `src/outline.ts` | contour des blocs et taille du plateau |
| `src/game.ts` | écran de jeu : dessin, glisser-déposer, commandes |
| `src/commons.ts` | Wikimedia Commons : galeries, recherche, image du jour, crédits |
| `src/store.ts` | partie en cours et images importées, dans le navigateur |
| `src/menu.ts`, `src/setup.ts`, `src/main.ts` | menu, découpage, passage d'un écran à l'autre |

## Publication

Un push sur `main` lance le workflow `CI` (typage, tests, build, essai dans un navigateur). S'il est vert, le workflow `Deploy` publie `public/` sur GitHub Pages, à l'adresse https://puzzle.robinluiz.fr, puis vérifie que le script servi est celui qu'il vient de construire.

### Statistiques de jeu

Le [tableau privé](https://puzzle-stats.robinluiz.fr/) estime le nombre de navigateurs ayant joué un coup valide depuis deux minutes, 24 heures, 7 jours ou 30 jours. La mesure est activée par défaut ; ouvrir le menu ou rester inactif ne déclenche aucun envoi. Les fenêtres glissent jusqu'à maintenant ; les données antérieures au changement de réglage ne sont pas recalculées.

`src/traffic.ts` crée un identifiant aléatoire dédié à ce jeu au premier coup valide et signale au plus un coup toutes les dix secondes. Sa validité est de 30 jours, non prolongée lors des visites suivantes. À l'expiration ou après effacement du stockage, un même navigateur peut donc être recompté. La base D1 européenne `tile-puzzle-traffic` ne contient que l'identifiant et son dernier signal. Les identifiants inactifs depuis plus de 30 jours sont exclus des compteurs et purgés chaque nuit. « Ne pas compter mon activité » arrête les envois pour ce navigateur et efface son identifiant local. Do Not Track, Global Privacy Control ou le blocage du stockage désactivent également la mesure. Le jeu fonctionne sans statistiques.

Le Worker est déployé séparément du jeu depuis la racine du dépôt avec Wrangler 4, connecté au compte du domaine :

```sh
npx wrangler@4.168.0 d1 execute DB -c traffic/wrangler.jsonc --remote --file traffic/schema.sql
npx wrangler@4.168.0 deploy -c traffic/wrangler.jsonc
npx wrangler@4.168.0 secret put ACCESS_EMAIL -c traffic/wrangler.jsonc   # installation seulement : adresse du propriétaire
```

Le tableau est derrière Cloudflare Access (Zero Trust, équipe `robinluiz`) : l'application « puzzle-stats (tableau de bord) » couvre `puzzle-stats.robinluiz.fr` et n'admet que le propriétaire, connecté par passkey ; l'application « puzzle-stats (compteur public /move) » laisse passer sans connexion les signaux du jeu. Le Worker vérifie lui-même le jeton signé qu'Access ajoute à chaque requête (signature, émetteur, application `ACCESS_AUD`, expiration, adresse `ACCESS_EMAIL`) et répond 403 sans lui. `ACCESS_AUD` change si l'application Access est recréée.

`node --test traffic/worker.test.js` exerce la collecte, le contrôle d'accès et les fenêtres sur SQLite en mémoire.

## Historique

Le jeu a d'abord été un prototype Python/Pygame (novembre 2025), conservé sous l'étiquette git `pygame-prototype`. Cette version web en reprend le déroulement (menu d'images, choix de X et Y, plateau ajusté à l'écran) et termine la mécanique de fusion prévue à l'origine.

## Licence

Le code est libre d'utilisation à des fins personnelles et éducatives. Chaque image garde sa propre licence, indiquée dans le jeu.
