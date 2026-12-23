# Todo : un historique sans point inventé, une carte qui se recharge

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Task 1: Socle Playwright et job CI (A12)

**Description:** Ajouter `@playwright/test` (1.66.x) en devDependency de `apps/web`, un
`playwright.config.ts` (Chromium seul, projets 1280×800 et 390×844, `webServer` = `vite` en dev sur un
port fixe, `serviceWorkers: 'block'`), le script `test:e2e`, et un premier test fumée
`e2e/map-viewport.spec.ts` : stubs de photon, api-adresse (Bayonne), tuiles (PNG 1×1) et OSRM
(refusé) ; recherche « Bayonne » → au moins une épingle. Ce test passe sur le code actuel.
Navigateurs dans `apps/web/.playwright-browsers/` (`PLAYWRIGHT_BROWSERS_PATH`, fixé aussi par le
script `test:e2e`) : le dossier par défaut est hors du worktree et non accessible en écriture.
`.playwright-browsers/`, `test-results/` et `playwright-report/` sont ajoutés au `.gitignore`. Le job CI
`e2e` (bloquant) est ajouté dans **un commit séparé** (T1b), pour pouvoir le retirer si le jeton de
push refuse les modifications de `.github/workflows/`.

**Acceptance criteria:**
- [ ] `npm --prefix apps/web run test:e2e` lance Chromium et le test fumée passe dans les 2 tailles — ou, si le navigateur ne peut pas être installé, la tâche l'écrit ici avec le message d'erreur exact, sans cocher
  verify: `cd apps/web && PLAYWRIGHT_BROWSERS_PATH=.playwright-browsers npx playwright install chromium && npm run test:e2e`
- [ ] Les dossiers de navigateurs et de résultats ne sont pas suivis par git
  verify: `cd apps/web && git check-ignore -q .playwright-browsers test-results playwright-report`
- [ ] `npm test` ne ramasse pas `e2e/` (glob inchangé) et reste vert
  verify: `npm --prefix apps/web test`
- [ ] T1b : job `e2e` dans `ci.yml`, sans `continue-on-error` (S9)
  verify: `grep -q "test:e2e" .github/workflows/ci.yml && ! grep -q "continue-on-error" .github/workflows/ci.yml`

**Verification:**
- [ ] Lint et types : `npm --prefix apps/web run lint && (cd apps/web && npx tsc -b)`

**Dependencies:** None

**Files likely touched:**
- `apps/web/package.json`, `apps/web/package-lock.json`
- `apps/web/playwright.config.ts`, `apps/web/e2e/map-viewport.spec.ts`
- `apps/web/eslint.config.js` ou `tsconfig.node.json` (seulement si `e2e/` doit y être déclaré)
- `.github/workflows/ci.yml` (T1b)

**Estimated scope:** M

## Task 2: Série de relevés réels et variation datée (A1, A2, A4)

