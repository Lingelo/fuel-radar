# Todo : les prix espagnols ne restent plus figés en silence

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Task 1: Rapport de fin de run — avertir, rouge seulement au-delà de 48 h

**Description:** Extraire la logique de `finalize-meta.mjs --check-sources` dans une fonction pure,
`sourceReport(statuses, { now })`, placée dans `lib/meta.mjs`, selon D4 :

- un pays non mis à jour dont les données publiées ont 48 h au plus → warning ;
- au-delà de 48 h, sans statut ou sans date → error.

La fonction produit aussi une section du résumé « Pays non mis à jour ». Le script n'écrit plus que
les annotations, le résumé et le code de sortie.

**Acceptance criteria:**
- [x] `stale` à 47 h → 1 warning, 0 error ; à 49 h → 1 error ; pays sans statut → error ; tout `ok` → ni warning ni error (S2)
  verify: `node --test apps/web/scripts/test/meta.test.mjs`
- [x] Le résumé nomme le pays, chaque source et sa raison (`status.error`), la date des données gardées et l'âge en heures
  verify: `node --test apps/web/scripts/test/meta.test.mjs`
- [x] Le CLI sort en 0 dans le cas « warning » et en 1 dans le cas « error » : sous-processus, dossiers `FUEL_PIPELINE_DIR` et `FUEL_DATA_DIR` jetables, `FUEL_LIVE_BASE_URL=''` (S3)
  verify: `node --test apps/web/scripts/test/meta.test.mjs`
- [x] Les avertissements existants sont gardés tels quels : brands et history non à jour, source non officielle
  verify: `node --test apps/web/scripts/test/meta.test.mjs`

**Verification:**
- [x] Test rouge d'abord sur le code actuel, puis vert : `node --test apps/web/scripts/test/meta.test.mjs`
- [x] Suite complète : `npm --prefix apps/web test`

**Dependencies:** None

**Files likely touched:**
- `apps/web/scripts/lib/meta.mjs`
- `apps/web/scripts/finalize-meta.mjs`
- `apps/web/scripts/test/meta.test.mjs` (nouveau)

**Estimated scope:** M

## Task 2: Garde-fou — aucune province ni aucun département perdu

**Description:** `validateCountry` refuse un jeu où manque une clé publiée précédemment (D7). Les
clés viennent de `dept-bbox.json` en ligne, via `fetchLiveKeys`, extrait de `fetchLiveCountry`, et
sont passées par `runCountry`.

**Acceptance criteria:**
- [x] Un jeu qui garde 90 % des stations mais perd une province est refusé ; les fichiers précédents sont gardés et la raison liste au plus 5 clés, puis « +N » (S6)
  verify: `node --test apps/web/scripts/test/publish.test.mjs`
- [x] Un jeu vide ou sous le plancher est toujours refusé (non-régression, S6)
  verify: `node --test apps/web/scripts/test/publish.test.mjs`
- [x] Clés précédentes injoignables → garde-fou sauté, avertissement ; le plancher et le ratio s'appliquent toujours
  verify: `node --test apps/web/scripts/test/publish.test.mjs`
- [x] `FUEL_ACCEPT_COUNT_CHANGE=ES` lève aussi ce garde-fou pour ES seulement
  verify: `node --test apps/web/scripts/test/publish.test.mjs`

**Verification:**
- [x] Tests rouges, puis verts : `node --test apps/web/scripts/test/publish.test.mjs`
- [x] Suite complète : `npm --prefix apps/web test`

**Dependencies:** None (après T1 pour éviter les conflits de session)

**Files likely touched:**
- `apps/web/scripts/lib/validate.mjs`
- `apps/web/scripts/lib/publish.mjs`
- `apps/web/scripts/test/publish.test.mjs`

**Estimated scope:** M

## Task 3: 4ᵉ source officielle ES — API par province, tout ou rien

