---
risk: routine
status: approved
date: 2026-12-23
---

# Spec : un historique sans point inventé, une carte qui se recharge — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 23/12/2026). Les choix ci-dessous
> ont été tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée (lot #55) :
> [`docs/specs/2026-12-23-age-reel-source-prix-spec.md`](docs/specs/2026-12-23-age-reel-source-prix-spec.md).

## Objectif

Deux constats d'Angelo après la PR #55 :

- **D1 — La fiche se contredit.** Sur une station dont le dernier relevé date de plusieurs jours, le
  graphique place une barre « Aujourd'hui » avec la valeur de ce relevé, et la variation « / 7 j »
  est calculée à partir de ce point. La ligne de prix, elle, dit bien que le relevé est ancien.
- **D2 — La carte ne suit pas.** Après une recherche (Bayonne), si l'on fait glisser la carte vers
  l'Espagne, aucune station n'apparaît pour la nouvelle zone. Dézoomer n'en montre pas plus.

Pour qui : le conducteur qui suit un long trajet sur la carte (France → Espagne) et celui qui veut
comprendre l'évolution d'un prix.

Ce que l'utilisateur doit constater après ce lot :

1. le graphique de la fiche ne montre que des relevés réels, chacun à sa vraie date ; aucune date
   sans relevé ne porte de point ;
2. la variation affichée compare deux relevés réels et dit de quand à quand ; sans relevés
   suffisants, elle n'est pas affichée ;
3. en déplaçant ou en dézoomant la carte, y compris après une recherche et au passage d'une
   frontière, les stations de la zone visible se chargent ; un indicateur discret le dit pendant le
   chargement, et un message clair le dit en cas d'échec.

## Constats (lus dans le code le 23/12/2026, base `main` = `239daf1`)

### Graphique (D1)

- **C1 — Le libellé « Aujourd'hui » est écrit en dur.** `PriceTrendBars.tsx:52` affiche
  `t('time.today')` sous la dernière barre, quelle que soit sa date. La première barre porte un jour
  de semaine (`weekday: 'short'`), sans date.
- **C2 — Les barres sont équidistantes.** Elles ne sont pas placées à leur date. Sept relevés
  étalés sur un mois ressemblent à sept jours consécutifs.
- **C3 — Repli sur le prix courant.** `StationDetailScreen.tsx:152-157` (`sevenDayPoints`) : sans
  historique, la fiche fabrique une barre à partir de `station.fuels[fuel]`. L'historique par
  station n'existe que pour la France (`generate-history.mjs`, `history/{dept}.json`). **Toutes les
  fiches ES et PT** passent donc par ce repli, qui finit étiqueté « Aujourd'hui » (C1).
- **C4 — La variation « / 7 j » compte des relevés, pas des jours.** `trendDelta`
  (`StationDetailScreen.tsx:164-170`) compare le dernier relevé à celui situé 7 relevés plus tôt.
  Mesure sur la copie de `history/64.json` du dépôt : les 8 derniers relevés d'une station couvrent
  **27 jours en médiane, 106 au maximum** (script de sonde, 117 stations). Le titre « Tendance 7
  jours » est donc faux pour la plupart des stations françaises aussi.
- **C5 — Le pipeline n'invente rien.** `parseHistoryLines` (`scripts/lib/history.mjs`) garde un
  prix par jour de `maj`, daté `YYYY-MM-DDT12:00:00Z`. `fetchDeptHistory` (`data.ts:134-144`) le
  renvoie tel quel. Le défaut est entièrement côté écran.
- **C6 — Le prix courant peut être plus récent que l'historique.** L'historique est fusionné une
  fois par jour (flux de la veille) ; `station.fuels[fuel]` est rafraîchi par le robot toutes les
  ~2 h. Le relevé courant est un relevé réel, à sa date `d` (`YYYY-MM-DD`).

### Carte (D2)

- **C7 — Les stations ne sont chargées qu'autour de la position.** `useNearbyStations` charge les
  fichiers qui recouvrent le cercle `userLocation` + `max(radiusKm, 15)` (rayon de 1 à 30 km).
  Aucun événement de carte (`moveend`, `zoomend`) n'est écouté dans `MapScreen.tsx`.
- **C8 — Règle R1 du lot du 13/12** ([spec](docs/specs/2026-12-13-corrections-rapport-spec.md)) :
  la liste, le badge « Moins cher », les couleurs et la puce « N km » portent sur **le rayon autour
  de la position recherchée** ; déplacer la carte ne change pas la liste (commentaire
  `MapScreen.tsx:578-580`). Cette règle est gardée (A6).
- **C9 — `userLocation` pilote tout.** `MapRecenter` (flyTo), `FitToNearest` (`fitKey`), l'origine
  de l'itinéraire, le partage de zone et les distances en dépendent. Le modifier au déplacement
  créerait des boucles de cadrage.
- **C10 — Les échecs sont muets.** `fetchDepartment` (`data.ts:57-68`) renvoie `[]` sur erreur
  réseau sans copie en cache ; `fetchDeptBbox` renvoie `null`. Un échec ressemble donc à « aucune
  station ».
- **C11 — Volume.** 166 fichiers, 7 Mo au total, 39 Ko en médiane, 210 Ko au plus (mesuré sur
  `public/data/departments`). `StationsCluster` reconstruit toutes les épingles quand son tableau
  `priced` change d'identité.
- **C12 — Index disponible.** `findOverlappingDepts(index, bbox)` (`deptIndex.ts`) accepte déjà un
  rectangle quelconque. `dept-bbox.json` couvre FR, ES (`ES-xx`) et PT (`PT-xx`).

### Outillage

- **C13 — Pas de navigateur de test.** Aucun Playwright ni équivalent dans `apps/web`. Les modules
  purs `.ts` se testent par `node --test` (type stripping) ; les composants par rendu SSR via
  `ssrLoadModule` de Vite (`render-age.test.mjs`). `ci.yml` lance lint, `npm test` et build.

## Décisions (tranchées en headless, avec leur trade-off)

### Graphique

- **A1 — Une seule série de relevés, dans un module pur.** `readingSeries(history, current)`
  (`src/lib/stationHistory.ts`) :
  - fusionne l'historique `[[epoch, prix]]` et le relevé courant `{ p, d }` placé à **son** jour
    `d` (convention du pipeline : midi UTC) ;
  - un relevé par jour ; le même jour, le relevé courant l'emporte (il est le plus récent) ;
  - trié par date ; prix non fini ou ≤ 0, date illisible : relevé ignoré ;
  - **n'utilise jamais `now` comme date d'un point.**
- **A2 — Fenêtre de 30 jours, axe jusqu'à aujourd'hui.** Le graphique montre les relevés des
  30 derniers jours. L'axe des temps va de J−30 à aujourd'hui ; chaque point est placé à sa date ;
  les deux bornes de l'axe portent une vraie date (« 23 nov. », « 23 déc. »), jamais « Aujourd'hui ».
  Le titre devient « Historique 30 jours ({carburant}) ».
  - *Pourquoi 30 j :* C4 montre qu'une fenêtre de 7 jours contiendrait souvent 1 ou 2 relevés.
  - *Pourquoi l'axe jusqu'à aujourd'hui :* le vide entre le dernier point et le bord droit montre
    l'âge du relevé, sans rien inventer. *Trade-off :* une station au relevé de 20 jours a une courbe
    tassée à gauche.
- **A3 — États vides honnêtes.**
  - aucun relevé du tout → « Pas d'historique disponible » (clé existante) ;
  - aucun relevé dans les 30 jours → « Aucun relevé sur 30 jours (dernier : {date}) » ;
  - un seul relevé dans la fenêtre (cas de toutes les fiches ES/PT, C3) → le point seul et
    « Un seul relevé sur 30 jours : {date} ».
- **A4 — Variation entre deux relevés visibles.** `priceVariation(series, now)` :
  - `to` = dernier relevé de la fenêtre ;
  - `from` = dernier relevé de la fenêtre daté d'au moins 7 jours avant `to` ;
  - pas de `from` (moins de 2 relevés, ou tous à moins de 7 jours de `to`) → `null`, rien n'est
    affiché ;
  - `delta = round3(to.p − from.p)` ; libellé « {delta} du {from} au {to} » (« −0,045 € du 3 déc.
    au 12 déc. ») ; `delta = 0` → « Stable du {from} au {to} », icône neutre.
  - *Trade-off :* la variation n'est plus « sur 7 jours » exactement ; elle couvre au moins 7 jours
    et dit lesquels. C'est ce que demande Angelo (« indique sur quelle période »).
- **A5 — Nouveau composant, `PriceTrendBars` supprimé.** `StationHistoryChart` (SVG) affiche la
  vue renvoyée par une fonction pure `historyChartView(series, now, localeTag)` : points (x, y,
  date, prix), bornes de l'axe, étiquettes de prix, état vide. Chaque point a sa date et son prix
  dans un `<title>` ; le premier et le dernier prix sont écrits ; un résumé `sr-only` (« N relevés du
  X au Y, de A € à B € ») sert les lecteurs d'écran. Le composant n'appelle pas `useI18n` (rendu SSR
  sans provider, règle R5 bis du lot #55) : textes et dates arrivent déjà formatés.
  - *Pourquoi pas `PriceChart` :* il sert l'écran Tendances (multi-séries, curseur). Le modifier
    pour la fiche ferait courir un risque de régression à un écran hors du périmètre.

### Carte

- **A6 — Deux ensembles, la règle R1 gardée.**
  - **Le rayon** (inchangé, R1) : liste, « Moins cher », couleurs des stations du rayon, « N km »,
    cadrage automatique.
  - **La vue** (nouveau) : les épingles montrent en plus les stations des fichiers qui recouvrent la
    zone visible, mêmes filtres (carburant, marques, 24 h/24). Elles s'ouvrent comme les autres
    (popover, fiche, itinéraire) ; la distance affichée est celle depuis la position recherchée, et
    sans position, aucune distance n'est affichée.
  - Les épingles hors rayon sont colorées par rapport à l'ensemble de la vue ; celles du rayon
    gardent leur couleur de rayon.
  - *Pourquoi :* « dézoomer » ne peut pas être satisfait par un rayon autour d'un point (30 km au
    plus) ; et faire suivre la liste au déplacement re-litigerait R1, que le lot du 13/12 a fixée
    pour un défaut réel.
  - *Trade-off :* deux échelles de couleur peuvent se côtoyer au bord du cercle. Le badge
    « Moins cher » reste celui du rayon.
- **A7 — Jamais `setUserLocation` au déplacement (C9).** L'état « zone chargée » est séparé.
- **A8 — Chargement par la vue, borné.** Fonction pure `viewportPlan(index, bounds)` :
  - fichiers dont le rectangle recoupe la vue (`findOverlappingDepts`) ;
  - plus de **12 fichiers** → `tooWide` : rien n'est chargé, message « Zoomez pour afficher les
    stations ». 12 fichiers ≈ 0,5 Mo en médiane (C11) ;
  - déclenché par `moveend`/`zoomend` (donc aussi après un flyTo ou un cadrage), avec un **délai de
    350 ms** après le dernier événement ;
  - une réponse obsolète (vue changée entre-temps) est ignorée (numéro de séquence) ;
  - les épingles déjà affichées restent pendant le chargement, en cas d'échec **et en `tooWide`** :
    dézoomer au-delà du seuil arrête les nouveaux chargements, n'efface rien (sinon les stations
    disparaîtraient au dézoom, le défaut même) ;
  - l'ensemble des épingles ne change que quand la **liste des fichiers** change, pas à chaque
    petit déplacement (C11) : on garde toutes les stations des fichiers chargés, sans filtrer par la
    vue (markercluster ne dessine que ce qui est visible).
  - *Trade-off :* le seuil de 12 fichiers vaut pour tous les écrans ; sur un grand écran, il faut
    zoomer un cran de plus.