**Description:** Créer le module pur `src/lib/stationHistory.ts` : `readingSeries(history, current)`
(un relevé par jour, le courant l'emporte le même jour, invalides ignorés, jamais `now`),
`historyWindow(series, now)` (30 jours), `priceVariation(series, now)` (dernier relevé de la fenêtre
contre le dernier relevé daté d'au moins 7 jours avant, `null` sinon, `round3`). Tests rouges d'abord.

**Acceptance criteria:**
- [ ] S1 : relevé placé à son jour ; courant plus récent / même jour / plus ancien que l'historique ; doublons d'epoch ; prix ≤ 0 ou non fini et `d` illisible ignorés ; fiche ES/PT (historique vide) → 1 relevé daté de `d` ; aucun point à `NOW`
  verify: `node --test apps/web/scripts/test/station-history.test.mjs`
- [ ] S3 : exemple chiffré exact ; 1 relevé → `null` ; tous à < 7 j → `null` ; `delta = 0` conservé (stable) ; `from` hors fenêtre ignoré
  verify: `node --test apps/web/scripts/test/station-history.test.mjs`

**Verification:**
- [ ] Test rouge puis vert : `node --test apps/web/scripts/test/station-history.test.mjs`
- [ ] Types : `cd apps/web && npx tsc -b`

**Dependencies:** None

**Files likely touched:**
- `apps/web/src/lib/stationHistory.ts`
- `apps/web/scripts/test/station-history.test.mjs`

**Estimated scope:** S

## Task 3: Vue du graphique, composant et textes (A2, A3, A5, R6)

**Description:** Ajouter `historyChartView(series, now, localeTag, messages)` dans
`stationHistory.ts` : points (x, y, date et prix formatés), bornes de l'axe (J−30 et aujourd'hui,
dates réelles, `timeZone: 'UTC'`), prix du premier et du dernier point, résumé `sr-only`, états vides
d'A3, et le libellé de variation (« {delta} du {from} au {to} » / « Stable du … au … »). Créer
`StationHistoryChart.tsx` (SVG, sans `useI18n`, un `<circle>` par relevé avec `<title>`). Ajouter les
clés de R6 dans les 4 langues. Test SSR sur le harnais de `render-age.test.mjs`.

**Acceptance criteria:**
- [ ] S2 (rejeu D1) : dernier relevé du 15/12, `NOW` = 23/12 → dernier point au 15/12, bornes « 23 nov. » et « 23 déc. », aucune étiquette `time.today` ; 40 j sans relevé → « Aucun relevé sur 30 jours (dernier : …) »
  verify: `node --test apps/web/scripts/test/station-history.test.mjs`
- [ ] S4 : un cercle par relevé, aucun « Aujourd'hui/Today/Hoy/Hoje », résumé `sr-only`, états vides
  verify: `node --test apps/web/scripts/test/render-history.test.mjs`
- [ ] S10 (partie ajout) : chaque nouvelle clé dans fr, es, pt, en avec les mêmes placeholders
  verify: `node --test apps/web/scripts/test/station-history.test.mjs`

**Verification:**
- [ ] Types et lint : `(cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Dependencies:** Task 2

**Files likely touched:**
- `apps/web/src/lib/stationHistory.ts`
- `apps/web/src/components/StationHistoryChart.tsx`
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/station-history.test.mjs`, `apps/web/scripts/test/render-history.test.mjs`

**Estimated scope:** M

## Task 4: La fiche branchée, l'ancien graphique supprimé (R2)

**Description:** Dans `StationDetailScreen.tsx`, construire la série par carburant avec
`readingSeries(history[fuel], station.fuels[fuel])` ; afficher `StationHistoryChart` sous le titre
`station.trend30d` ; remplacer `trendDelta` par `priceVariation` (libellé daté, icône `trending_flat`
si stable), l'âge du prix restant affiché. Supprimer `sevenDayPoints`, `trendDelta`,
`PriceTrendBars.tsx`, et les clés `station.trend7d` / `station.perWeek` des 4 langues.

**Acceptance criteria:**
- [ ] S5 : plus de `PriceTrendBars`, `sevenDayPoints`, `trendDelta` ni `time.today` dans la fiche
  verify: `test ! -e apps/web/src/components/PriceTrendBars.tsx && ! grep -q -e sevenDayPoints -e trendDelta -e 'time\.today' apps/web/src/screens/StationDetailScreen.tsx`
- [ ] S10 (partie retrait) : `station.trend7d` et `station.perWeek` absentes, aucune référence restante
  verify: `! grep -rq -e "station.trend7d" -e "station.perWeek" apps/web/src`
- [ ] Contrôle à l'œil dans `npm --prefix apps/web run dev` : fiche FR au relevé ancien (vide à droite, variation datée), fiche ES (point seul, « Un seul relevé sur 30 jours »)

**Verification:**
- [ ] `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/src/screens/StationDetailScreen.tsx`
- `apps/web/src/components/PriceTrendBars.tsx` (supprimé)
- `apps/web/src/i18n/messages.ts`

**Estimated scope:** S

## Checkpoint: graphique (après T2-T4)
- [ ] S1 à S5 et S10 verts : `node --test apps/web/scripts/test/station-history.test.mjs apps/web/scripts/test/render-history.test.mjs`
- [ ] Suite complète, types, lint : `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

## Task 5: Plan de vue, échecs, épingles hors rayon et puce d'état (A6, A8-A10)

**Description:** Créer le module pur `src/lib/viewportStations.ts` : `viewportPlan(index, bounds)`
(fichiers recoupés, `tooWide` au-delà de 12), `loadFiles(keys, fetchOne)` → `{ stations, failed }`
(échec = erreur sans cache ; 404 ≠ échec), `viewportPins(...)` (stations des fichiers hors rayon,
filtres carburant/marques/24 h, couleurs sur l'ensemble de la vue, distance depuis la position ou
`null`), `mapStatus(...)` (priorité d'A10 : échec > chargement > bienvenue sans position >
`tooWide` > messages existants), `findLoadedStation(files, id)` (A13 : station + clé de son
fichier, ou `null`). Tests rouges d'abord, dont un sur le `dept-bbox.json` du dépôt.

**Acceptance criteria:**
- [ ] S6 : vue de Bayonne → contient `64` ; vue sur Saint-Sébastien → contient `ES-20` ; France entière → `tooWide`
  verify: `node --test apps/web/scripts/test/viewport-stations.test.mjs`
- [ ] S7 : `loadFiles` (succès, 404, erreur sans cache, erreur avec cache) ; `viewportPins` sans doublon avec le rayon, filtres appliqués, distance `null` sans position ; `mapStatus` dans l'ordre échec > chargement > bienvenue sans position > `tooWide` > messages existants ; `findLoadedStation` trouve une station ES et sa clé, `null` si absente
  verify: `node --test apps/web/scripts/test/viewport-stations.test.mjs`

**Verification:**
- [ ] Types : `cd apps/web && npx tsc -b`

**Dependencies:** None

**Files likely touched:**
- `apps/web/src/lib/viewportStations.ts`
- `apps/web/scripts/test/viewport-stations.test.mjs`

**Estimated scope:** S

## Task 6: Chargement qui rend compte de l'échec, hook de vue (A8, A9, R4)

**Description:** Dans `data.ts`, exposer une lecture d'un fichier de stations qui distingue
« absent » (404), « chargé » et « échec sans cache », **sans changer** le contrat de
`fetchDepartment` pour ses appelants actuels, et une lecture des fichiers déjà en cache (pour
`findLoadedStation`, A13). Créer `useViewportStations(bounds, enabled)` : `viewportPlan` puis
`loadFiles`, délai de 350 ms après la dernière vue, numéro de séquence (réponse obsolète ignorée),
épingles gardées pendant le chargement, en cas d'échec **et en `tooWide`** (A8), `retry()`, rien
quand `enabled` est faux (mode Bornes). Index indisponible → `error`.

**Acceptance criteria:**
- [ ] `fetchDepartment` garde son comportement (mêmes retours sur succès, 404, erreur avec/sans cache) — relu en revue, `data.ts` important React
- [ ] Le hook ne fait aucune requête quand `enabled` est faux et ignore une réponse dont la séquence est dépassée (relu en revue ; prouvé par l'e2e de T8)
- [ ] Suite, types et lint verts
  verify: `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Verification:**
- [ ] `npm --prefix apps/web test`

**Dependencies:** Task 5

**Files likely touched:**
- `apps/web/src/lib/data.ts`
- `apps/web/src/hooks/useViewportStations.ts`

**Estimated scope:** S

## Task 7: La carte se recharge au déplacement (R5, A6, A7, A10)

**Description:** Dans `MapScreen.tsx` : `ViewportWatcher` (`useMapEvents` `moveend`/`zoomend` + vue
initiale) qui alimente `useViewportStations` (mode Carburants seulement) ; épingles = rayon (R1,
inchangé) ∪ `viewportPins`, mémoïsées sur la liste des fichiers et les filtres ; popover ouvrable sur
une épingle hors rayon (distance `null` acceptée par `StationPopover` et `StationCard`) ; une seule
puce d'état choisie par `mapStatus`, avec « Réessayer » ; `data-station-id` sur chaque épingle. Jamais
de `setUserLocation` au déplacement. Clés `map.viewportTooWide`, `map.viewportError`, `map.retry`
dans les 4 langues. État vide de la liste : en `error`, il dit l'échec (A10).

Pièges existants à neutraliser, sinon les clics sur une épingle hors rayon sont perdus :
- `MapScreen.tsx:598-602` remet `selectedId` sur `visible[0]` dès que la sélection n'est pas dans la
  liste du rayon ;
- `popupStation` (`MapScreen.tsx:740`) ne cherche que dans `priced`.

Fiche (A13) : `StationDetailScreen` cherche d'abord la station par `findLoadedStation` dans les
fichiers en cache (station + clé, clé réutilisée pour l'historique), puis garde son parcours actuel.

**Acceptance criteria:**
- [ ] Liste, « Moins cher » et « N km » inchangés (R1) ; `setUserLocation` n'est appelé ni dans `ViewportWatcher` ni dans le hook
  verify: `git diff --quiet $(git merge-base main HEAD) -- apps/web/src/lib/stationList.ts apps/web/src/hooks/useNearbyStations.ts apps/web/scripts/test/station-list.test.mjs && ! grep -q setUserLocation apps/web/src/hooks/useViewportStations.ts`
- [ ] Contrôle à la main dans `npm --prefix apps/web run dev` : Bayonne → glisser vers l'Espagne → épingles ES ; dézoomer → « Zoomez pour afficher les stations » ; DevTools hors ligne → message d'échec puis « Réessayer »
- [ ] Suite, types, lint, build verts
  verify: `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Verification:**
- [ ] S10 : `node --test apps/web/scripts/test/station-history.test.mjs` (contrôle des placeholders, étendu aux clés `map.*`)

**Dependencies:** Task 6

**Files likely touched:**
- `apps/web/src/screens/MapScreen.tsx`
- `apps/web/src/components/StationPopover.tsx`, `apps/web/src/components/StationCard.tsx`
- `apps/web/src/screens/StationDetailScreen.tsx` (recherche A13 seulement)
- `apps/web/src/i18n/messages.ts`

**Estimated scope:** M (5 fichiers ; si la tâche déborde, la recherche A13 de la fiche devient une
tâche 7 bis)

## Task 8: Scénarios de bout en bout de la carte (S8)

**Description:** Compléter `e2e/map-viewport.spec.ts` avec les scénarios 2 à 6 de la spec, dans les
deux tailles : glisser Bayonne → Espagne (requête `departments/ES-*.json` + épingle d'un id lu dans
`ES-20.json`) ; réponse ES retardée de 1,5 s (indicateur visible puis caché) ; échec réseau ES
(message + « Réessayer », puis rétablissement → épingles) ; dézoom jusqu'à `tooWide` (épingles déjà
là gardées) puis rezoom ; fiche d'une épingle espagnole ouverte (pas « Station introuvable »).
Aucune attente fixe : `waitForRequest`, `expect(...).toBeVisible()`, `expect.poll`.
Regroupement : `StationsCluster` a `disableClusteringAtZoom: 15` ; un marqueur regroupé n'est pas
dans le DOM. Chercher `[data-station-id]` après un zoom ≥ 15 sur la zone, ou accepter « épingle ou
groupe » pour la seule présence.

**Acceptance criteria:**
- [ ] S8 : les 6 scénarios passent en 1280×800 et 390×844, 3 fois de suite sans échec
  verify: `npm --prefix apps/web run test:e2e -- --repeat-each=3`
- [ ] Le scénario 2 échoue si l'on neutralise `ViewportWatcher` (preuve que le test teste ; vérifié une fois à la main, non commité)

**Verification:**
- [ ] `npm --prefix apps/web run test:e2e`

**Dependencies:** Task 1, Task 7

**Files likely touched:**
- `apps/web/e2e/map-viewport.spec.ts`

**Estimated scope:** S

## Task 9: Vérification finale

**Description:** Passer tous les critères S1 à S13 et la revue visuelle de la spec.

**Acceptance criteria:**
- [ ] S1-S7, S10 : tests unitaires et SSR du lot verts
  verify: `node --test apps/web/scripts/test/station-history.test.mjs apps/web/scripts/test/render-history.test.mjs apps/web/scripts/test/viewport-stations.test.mjs`
- [ ] S8 : scénarios de bout en bout verts
  verify: `npm --prefix apps/web run test:e2e`
- [ ] S9 : job `e2e` bloquant dans la CI
  verify: `grep -q "test:e2e" .github/workflows/ci.yml && ! grep -q "continue-on-error" .github/workflows/ci.yml`
- [ ] S11 : R1 et périmètre intacts
  verify: `git diff --quiet $(git merge-base main HEAD) -- apps/web/src/lib/stationList.ts apps/web/src/hooks/useNearbyStations.ts apps/web/src/components/PriceChart.tsx apps/web/src/screens/TrendsScreen.tsx apps/web/scripts/test/station-list.test.mjs apps/web/scripts/lib ':(glob)apps/web/scripts/*.mjs' .github/workflows/update-data.yml .github/workflows/update-ev.yml .github/workflows/deploy.yml apps/android`
- [ ] S12 : types, lint et build propres
  verify: `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`
- [ ] S13 : suite complète et tests du push verts
  verify: `npm --prefix apps/web test && node --test .github/checks/`
- [ ] Revue visuelle à 390 px et 1280 px : fiche FR ancienne, fiche ES, puce d'état de la carte sans recouvrement

**Dependencies:** Tasks 1-8

**Files likely touched:** aucun (corrections éventuelles dans les fichiers des tâches précédentes)

**Estimated scope:** XS