**Description:** Ajouter la source `minetur-provinces` (D5) entre le XLS et le CSV tiers :

- `${ES_URL}FiltroProvincia/{01..52}`, 6 requêtes en parallèle, 30 s par requête, 2 tentatives,
  budget 3 min ;
- 52 réponses sur 52, chacune avec une liste non vide, sinon la source est refusée ;
- `Fecha` = la plus ancienne des réponses ; doublons `IDEESS` retirés.

Re-caler `ES_DEADLINE_MS` à 17 min (D6). Mettre à jour le commentaire du pire cas dans
`update-data.yml` et ajouter `FiltroProvincia/28` au diagnostic manuel.

**Acceptance criteria:**
- [x] 52/52 → acceptée, `feed.id` = `energia.serviciosmin.gob.es (FiltroProvincia)`, `official: true` ; 51/52, une liste vide ou une réponse illisible → refusée, avec une raison qui nomme la province (S4)
  verify: `node --test apps/web/scripts/test/iberia.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs`
- [x] Ordre : energia → sedeaplicaciones → XLS → provinces → tiers ; `sum(budgetMs) < ES_DEADLINE_MS` (S5)
  verify: `node --test apps/web/scripts/test/iberia.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs`
- [x] Budget dépassé → source suivante, raison « time budget » (S4)
  verify: `node --test apps/web/scripts/test/iberia.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs`
- [x] Les 52 codes viennent d'un export de `geoportal-xls.mjs`, sans copie
  verify: `node --test apps/web/scripts/test/iberia.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs`
- [x] Workflow : seuls changent la liste d'URL `diagnose_es` et le commentaire du pire cas de `update-data.yml` ; les autres workflows ne bougent pas (R11, S11)
  verify: `git diff --quiet main -- .github/workflows/ci.yml .github/workflows/deploy.yml .github/workflows/update-ev.yml .github/workflows/android.yml && node --test .github/checks/`

**Verification:**
- [x] Tests : `node --test apps/web/scripts/test/iberia.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs`
- [x] Push intact : `node --test .github/checks/`
- [x] Diff du workflow relu : `git diff main -- .github/workflows/`

**Dependencies:** Task 2

**Files likely touched:**
- `apps/web/scripts/lib/spain-sources.mjs`
- `apps/web/scripts/lib/geoportal-xls.mjs`
- `apps/web/scripts/process-data-iberia.mjs`
- `apps/web/scripts/test/iberia.test.mjs`
- `.github/workflows/update-data.yml`

**Estimated scope:** M

## Task 4: Isolation ES/PT et scénario du 22/12 de bout en bout

**Description:** `process-data-iberia.mjs` délègue à `runCountriesIsolated(jobs)`, dans
`publish.mjs` : une exception côté ES n'empêche plus PT de tourner, et le script sort quand même en
1 (D8). Écrire le test S1, qui rejoue le 22/12 avec la vraie chaîne de sources et un faux `fetch`.

**Acceptance criteria:**
- [x] Exception inattendue dans le job ES → le job PT tourne, et le plantage est rendu à l'appelant (S7)
  verify: `node --test apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/iberia.test.mjs`
- [x] Toutes les sources ES en panne (energia en délai, sedeaplicaciones en 503, XLS en 503, provinces en 503) → ES `stale`, fichiers en ligne recopiés à l'identique, PT `ok` dans le même run, statuts écrits pour les deux (S1)
  verify: `node --test apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/iberia.test.mjs`