- **A9 — Un échec se voit (C10).** Fonction pure `loadFiles(keys, fetchOne)` →
  `{ stations, failed }` : un fichier est en échec si sa requête a échoué **et** qu'aucune copie
  n'est en cache ; un 404 n'est pas un échec (fichier absent = zone sans station). L'index
  indisponible est un échec. `fetchDepartment` garde son comportement pour les autres appelants.
- **A10 — Un seul message d'état à la fois.** Les puces existantes (chargement du rayon, « aucune
  station pour ce carburant », bienvenue) et les nouvelles occupent la même place. Une fonction pure
  `mapStatus(...)` choisit la seule à afficher, par priorité :
  1. échec de la vue → « Impossible de charger les stations de cette zone. » + bouton
     « Réessayer » (`role="alert"`) ;
  2. chargement (rayon ou vue) → « Chargement des stations… » (`role="status"`, `aria-live`) ;
  3. sans position (`!hasLocation`) → la bienvenue existante (premier lancement à zoom 6, qui est
     `tooWide` : la bienvenue doit gagner) ;
  4. `tooWide` → « Zoomez pour afficher les stations » ;
  5. les autres messages existants, inchangés.

  Quand la vue est en `error`, l'état vide de la liste dit l'échec (« Impossible de charger… »)
  au lieu de « aucune station dans N km ».
