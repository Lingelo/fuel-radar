---
risk: routine
status: approved
date: 2026-12-24
---

# Spec : une panne n'est plus une zone vide, un faux département ne bloque plus un pays — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 24/12/2026). Les choix ont été
> tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée (lot #58, fusionné) :
> [`docs/specs/2026-12-24-secours-espagnol-refuse-a-tort-spec.md`](docs/specs/2026-12-24-secours-espagnol-refuse-a-tort-spec.md).

## Objectif

1. Quand l'hébergeur répond en erreur, l'application le dit, garde les derniers prix connus et permet de
   réessayer. Aujourd'hui, elle affiche une zone sans station.
2. Une station mal rangée par la source ne peut plus figer les prix d'un pays entier.

Pour qui : les conducteurs qui consultent la carte sur leur téléphone, avec un réseau ou un hébergeur
capricieux, et tous ceux qui comptent sur des prix à jour.

## Constats

Vérifiés le 24/12/2026 sur `21a722f` (= `origin/main`).

- **C1 — Panne lue comme une absence (reproduit).** Vrai module `data.ts`, `fetch` simulé : une réponse 503
  donne `{"status":"absent"}`. Le nouvel essai rend `[]` sans aucune requête (1 requête au total).
- **C2 — L'hébergeur répond 404 pour un fichier inexistant**, avec un corps HTML. Un fichier de données est
  servi en `application/json`. Le statut doit donc être lu avant le type : une erreur 503 peut aussi porter
  du HTML.
- **C3 — Les autres lecteurs disent aussi quelque chose de faux pendant une panne** (lu dans le code) :

  | Écran | Aujourd'hui, si le fichier échoue sans copie |
  |---|---|
  | Liste du rayon | `fetchDepartments` rend `[]` : zone vide, ou « Moins cher » calculé sur une partie des fichiers |
  | Index des zones en échec, en Espagne ou au Portugal | confondu avec « hors des pays couverts » : zone vide |
  | Fiche station | « Station introuvable. » |
  | Historique de la fiche | « Un seul relevé sur 30 jours » (le prix du jour est ajouté à un historique vide) |
  | Tendances | courbe vide et explication « historique jeune » |
  | Favoris | « Chargement des favoris… » sans fin, ou favoris manquants sans message |
  | `meta.json` | plus d'alerte de fraîcheur ; `useMeta` ne redemande qu'au rafraîchissement suivant (30 min) |
  | Bornes (`lib/ev.ts`, même fonction recopiée) | « aucune borne », gardé en cache |

- **C4 — Une copie gardée est aujourd'hui servie en silence.** `loadFiles` accepte une lecture en échec avec
  copie comme un succès : ni message, ni moyen de réessayer.
- **C5 — Après un redémarrage de l'app, la copie existe encore mais n'est pas lue.** Le service worker garde
  les fichiers déjà lus. Sa stratégie `NetworkFirst` ne sert cette copie que si le réseau échoue ou dépasse
  5 s ; une réponse 503 est transmise telle quelle (lu dans `workbox-strategies/NetworkFirst.js`).
- **C6 — Clé parasite (reproduit).** `PT-outros` publiée une fois puis disparue : « missing departments vs the
  last publication: PT-outros ».
- **C7 — Clés possibles à partir d'un champ abîmé (reproduit).** `97400` → `974`, `98000` → `98`, district
  « Lisbon » → `PT-lisbon`, district « ??? » → `PT-`, province vide → `ES-00`, code postal `7/001` → `7/`,
  province `1/2` → `ES-1/2`. Les deux dernières contiennent un « / » : l'écriture du fichier échouerait et
  tout le pays serait refusé (déduit du code, non reproduit).
- **C8 — Aucune clé parasite publiée.** L'index en ligne porte 96 clés FR, 52 ES et 18 PT, toutes officielles.
  Aucun département d'outre-mer n'est publié.
- Suite de départ : 465 tests, tous verts.

## Décisions (tranchées en headless, avec leur trade-off)

### Lecture des fichiers

- **D1 — Une seule règle, dans un seul module** (`lib/dataFile.ts`), utilisée par `data.ts`, `deptIndex.ts`
  et `ev.ts`.

  | Réponse | Lecture |
  |---|---|
  | 404 | absent |
  | 200 en `text/html` (page de repli) | absent |
  | tout autre statut non `ok` | échec |
  | 200 d'un autre type, JSON illisible ou de mauvaise forme | échec |
  | réseau coupé | échec |

  - *Exception :* l'index des zones (`dept-bbox.json`) existe toujours. Un 404 y est un échec, sinon tout le
    pays semblerait vide.

- **D2 — Un échec n'est jamais mémorisé.** La lecture suivante refait la requête.
- **D3 — La dernière bonne copie : la mémoire, sinon le cache du service worker.** En échec et sans copie en
  mémoire, la page lit `caches.match(url)`. Cette copie est marquée périmée : elle sert à l'affichage et à la
  fiche, jamais comme lecture réussie. Elle passe les mêmes contrôles de type et de forme qu'une réponse du
  réseau.
  - *Écarté :* faire répondre le service worker avec sa copie sur 503. L'app recevrait un 200, croirait la
    lecture réussie, ne dirait rien et ne réessaierait pas.
- **D4 — Deux messages, partout les mêmes, avec « Réessayer ».**
  - Rien à montrer, ou une partie manque : message d'échec (rouge, `role="alert"`).
  - Tout est affiché mais une partie vient d'une copie : « Mise à jour impossible : derniers prix connus. »
    (neutre).
  - `meta.json` n'a pas de message propre : Réglages montre déjà « — ». Il est redemandé au prochain écran
    qui l'utilise et par « Réessayer », sur tous les écrans qui ont ce bouton.
  - Pendant un nouvel essai, un prix affiché depuis une copie garde un message : le même sur la fiche, les
    favoris et les tendances ; « Chargement… » sur la carte, qui n'a qu'une puce (D5).
- **D5 — Carte.** Une seule puce, comme aujourd'hui : échec > chargement > **derniers prix connus** >
  bienvenue > zoomez > aucun prix. Le rayon et la vue partagent la puce, et le bouton relance les deux.
  - « Derniers prix connus » passe avant « bienvenue » : sans position, celle-ci est toujours affichée et
    cacherait le message.
  - En mode Bornes, l'état du rayon carburant est ignoré.
  - Un échec **partiel** du rayon est annoncé : « Moins cher » porte alors sur une liste incomplète.
  - Avec des copies, déplacer la carte dans les mêmes fichiers ne relance rien. « Réessayer », une nouvelle
    zone ou le rafraîchissement relancent. *Trade-off :* moins de requêtes vers un hébergeur en difficulté,
    au prix d'un geste de l'utilisateur.
  - Cadrage automatique : dès que le chargement est fini avec au moins une station, ou sans échec. Après un
    échec total, il reste en attente pour cadrer après « Réessayer ». Il est abandonné si l'utilisateur déplace
    la carte entre-temps : elle ne doit pas sauter en arrière.
- **D6 — Bornes incluses.** Même défaut, même règle. Le message « Bornes indisponibles pour le moment »
  existe déjà ; il s'affiche aussi quand une partie des tuiles manque, et reçoit « Réessayer ».
  Tuile servie par une copie : « Mise à jour impossible : dernières données connues. », avec le même bouton.
  *Trade-off :* petit ajout à la demande, qui ne cite que les appelants de `data.ts`.

### Clés officielles

- **D7 — Listes officielles dans `config.mjs`** : 96 départements de métropole (01–19, 21–95, 2A, 2B) et les
  cinq d'outre-mer (971, 972, 973, 974, 976) ; provinces 01 à 52 ; les 18 districts du Portugal continental.
  - Madère et les Açores sont des régions autonomes, pas des districts : publiées si la source en donne,
    jamais obligatoires.
- **D8 — Seule une clé officielle est obligatoire.** Le contrôle ignore les autres clés précédentes. Le texte
  du refus ne change pas.
- **D9 — Une station sous une clé non officielle reste publiée**, sous cette clé, à sa vraie position. L'app
  trouve les fichiers par l'index des positions, pas par le nom : la station est visible sur la carte et dans
  la liste.
  - *Écarté :* la rattacher au département le plus proche. Ce serait inventer une donnée.
- **D10 — Champ illisible : une clé de rebut connue et sûre.** FR `00` (code postal qui n'a pas cinq
  chiffres), ES `ES-00` (province qui n'a pas un ou deux chiffres), PT `PT-outros` (district vide ou sans
  lettre). Plus de « / » dans un nom de fichier.
- **D11 — Un code postal d'outre-mer sur une station de métropole va sous `00`.** Inverser deux chiffres de
  `79400` donne `97400`, donc `974`, une clé officielle : la faute corrigée, la France serait bloquée. Règle :
  une des cinq clés d'outre-mer de D7 et latitude au-dessus de 40° (ces cinq départements sont sous 20°).
  Saint-Pierre-et-Miquelon (`975`) n'en fait pas partie : clé non officielle, publiée telle quelle.
  - *Limite :* l'historique de cette station reste rangé sous `974` et n'apparaît pas sur sa fiche tant que
    la source n'est pas corrigée.
- **D12 — Rien ne disparaît en silence.** Chaque run publié dit, en `notice` et dans le résumé du job :
  - les clés non officielles présentes, avec leur nombre de stations ;
  - celles qui ont disparu depuis la publication précédente, et ce que sont devenues leurs stations :
    rangées sous quelle clé, ou absentes de la source (avec leur identifiant). Il faut pour cela relire le
    fichier en ligne de la clé disparue. Si cette lecture échoue, le résumé dit « devenir inconnu » et la
    publication continue.
  - Ces données vont dans le fichier de statut du run, pas dans `meta.json`, qui est un contrat public.

## Exigences

- **R1 (`lib/dataFile.ts`, nouveau)** : `readDataFile(url)` applique D1. Type commun
  `DataRead<T> = ok | absent | error + cached`.
- **R2 (`data.ts`, `deptIndex.ts`)** : D2 et D3 pour stations, historiques, méta et index. Les fichiers de
  stations doivent être des tableaux, les autres des objets. Plus aucun appelant ne reçoit `[]` ou `{}` à la
  place d'un échec : les fonctions `fetch…` qui aplatissent un échec sont retirées avec leur dernier appelant.
- **R3 (`viewportStations.ts`, `useViewportStations`, `useNearbyStations`, `MapScreen`)** : D4 et D5.
  `loadFiles` rend en plus `stale: string[]` ; `failed` garde son sens. Index en échec : échec du rayon, même
  si le géocodage français de secours a trouvé un département (les voisins restent inconnus).
- **R4 (fiche, historique, favoris, tendances)** : un composant commun pour les deux messages. « Station
  introuvable » et « Un seul relevé » ne s'affichent que si toutes les lectures ont abouti. Un historique
  absent (404, normal en ES et PT) ne change pas.
- **R5 (`useMeta`)** : un échec ne marque pas la version comme lue.
- **R6 (`ev.ts`, `useNearbyEvStations`, `MapScreen`)** : D6.
- **R7 (`config.mjs`, `validate.mjs`)** : D7 et D8.
- **R8 (`france.mjs`, `iberia.mjs`)** : D10 et D11.
- **R9 (`publish.mjs`, `meta.mjs`, `finalize-meta.mjs`)** : D12. Texte distant échappé, comme le reste du
  résumé.
- **R10 (textes)** : français, espagnol, portugais et anglais.
- **R11 (documentation)** : README racine et `apps/web/README.md`.
- **R12 (inchangé)** : `apps/android`, `public/data`, workflows, service worker, seuils et sources.

## Commandes

Depuis la racine du dépôt.

```
Suite          npm --prefix apps/web test
Un fichier     node --test apps/web/scripts/test/<nom>.test.mjs
Lint           npm --prefix apps/web run lint
Types          cd apps/web && npx tsc -b
Build          npm --prefix apps/web run build
Bout en bout   npm --prefix apps/web run test:e2e      (Chromium : npm --prefix apps/web run test:e2e:install)
Tests du push  node --test .github/checks/
```

## Structure touchée

```
apps/web/src/lib/         dataFile.ts (nouveau), data.ts, deptIndex.ts, viewportStations.ts, stationHistory.ts, ev.ts
apps/web/src/hooks/       useNearbyStations.ts, useViewportStations.ts, useMeta.ts, useNearbyEvStations.ts
apps/web/src/components/  LoadNotice.tsx (nouveau)
apps/web/src/screens/     MapScreen, StationDetailScreen, FavoritesScreen, TrendsScreen
apps/web/src/i18n/        messages.ts
apps/web/scripts/lib/     config.mjs, validate.mjs, france.mjs, iberia.mjs, publish.mjs, meta.mjs
apps/web/scripts/         finalize-meta.mjs
apps/web/scripts/test/    data-reads, render-load, official-keys (nouveaux) ; viewport-stations, publish, meta
apps/web/e2e/             load-failure.spec.ts (nouveau)
```

## Style de code

Celui du dépôt : modules purs, réseau injecté ou simulé, commentaires en anglais qui donnent le **pourquoi**,
titres de tests en français.

```ts
/**
 * Status first: an error page can carry any content type. Only a 404 — or the
 * HTML fallback page of a static host — means « this file does not exist ».
 */
if (res.status === 404) return { found: false };
if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
```

## Stratégie de test

- **Vrai module, faux réseau.** `data.ts` lit `import.meta.env` : il est chargé par Vite (`ssrLoadModule`,
  comme `render-age.test.mjs`), avec `fetch` et `caches` simulés et un module neuf par test.
- **Rendu** des messages par `react-dom/server`, dans les quatre langues.
- **Pipeline** : `validateCountry` et `runCountry`, avec un faux site en ligne, pour les trois pays.
- **Bout en bout** : erreurs 503 simulées dans Chromium, bureau et téléphone.
- Aucun test existant n'est retiré ni affaibli.

## Critères de réussite (chacun avec sa commande)

| # | Critère | Vérification |
|---|---|---|
| S1 | **503 puis 200** : échec, puis stations lues, deux requêtes. Même chose pour 500, 429, 403, JSON illisible et réseau coupé | `node --test apps/web/scripts/test/data-reads.test.mjs` |
| S2 | **404 et page HTML de repli** : absent, une seule requête dans la même génération | `node --test apps/web/scripts/test/data-reads.test.mjs` |
| S3 | **Dernière bonne copie** : 503 après une lecture réussie rend la copie de mémoire ; après redémarrage, celle du cache du navigateur ; `caches` absent ou en erreur : échec sans plantage | `node --test apps/web/scripts/test/data-reads.test.mjs` |
| S4 | **Historiques, méta, index et bornes** : même règle, nouvel essai = nouvelle requête | `node --test apps/web/scripts/test/data-reads.test.mjs` |
| S5 | **Puce de la carte** : échec du rayon ou de la vue, partiel ou total, et derniers prix connus, dans l'ordre de D5 ; rayon ignoré en mode Bornes ; règle de cadrage | `node --test apps/web/scripts/test/viewport-stations.test.mjs` |
| S6 | **Messages** : échec et derniers prix connus dans les quatre langues, avec le bouton ; historique en échec : jamais « Un seul relevé » | `node --test apps/web/scripts/test/render-load.test.mjs` |
| S7 | **Clé parasite disparue : acceptée**, pays publié, fichier et entrée d'index retirés, en FR, ES et PT | `node --test apps/web/scripts/test/official-keys.test.mjs` |
| S8 | **Vrai département disparu : refusé**, avec le même texte et la même commande, en FR, ES et PT ; parasite et vrai disparus ensemble : refusé, seul le vrai est cité | `node --test apps/web/scripts/test/official-keys.test.mjs apps/web/scripts/test/publish.test.mjs` |
| S9 | **Listes officielles** : 101 FR, 52 ES (égales à `ES_PROVINCE_CODES`), 18 PT ; toutes les clés de `dept-bbox.json` sont officielles | `node --test apps/web/scripts/test/official-keys.test.mjs` |
| S10 | **Aucune station perdue** : champs abîmés de C7 publiés sous une clé sûre, total inchangé ; `97400` en métropole sous `00` | `node --test apps/web/scripts/test/official-keys.test.mjs` |
| S11 | **Résumé du job** : clés non officielles présentes et disparues, devenir des stations, « devenir inconnu » si la relecture échoue ; rien quand tout est officiel | `node --test apps/web/scripts/test/meta.test.mjs apps/web/scripts/test/official-keys.test.mjs` |
| S12 | **Parcours utilisateur** : 503 sur une zone, sur le rayon, sur l'index et sur la fiche : message, puis « Réessayer » affiche les stations. 503 après un chargement réussi : les épingles restent, « derniers prix connus » s'affiche, « Réessayer » l'efface | `npm --prefix apps/web run test:e2e` |
| S13 | **Périmètre** (R12) intact | `git diff --quiet $(git merge-base origin/main HEAD) -- apps/android apps/web/public/data apps/web/vite.config.ts .github` |
| S14 | Suite, lint, types, build et tests du push verts | `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b) && npm --prefix apps/web run build && node --test .github/checks/` |

## Limites (Toujours / Demander / Jamais)

- **Toujours :** test rouge avant le code ; un message dit ce qui a échoué et comment réessayer ; une station
  publiée garde sa vraie position.
- **Demander d'abord :** (en headless : trancher, noter dans la spec) changer un seuil, le format des fichiers
  publiés ou le service worker.
- **Jamais :** estimer un prix ; donner une nouvelle date à un ancien prix ; ajouter une source ; toucher
  `apps/android` ; lire ou afficher `DATA_PUSH_KEY` ; affaiblir un test ; pousser sur `main` ; `--force`.

## Hors périmètre (différé)

1. **Application Android.** Sa lecture des erreurs n'a pas été examinée.
2. **Copie servie par le service worker quand le réseau est coupé.** L'app reçoit un 200 et ne peut pas dire
   que la copie est ancienne ; les prix portent leur date. Comportement existant, non cité par la demande.
3. **Favoris loin de la position.** Ils restent sur « Chargement des favoris hors du rayon courant… » même
   sans panne : seuls les fichiers proches sont cherchés. Défaut distinct.
4. **Réessai automatique.** Le bouton et le rafraîchissement existant suffisent à la demande.

## Limites connues

- Une page HTML servie en 200 à la place d'un fichier est lue comme une absence, comme le veut la demande.
  Notre hébergeur répond 404 dans ce cas (C2).
- Aucun seuil ne limite le nombre de stations sous une clé non officielle : elles restent visibles, et le
  résumé donne leur nombre.

## Notes de construction (écarts au plan)

- **Le cache vit dans `dataFile.ts`, pas dans `data.ts`.** Stations, historiques, méta, index et bornes
  partagent `createDataStore` : la règle D1-D3 n'est écrite qu'une fois. Une lecture lente ne remplace jamais
  une lecture plus récente.
- **Un 404 suivi d'un 503 est un échec sans copie.** Une absence n'est pas une copie : l'app ne sait plus si le
  fichier existe.
- **`ev/meta.json` suit la règle de l'index** : il existe toujours, son 404 est un échec. Une tuile en 404 reste
  une zone sans borne.
- **Index des zones lu depuis une copie** : les stations s'affichent avec « derniers prix connus ». Station non
  trouvée dans ce cas : échec, pas « introuvable », car une zone peut manquer à la copie.
- **Vue trop large** : « Zoomez » passe devant « derniers prix connus » pour les épingles de la vue, qui ne sont
  alors plus mises à jour.
- **Cadrage après un échec partiel** : la carte se cadre tout de suite sur les stations lues, puis ne bouge plus.
  À Bayonne, `64.json` en panne laisse les stations des Landes (`40.json`). Seul un échec total attend
  « Réessayer ».
- **Deux modules purs ajoutés** : `stationLookup.ts` (recherche d'une station pour la fiche) et `loadNotices.ts`
  (choix du message des favoris et des tendances).
- **`history.mjs` touché en plus** : il retire les espaces du code postal comme `france.mjs`, sinon l'historique
  et la station seraient rangés sous deux clés.
- **Relecture d'une clé disparue** : deux essais par fichier, une minute au plus pour toutes. Au-delà, « devenir
  inconnu ».
- **Favoris (revue du 24/12/2026)** : l'écran se déduit du dernier chargement *terminé* du rayon (`lastRead`).
  Avant, l'avertissement « derniers prix connus » disparaissait pendant « Réessayer », et les mêmes fichiers
  étaient demandés deux fois pendant une panne.
- **Index des zones contrôlé jusqu'aux valeurs** (quatre nombres par zone, au moins une zone) : il est gardé
  toute la session, une réponse de maintenance en JSON aurait laissé la carte vide sans message.
- **Copie après redémarrage, vérifiée à la main** (24/12/2026) : build de production, vrai service worker,
  serveur local passé en 503. La fiche s'affiche depuis la copie avec « derniers prix connus », puis
  « Réessayer » efface le message. Les e2e bloquent le service worker : ce cas n'est pas rejoué par la CI.
- **Non vérifié** : aucune vraie erreur 503 de l'hébergeur n'a été provoquée ; le résumé du job n'a pas été vu
  sur un vrai run GitHub.

## Questions ouvertes

Aucune qui bloque. À confirmer en revue : l'ajout des bornes (D6) et la règle de latitude (D11).