**Verification:**
- [x] Tests : `node --test apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/iberia.test.mjs`
- [x] Suite complète : `npm --prefix apps/web test`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/scripts/lib/publish.mjs`
- `apps/web/scripts/process-data-iberia.mjs`
- `apps/web/scripts/test/publish.test.mjs`

**Estimated scope:** S

## Checkpoint A: pipeline (après T1-T4)
- [x] `npm --prefix apps/web test` vert
- [x] `node --test .github/checks/` vert
- [x] `npm --prefix apps/web run lint` propre
- [x] S1-S7 cochés

## Task 5: `freshness.ts` — quels pays ont un relevé de plus de 48 h

**Description:** Module pur, avec uniquement des imports de type :

- `COUNTRY_STALE_MS` ;
- `stationCountry(id)` ;
- `isCountryStale(meta, country, now)` ;
- `staleCountries(meta, now)` ;
- `formatReading(iso, localeTag)`, qui donne la date et l'heure locales ;
- `stationReading(meta, id, now)` → `null` ou `{ country, lastUpdate }`, pour T8 ;
- `countryRows(meta, now)` → trois lignes FR, ES et PT, de la forme
  `{ country, lastUpdate | null, stale }`, pour T6 ;
- `bannerDismissKey(staleList)`, pour T7.

Il suit les cas limites de D3. Les composants de T6 à T8 ne font qu'afficher ce que ces fonctions
décident.

**Acceptance criteria:**
- [x] 47 h 59 → pas ancien ; 48 h pile → pas ancien ; 48 h 01 → ancien ; date absente, illisible ou future → pas ancien ; pays absent ou `countries` absent → pas ancien (S8)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `stationCountry` aux bornes 99 999 999 / 100 000 000 / 199 999 999 / 200 000 000 ; offsets égaux à `ES_ID_OFFSET` et `PT_ID_OFFSET` de `iberia.mjs` (S8)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `staleCountries` dans l'ordre FR, ES, PT
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `stationReading` : station ES avec ES ancien → `{ country: 'ES', lastUpdate }` ; station FR avec FR à jour → `null` ; `meta` nul → `null` (S8)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `countryRows` : toujours 3 lignes FR, ES et PT ; `lastUpdate` absent → `null`, `stale: false` (S8)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `bannerDismissKey` : même liste → même clé ; liste vide → clé vide ; liste changée → autre clé (S8)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`

**Verification:**
- [x] Tests : `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] Types : `cd apps/web && npx tsc -b`

**Dependencies:** None (peut avancer en parallèle de T1-T4)

**Files likely touched:**
- `apps/web/src/lib/freshness.ts` (nouveau)
- `apps/web/scripts/test/freshness.test.mjs` (nouveau)

**Estimated scope:** S

## Task 6: i18n et Réglages › Données toujours détaillés

**Description:** Ajouter les nouvelles clés en fr, es, pt et en : `stale.banner`, `stale.country`,
`stale.reading`, `stale.dismiss`, `settings.reading`. Réglages liste toujours FR, ES et PT, avec la
date et l'heure du relevé, `timeAgo` et une icône si le pays est ancien (R4). Créer un hook
`useMeta()`, partagé, rafraîchi au retour au premier plan.

**Acceptance criteria:**
- [x] Chaque nouvelle clé existe dans les 4 langues ; les libellés à 72 h existants ne changent pas (S9)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] Réglages : les 3 pays toujours visibles ; un pays sans date affiche « — », sans icône (rendu de `countryRows`, testé en T5)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs && cd apps/web && npx tsc -b && npm run lint`
- [x] `settings.countryLagging` affiché seulement si un pays est ancien ou non `ok`
  verify: `node --test apps/web/scripts/test/freshness.test.mjs && cd apps/web && npx tsc -b && npm run lint`

**Verification:**
- [x] Tests : `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint`

**Dependencies:** Task 5

**Files likely touched:**
- `apps/web/src/i18n/messages.ts`
- `apps/web/src/screens/SettingsScreen.tsx`
- `apps/web/src/hooks/useMeta.ts` (nouveau)
- `apps/web/scripts/test/freshness.test.mjs`

**Estimated scope:** M

## Task 7: Bandeau « relevé ancien » sur la carte et la liste