- **A13 — La fiche d'une épingle hors rayon s'ouvre.** Aujourd'hui la fiche ne cherche la station
  que dans les fichiers autour de `userLocation`, puis en Île-de-France
  (`StationDetailScreen.tsx:89-102`) : une station de Gipuzkoa ouverte depuis Bayonne donnerait
  « Station introuvable ». La fiche cherche d'abord dans les fichiers **déjà chargés** (cache de
  `data.ts`), par une fonction pure `findLoadedStation(files, id)` qui renvoie la station et la clé
  de son fichier (utilisée aussi pour l'historique), puis garde le parcours actuel en repli.
  - *Trade-off :* un lien partagé ouvert à froid vers une station hors du rayon reste introuvable
    (défaut antérieur, Hors périmètre).
- **A11 — Mode Bornes inchangé.** Le chargement par la vue ne tourne qu'en mode Carburants. En mode
  Bornes, aucune requête de vue n'est faite (Hors périmètre).

### Tests

- **A12 — Playwright, nouvelle devDependency.** La demande exige un test de bout en bout ; aucun
  outil ne le permet aujourd'hui (C13). On ajoute `@playwright/test` (1.66.x, version vue sur npm le
  23/12/2026) et Chromium seulement.
  - Tests dans `apps/web/e2e/`, hors du glob `scripts/test/*.test.mjs` ; script `npm run test:e2e`.
  - Serveur : `vite` en mode dev (pas de service worker, base `/`), lancé par `webServer`.
  - Tous les hôtes externes sont simulés par `page.route` : photon et api-adresse (Bayonne), tuiles
    (PNG vide), OSRM (refusé). Les fichiers de données sont ceux de `public/data` du dépôt ;
    les assertions ne dépendent pas d'un nombre exact de stations (le robot réécrit ces fichiers).
  - **CI :** un job `e2e` **bloquant** dans `ci.yml` (`npx playwright install --with-deps
    chromium`, puis `npm run test:e2e`). `ci.yml` n'est pas un workflow de données.
  - *Trade-off :* +1 dépendance de dev et ~1 à 2 min de CI. La porte Kaizen (`npm test`) ne lance pas
    l'e2e (navigateur, durée) ; elle reste sur les tests unitaires.
  - Si le navigateur ne peut pas être téléchargé dans la session de build, la session **le dit** et
    ne prétend pas que le test passe ; le job CI le prouvera.

## Exigences

- **R1 (`stationHistory.ts`, pur)** : `readingSeries`, `historyWindow`, `priceVariation`,
  `historyChartView`, selon A1 à A5. Dates formatées par `Intl` avec `timeZone: 'UTC'` (les relevés
  sont à midi UTC : le jour ne bouge pas, quel que soit le fuseau).
- **R2 (fiche)** : `StationDetailScreen` utilise R1 pour le graphique et pour la variation de chaque
  carburant. `sevenDayPoints`, `trendDelta` et `PriceTrendBars.tsx` disparaissent. L'âge du prix
  reste affiché à côté de la variation (C5 du lot #55).
- **R3 (`viewportStations.ts`, pur)** : `viewportPlan`, `loadFiles`, `viewportPins` (stations de la
  vue hors rayon, filtrées et colorées selon A6), `mapStatus` (A10).
- **R4 (hook)** : `useViewportStations(bounds, enabled)` → `{ stations, status, retry }`, avec
  `status` ∈ `idle | loading | ready | tooWide | error`, selon A8 et A9.
- **R5 (carte)** : un composant `ViewportWatcher` (`useMapEvents`) remonte la vue à chaque
  `moveend`/`zoomend` et au premier affichage. `MapScreen` fusionne rayon et vue pour les épingles
  (A6), garde R1 pour la liste, et affiche la puce d'A10. Chaque épingle porte
  `data-station-id` (utile à l'e2e et inoffensif).
- **R6 (i18n)** : chaque clé nouvelle ou modifiée (`station.trend30d`, `station.variation`,
  `station.variationStable`, `station.historySingle`, `station.historyNoneRecent`,
  `map.viewportTooWide`, `map.viewportError`, `map.retry`) existe en fr, es, pt et en, avec les
  mêmes `{placeholders}`. Les clés devenues inutiles (`station.trend7d`, `station.perWeek`) sont
  retirées des 4 langues.
- **R7 (e2e et CI)** : A12. Navigateurs dans `apps/web/.playwright-browsers/`
  (`PLAYWRIGHT_BROWSERS_PATH`, ignoré par git) : le dossier par défaut, hors du worktree, n'est pas
  accessible en écriture dans la session de build.
- **R7 bis (fiche hors rayon)** : A13 ; `findLoadedStation` vit dans un module pur
  (`viewportStations.ts`), `data.ts` n'expose que la lecture du cache.
- **R8 (inchangé)** : pipeline (`apps/web/scripts/lib/`, `apps/web/scripts/*.mjs`), workflows de
  données (`update-data.yml`, `update-ev.yml`, `deploy.yml`), `apps/android`, `PriceChart.tsx`,
  `TrendsScreen.tsx`, `useNearbyStations.ts` et `stationList.ts` (R1).

## Commandes

```
Tests unitaires (suite)   npm --prefix apps/web test
Un fichier de test        node --test apps/web/scripts/test/<nom>.test.mjs
Bout en bout              npm --prefix apps/web run test:e2e
Navigateur (une fois)     cd apps/web && PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers npx playwright install chromium
                          (le script test:e2e fixe la même variable)
Lint                      npm --prefix apps/web run lint
Types                     cd apps/web && npx tsc -b
Build                     npm --prefix apps/web run build
Tests du push (existants) node --test .github/checks/
```

## Structure touchée

```
apps/web/src/lib/stationHistory.ts           nouveau, pur (A1-A5)
apps/web/src/lib/viewportStations.ts         nouveau, pur (A6, A8-A10)
apps/web/src/hooks/useViewportStations.ts    nouveau (A8, A9)
apps/web/src/components/StationHistoryChart.tsx  nouveau (A5)
apps/web/src/components/PriceTrendBars.tsx   supprimé
apps/web/src/screens/StationDetailScreen.tsx graphique + variation
apps/web/src/screens/MapScreen.tsx           ViewportWatcher, épingles rayon ∪ vue, puce d'état
apps/web/src/lib/data.ts                     fetchDepartment rend compte de l'échec (A9), sans changer son contrat
apps/web/src/i18n/messages.ts                R6
apps/web/scripts/test/station-history.test.mjs   nouveau
apps/web/scripts/test/viewport-stations.test.mjs nouveau
apps/web/scripts/test/render-history.test.mjs    nouveau (SSR)
apps/web/e2e/map-viewport.spec.ts            nouveau (Playwright)
apps/web/playwright.config.ts                nouveau
apps/web/package.json, package-lock.json     @playwright/test, script test:e2e
apps/web/.gitignore (ou .gitignore racine)   .playwright-browsers/, test-results/, playwright-report/
apps/web/src/components/StationPopover.tsx, StationCard.tsx  distance optionnelle (A6)
apps/web/eslint.config.js, tsconfig*.json    seulement si e2e/ doit y être déclaré
.github/workflows/ci.yml                     job e2e bloquant
```

## Style de code

Le style du dépôt s'applique : modules purs sans import de valeur React, imports `.ts` explicites,
commentaires qui donnent le **pourquoi**, tests `node:test` + `assert/strict` avec des titres en
français.

```ts
/** A4 : deux relevés réels de la fenêtre, au moins 7 jours d'écart ; sinon rien. */
export function priceVariation(series: readonly Reading[], now: number): Variation | null {
  const shown = historyWindow(series, now);
  const to = shown.at(-1);
  if (!to) return null;
  const from = shown.findLast((r) => r.t <= to.t - 7 * DAY);
  if (!from) return null;
  return { delta: round3(to.p - from.p), from, to };
}
```

## Stratégie de test

- **Logique pure** (`station-history.test.mjs`). Horloge fixe `NOW = 2026-12-23T20:00:00Z` (même jour
  à Paris et en UTC). Cas :
  - historique vide + relevé courant (fiche ES/PT) → 1 relevé à la date `d`, jamais à `NOW` ;
  - relevé courant plus récent / du même jour / plus ancien que le dernier point d'historique ;
  - doublons d'epoch, prix invalides, `d` illisible ;
  - dernier relevé vieux de 20 jours → aucun point à une date sans relevé ; vieux de 40 jours →
    état « aucun relevé sur 30 jours » avec sa date ;
  - variation : exemple chiffré de bout en bout ; relevés tous à moins de 7 jours → `null` ;
    1 relevé → `null` ; `delta = 0` → stable ; `from` hors fenêtre → ignoré ;
  - **rejeu de D1** : station au dernier relevé du 15/12, `NOW` le 23/12 → le dernier point est
    daté du 15/12, aucune étiquette n'est « Aujourd'hui », la borne droite est le 23 déc. ;
  - les 4 langues ont les mêmes placeholders pour chaque clé de R6.
- **Rendu SSR** (`render-history.test.mjs`, même harnais que `render-age.test.mjs`) :
  `StationHistoryChart` rend un cercle par relevé, aucun texte « Aujourd'hui »/« Today »/« Hoy »/
  « Hoje », le résumé `sr-only`, et les deux états vides.
- **Carte, logique pure** (`viewport-stations.test.mjs`) :
  - `viewportPlan` sur un index fixture et sur le `dept-bbox.json` du dépôt : la vue de Bayonne
    contient `64` ; la vue décalée sur Saint-Sébastien contient `ES-20` ; la France entière →
    `tooWide` ;
  - `loadFiles` : succès, 404 (pas d'échec), erreur réseau avec et sans cache ;
  - `viewportPins` : exclut les stations du rayon (pas de doublon), applique les filtres, distance
    `null` sans position ;
  - `mapStatus` : ordre de priorité d'A10, dont « sans position + `tooWide` → bienvenue » ;
  - `findLoadedStation` : trouve une station ES dans les fichiers chargés et renvoie sa clé ;
    absente → `null`.
- **Bout en bout** (`e2e/map-viewport.spec.ts`, Playwright, Chromium, 1280×800 et 390×844) :
  1. recherche « Bayonne » → des épingles apparaissent ;
  2. glisser la carte vers le sud-ouest jusqu'à l'Espagne → une requête `departments/ES-*.json`
     part, et au moins une épingle de station espagnole (`data-station-id` d'une station de
     `ES-*.json`) est dans la vue ;
  3. réponse ES retardée de 1,5 s → « Chargement des stations… » visible, puis disparaît ;
  4. réponses ES en échec réseau → message d'échec et « Réessayer » ; on rétablit, on clique →
     les épingles espagnoles apparaissent ;
  5. dézoomer jusqu'à `tooWide` → « Zoomez pour afficher les stations », et les épingles déjà là
     restent ; rezoomer → épingles ;
  6. ouvrir la fiche d'une épingle espagnole hors rayon → la fiche s'affiche (pas « Station
     introuvable »).

  Les épingles sont regroupées (markercluster) jusqu'au zoom 15 (`disableClusteringAtZoom: 15`) :
  un marqueur regroupé n'est pas dans le DOM. Les assertions `data-station-id` se font donc après
  un zoom ≥ 15 sur la zone, ou portent sur « épingle ou groupe » ; choix fait au build.
- **Non-régression** : suite complète, sans retirer ni affaiblir aucun test ; `station-list.test.mjs`
  (R1) inchangé.

## Critères de réussite (chacun avec sa commande)

| # | Critère | Vérification |
|---|---|---|
| S1 | **Série réelle** : `readingSeries` place chaque relevé à son jour, fusionne le relevé courant (le même jour, il l'emporte), ignore les relevés invalides et ne crée **jamais** de point à `NOW` ; fiche ES/PT → 1 relevé daté de `d` | `node --test apps/web/scripts/test/station-history.test.mjs` |
| S2 | **D1 rejoué** : dernier relevé du 15/12, `NOW` = 23/12 → dernier point au 15/12 ; bornes de l'axe « 23 nov. » et « 23 déc. » ; aucune étiquette `time.today` ; 40 jours sans relevé → état « aucun relevé sur 30 jours » daté | `node --test apps/web/scripts/test/station-history.test.mjs` |
| S3 | **Variation** : compare deux relevés réels de la fenêtre à ≥ 7 jours d'écart et porte leurs deux dates ; `null` si 1 relevé ou si tous à < 7 jours ; `delta = 0` → stable ; exemple chiffré exact | `node --test apps/web/scripts/test/station-history.test.mjs` |
| S4 | **Rendu** : un cercle par relevé, aucun « Aujourd'hui/Today/Hoy/Hoje », résumé `sr-only`, états vides d'A3 | `node --test apps/web/scripts/test/render-history.test.mjs` |
| S5 | La fiche n'utilise plus `PriceTrendBars`, `sevenDayPoints`, `trendDelta`, ni `time.today` | `test ! -e apps/web/src/components/PriceTrendBars.tsx && ! grep -q -e sevenDayPoints -e trendDelta -e 'time\.today' apps/web/src/screens/StationDetailScreen.tsx` |
| S6 | **Plan de la vue** : Bayonne → `64` ; Saint-Sébastien → `ES-20` ; France entière → `tooWide` (> 12 fichiers) | `node --test apps/web/scripts/test/viewport-stations.test.mjs` |
| S7 | **Échec visible** : `loadFiles` signale l'échec réseau sans cache, pas le 404 ni l'échec avec cache ; `mapStatus` suit l'ordre d'A10 (bienvenue avant `tooWide`) ; `viewportPins` sans doublon avec le rayon ; `findLoadedStation` trouve une station ES et sa clé | `node --test apps/web/scripts/test/viewport-stations.test.mjs` |
| S8 | **Bout en bout** : les 6 scénarios de la stratégie, en 1280×800 et 390×844 | `npm --prefix apps/web run test:e2e` |
| S9 | Le job `e2e` existe dans `ci.yml`, sans `continue-on-error` | `grep -q "test:e2e" .github/workflows/ci.yml && ! grep -q "continue-on-error" .github/workflows/ci.yml` |
| S10 | i18n : chaque clé de R6 dans les 4 langues, mêmes placeholders ; `station.trend7d` et `station.perWeek` retirées | `node --test apps/web/scripts/test/station-history.test.mjs` |
| S11 | R1 du 13/12 intacte et périmètre respecté (R8) | `git diff --quiet $(git merge-base main HEAD) -- apps/web/src/lib/stationList.ts apps/web/src/hooks/useNearbyStations.ts apps/web/src/components/PriceChart.tsx apps/web/src/screens/TrendsScreen.tsx apps/web/scripts/test/station-list.test.mjs apps/web/scripts/lib ':(glob)apps/web/scripts/*.mjs' .github/workflows/update-data.yml .github/workflows/update-ev.yml .github/workflows/deploy.yml apps/android` |
| S12 | Types, lint et build propres | `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build` |
| S13 | Suite complète verte ; tests du push verts | `npm --prefix apps/web test && node --test .github/checks/` |

À contrôler en revue, sur le rendu réel (390 px et 1280 px) : la fiche d'une station FR à relevé
ancien (graphique tassé à gauche, variation datée), une fiche ES (point seul), et la puce d'état de
la carte qui ne recouvre ni la recherche ni le bandeau des prix anciens.

## Limites (Toujours / Demander / Jamais)

- **Toujours :**
  - tests avant chaque commit ; test rouge avant le code pour chaque module pur ;
  - les 4 langues ;
  - aucun point, aucune date ni aucune heure inventés ;
  - un échec dit « échec », jamais « aucune station ».
- **Demander d'abord :** (en headless : trancher, noter dans la spec)
  - toucher le pipeline ou le format des données ;
  - une dépendance autre que `@playwright/test` ;
  - changer R1 (liste, « Moins cher », « N km » sur le rayon).
- **Jamais :**
  - retirer ou affaiblir un test existant ; rendre un job CI non bloquant ;
  - lire le site en ligne pour « vérifier » une donnée ;
  - pousser sur `main`, `--force`.

## Hors périmètre (différé)

- **Mode Bornes au déplacement** : `useNearbyEvStations` a le même défaut (rayon seulement). Tuiles
  et index différents (`tilesAround`), données de bornes absentes du dépôt (il faudrait des fixtures
  e2e). `viewportPlan` est écrit pour être réutilisé. Lot suivant.
- **Bouton « Rechercher dans cette zone »** (faire suivre la liste et le « Moins cher ») : c'est
  changer R1, décision produit d'Angelo.
- **Historique par station ES/PT** : nouvelle génération de données (pipeline), exclue par la demande.
- **App Android** : son propre `trendDelta` (`StationDetailScreen.kt:258`) et sa propre carte ; même
  correction dans un lot Android.
- **Écran Tendances** (`PriceChart`, moyennes nationales) : non concerné par D1 (courbes de moyennes
  réelles, pas de point « aujourd'hui »).
- **Lien partagé ouvert à froid vers une station hors rayon** : la fiche reste introuvable (défaut
  antérieur à ce lot ; A13 ne couvre que les fichiers déjà chargés).
- **Seuil de 12 fichiers adapté à la taille de l'écran** : à régler sur mesure si le seuil fixe gêne.

## Questions ouvertes

Aucune qui bloque. À confirmer en revue :

- fenêtre de 30 jours et écart minimal de 7 jours pour la variation (A2, A4) ;
- couleurs des épingles hors rayon sur l'échelle de la vue (A6) ;
- seuil de 12 fichiers et délai de 350 ms (A8).