**Description:** `StaleDataBanner.tsx`, monté dans `MapScreen`. Il a `role="status"`, affiche
« Prix {pays} : relevé du {date heure} » pour chaque pays ancien, avec une icône d'alerte et un
bouton « Masquer ». Le masquage est gardé dans `sessionStorage`, sous la clé de la liste des pays
anciens.

**Acceptance criteria:**
- [x] Aucun pays ancien → rien n'est rendu ; un ou plusieurs → une ligne par pays, dans l'ordre FR, ES, PT (rendu de `staleCountries`)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs && cd apps/web && npx tsc -b && npm run lint && npm run build`
- [x] Masqué → reste masqué pendant la session ; réapparaît si la liste des pays anciens change (`bannerDismissKey`)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs && cd apps/web && npx tsc -b && npm run lint && npm run build`
- [ ] Ne chevauche ni la barre de recherche, ni la feuille de stations, ni les toasts existants, à 390 px comme sur bureau ; contraste AA (classes `error-container` existantes)

**Verification:**
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`
- [ ] Contrôle visuel en revue : `meta.json` local avec ES à J-3, à 390 px et à 1280 px

**Dependencies:** Task 6

**Files likely touched:**
- `apps/web/src/components/StaleDataBanner.tsx` (nouveau)
- `apps/web/src/screens/MapScreen.tsx`

**Estimated scope:** S

## Task 8: Indicateur sur la carte de station, le popover et la fiche

**Description:** Une station dont le pays est ancien affiche une icône d'alerte et « Relevé {pays}
du {date heure} », en plus de l'horodatage existant (R3). Les Favoris sont couverts par
`StationCard`.

**Acceptance criteria:**
- [x] Une station espagnole avec ES ancien affiche l'indicateur ; une station française avec FR à jour ne l'affiche pas (rendu de `stationReading`, testé en T5)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs && cd apps/web && npx tsc -b && npm run lint && npm run build`
- [x] L'indicateur ne dépend pas de `showStaleWarning` ; l'icône 72 h par station garde son comportement
  verify: `node --test apps/web/scripts/test/freshness.test.mjs && cd apps/web && npx tsc -b && npm run lint && npm run build`
- [x] Pas de nouvelle requête réseau par station : `meta` vient de `useMeta()`
  verify: `cd apps/web && npx tsc -b && npm run lint && npm run build`

**Verification:**
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`
- [ ] Contrôle visuel en revue : popover et carte d'une station ES, avec le même `meta.json` local

**Dependencies:** Task 6

**Files likely touched:**
- `apps/web/src/components/StationCard.tsx`
- `apps/web/src/components/StationPopover.tsx`
- `apps/web/src/screens/StationDetailScreen.tsx`

**Estimated scope:** M

## Checkpoint B: site (après T5-T8)
- [x] `npm --prefix apps/web test` vert
- [x] `cd apps/web && npx tsc -b` propre ; `npm --prefix apps/web run lint` propre ; `npm --prefix apps/web run build` OK
- [x] S8-S10 cochés

## Task 9: README et vérification finale

**Description:** Ajouter au README une section « Quand une source est en panne ». Elle couvre la
chaîne ES à 5 sources, le rapport warning/error à 48 h, la reprise toutes les 30 min environ par la
porte `freshness`, l'indicateur du site et le diagnostic `diagnose_es`. Vérifier ensuite
l'ensemble S1-S12.

**Acceptance criteria:**
- [x] La section README existe et ne dit rien qui ne soit dans le code
  verify: `grep -q "Quand une source est en panne" README.md`
- [x] S1-S12 vérifiés, chacun avec sa commande ; P1-P3 listés pour après la fusion
  verify: `npm --prefix apps/web test && node --test .github/checks/`

**Verification:**
- [x] `npm --prefix apps/web test && node --test .github/checks/`
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`
- [x] `git diff main -- .github/workflows/` : seules les lignes autorisées par R11

**Dependencies:** Tasks 1-8

**Files likely touched:**
- `README.md`

**Estimated scope:** XS
