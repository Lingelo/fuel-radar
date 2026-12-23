# Todo : l'âge réel et la source de chaque prix

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Task 1: Un pays « non rafraîchi » dès 6 h de panne (A1)

**Description:** Dans `freshness.ts`, ajouter `COUNTRY_LATE_STALE_MS` (6 h) et
`isCountryLate(meta, country, now)` : vrai si `status === 'stale'` et relevé de plus de 6 h, ou si
le relevé a plus de 48 h. `staleCountries` et `stationReading` passent sur `isCountryLate`.
`isCountryStale`, `countryRows` et leurs tests ne changent pas.

**Acceptance criteria:**
- [x] `stale` à 5 h 59 → faux ; à 6 h 01 → vrai ; `ok` à 47 h → faux ; à 48 h 01 → vrai ; `unknown` ou statut absent à 30 h → faux ; date absente, illisible ou future → faux (S3)
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] `staleCountries` contient ES pour ES `stale` à 32 h (cas Burgos) ; `stationReading` renvoie le relevé ES pour une station ES
  verify: `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] Les tests existants de `freshness.test.mjs` passent sans aucune modification de leurs assertions
  verify: `git diff $(git merge-base main HEAD) -- apps/web/scripts/test/freshness.test.mjs | grep -c '^-[^-]' | grep -qx 0`

**Verification:**
- [x] Test rouge d'abord, puis vert : `node --test apps/web/scripts/test/freshness.test.mjs`
- [x] Types : `cd apps/web && npx tsc -b`

**Dependencies:** None

**Files likely touched:**
- `apps/web/src/lib/freshness.ts`
- `apps/web/scripts/test/freshness.test.mjs`

**Estimated scope:** XS

## Task 2: L'âge de chaque prix, à l'heure près quand on la connaît (A2, A3, A4)

**Description:** Créer le module pur `src/lib/priceAge.ts`, qui contient :

- `priceAge(stationId, fuelPrice, meta, now)` → `{ precision, at, day, ageMs, old, countryLate }`.
  L'instant ES vient de `meta.countries.ES.lastUpdate`, seulement si son jour à Madrid est égal à
  `d` ;
- `formatInstantAge(ms, tr)` : « il y a N h » jusqu'à 48 h ;
- `formatPriceAge(age, messages, localeTag, timeZone?)` ;
- `priceAgeView(age, { showStaleWarning, countryShownElsewhere }, messages, localeTag)` →
  `{ label, title, warn, reason }`, avec la raison déjà traduite (R5 bis) ;
- l'interpolation, y compris « singulier|pluriel », vient de `format` extraite de
  `i18n/index.tsx` vers un module pur (R5 ter).

Ajouter les clés i18n (`time.dayAgo`, raisons d'alerte) dans les 4 langues. `timeAgo`
(`lib/data.ts`) délègue ses instants à `formatInstantAge`. Écrire `price-age.test.mjs`, qui rejoue
D1 et D2 avec les fixtures Burgos et Melgaço (`NOW = 2026-12-22T20:00:00Z`).

**Acceptance criteria:**
- [x] **D1** : la station de Burgos (ES `stale`, relevé à NOW − 32 h, `d = 2026-12-21`) → libellé fr exact « il y a 32 h » (jamais « hier »), titre = date et heure absolues, `warn = 'countryLate'` (S1)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] **D2** : 2 PT avec `d = 2026-12-14` → « 14 déc. · il y a 8 j », `warn = 'old'` ; 4 ES → « il y a 32 h », `warn = 'countryLate'` ; 1 PT avec `d = 2026-12-22` → « aujourd'hui », `warn = null` ; exactement 1 sur 7 sans alerte (S2)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] Précision à l'instant pour ES seulement, avec garde du jour de Madrid (y compris un `lastUpdate` à 23:30Z le 20/12, soit le 21/12 à Madrid) ; FR, PT et `meta` nul → précision au jour (S4)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] `formatInstantAge` : 59 s, 59 min, 47 h, 49 h, 8 j (S5) ; `showStaleWarning: false` coupe `old` mais pas `countryLate` (A4)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] Chaque nouvelle clé existe en fr, es, pt et en, avec les mêmes placeholders (S8)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`

**Verification:**
- [x] Tests rouges, puis verts : `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] Suite complète : `npm --prefix apps/web test`
- [x] Types et lint : `cd apps/web && npx tsc -b && npm --prefix apps/web run lint`

**Dependencies:** Task 1

**Files likely touched:**
- `apps/web/src/lib/priceAge.ts` (nouveau)
- `apps/web/src/lib/data.ts`
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/price-age.test.mjs` (nouveau)

**Estimated scope:** M

## Task 3: La source de chaque pays, nommée (A5)

**Description:** Créer le module pur `src/lib/source.ts`, avec `sourceOf(meta, country)` →
`{ nameKey | name, host | null, official }`, selon le tableau d'A5. Ajouter les noms d'organismes
dans les 4 langues (`source.name.FR|ES|PT`, `source.label`, `source.unofficial`).

**Acceptance criteria:**
- [x] Chaque ligne du tableau d'A5 ; `energia.serviciosmin.gob.es (FiltroProvincia)` → MITECO, avec l'hôte `energia.serviciosmin.gob.es` ; `preciosgasolina.es` → `official: false` ; id inconnu → hôte brut et nom brut ; `feed` absent ou `meta` nul → organisme par défaut du pays, avec `host: null` (S6)
  verify: `node --test apps/web/scripts/test/source.test.mjs`
- [x] Les nouvelles clés existent dans les 4 langues (S8)
  verify: `node --test apps/web/scripts/test/source.test.mjs`

**Verification:**
- [x] Tests rouges, puis verts : `node --test apps/web/scripts/test/source.test.mjs`
- [x] Types : `cd apps/web && npx tsc -b`

**Dependencies:** None (après T2 en séquence, à cause de `messages.ts`)

**Files likely touched:**
- `apps/web/src/lib/source.ts` (nouveau)
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/source.test.mjs` (nouveau)

**Estimated scope:** S

## Checkpoint A: logique (après T1-T3)
- [x] `npm --prefix apps/web test` vert
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint` propre
- [x] S1-S6 et S8 prouvés en logique pure

## Task 4: `PriceAgeText`, `PriceSourceLine` et le harnais de rendu SSR (A7)

**Description:** Créer deux composants minces :

- `PriceAgeText` affiche un `PriceAgeView` : le libellé, `title` = l'absolu, et, si `warn`, une
  icône d'alerte, `text-error` et une raison en `sr-only` ;
- `PriceSourceLine` affiche « Source : {organisme} · {hôte} », la mention « source non officielle »
  si besoin, puis « relevé du {date heure} ({âge}) », avec l'alerte si le pays est en retard.

Écrire `render-age.test.mjs` : Vite `createServer({ configFile: false, … })` + `ssrLoadModule`,
puis `renderToString` avec les fixtures de T2. **Si le harnais demande une nouvelle dépendance :
arrêter, le noter dans `tasks/todo.md`, et appliquer le repli d'A7.**

**Acceptance criteria:**
- [x] `PriceAgeText` (Burgos) contient « il y a 32 h », l'icône d'alerte et la raison `sr-only` ; la PT du jour n'a pas d'icône (S7)
  verify: `node --test apps/web/scripts/test/render-age.test.mjs`
- [x] `PriceSourceLine` : ES `stale` → « MITECO », `energia.serviciosmin.gob.es` et « il y a 32 h » ; PT → « DGEG » ; `preciosgasolina.es` → « source non officielle » (S7)
  verify: `node --test apps/web/scripts/test/render-age.test.mjs`
- [x] Aucune dépendance ajoutée
  verify: `git diff --quiet $(git merge-base main HEAD) -- apps/web/package.json apps/web/package-lock.json`

**Verification:**
- [x] `node --test apps/web/scripts/test/render-age.test.mjs`
- [x] Le test ferme le serveur Vite : la suite complète se termine sans pendre (`npm --prefix apps/web test`)

**Dependencies:** Tasks 2, 3

**Files likely touched:**
- `apps/web/src/components/PriceAgeText.tsx` (nouveau)
- `apps/web/src/components/PriceSourceLine.tsx` (nouveau)
- `apps/web/scripts/test/render-age.test.mjs` (nouveau)

**Estimated scope:** M

## Task 5: La liste de la carte signale les prix anciens et les pays non rafraîchis

**Description:** `StationListItem` reçoit `age: PriceAgeView` à la place de `freshness: string`, et
l'affiche avec `PriceAgeText`. `MapScreen` calcule cette valeur avec `useMeta()` (`meta`, `at`) et
`settings.showStaleWarning`. Aucune requête n'est faite par station.

**Acceptance criteria:**
- [x] Rendu SSR de `StationListItem` avec la station de Burgos : « il y a 32 h », l'icône d'alerte et la raison `sr-only` ; la station fraîche n'a pas d'icône (S7)
  verify: `node --test apps/web/scripts/test/render-age.test.mjs`
- [x] Plus aucun appel `timeAgo(` dans `MapScreen.tsx` pour l'âge d'un prix
  verify: `! grep -n "timeAgo(p.station" apps/web/src/screens/MapScreen.tsx`
- [x] Types, lint et build propres (S9)
  verify: `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Verification:**
- [x] `node --test apps/web/scripts/test/render-age.test.mjs`
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Dependencies:** Task 4

**Files likely touched:**
- `apps/web/src/components/StationListItem.tsx`
- `apps/web/src/screens/MapScreen.tsx`
- `apps/web/scripts/test/render-age.test.mjs`

**Estimated scope:** S

## Task 6: Popover, carte de station et fiche : l'âge toujours, la source sur la fiche

**Description:** `StationPopover` et `StationCard` remplacent `timeAgo(main.d)` et la logique
`isStale` locale par `priceAgeView` + `PriceAgeText`. Dans `StationDetailScreen`, chaque carburant
affiche son âge **en plus** de la variation hebdomadaire (C5). `PriceSourceLine` est ajoutée en tête
du bloc des prix, avec le pays de `stationCountry(station.id)`, et **remplace** `StaleReading` sur la
fiche. Règle d'A4 : un seul indicateur pays par vue. La carte et le popover gardent `StaleReading`
et passent `countryShownElsewhere: true`.

**Acceptance criteria:**
- [x] Un seul indicateur pays par vue (S7 bis) : Burgos avec `countryShownElsewhere: true` → `warn = null` ; la fiche n'utilise plus `StaleReading`
  verify: `node --test apps/web/scripts/test/price-age.test.mjs && ! grep -q "StaleReading" apps/web/src/screens/StationDetailScreen.tsx && grep -q "countryShownElsewhere" apps/web/src/components/StationCard.tsx apps/web/src/components/StationPopover.tsx`
- [x] La fiche affiche l'âge de chaque carburant même quand `delta ≠ 0` : la branche `delta !== null && delta !== 0 ? … : timeAgo` n'existe plus
  verify: `! grep -n "timeAgo(fp.d)" apps/web/src/screens/StationDetailScreen.tsx && grep -q "PriceSourceLine" apps/web/src/screens/StationDetailScreen.tsx`
- [x] Popover et carte : l'icône 72 h garde son comportement (`showStaleWarning`) ; l'alerte « non rafraîchi » n'en dépend pas (logique testée en T2)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs && ! grep -n "isStale(main.d)" apps/web/src/components/StationPopover.tsx apps/web/src/components/StationCard.tsx`
- [x] Types, lint et build propres (S9)
  verify: `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Verification:**
- [x] `npm --prefix apps/web test`
- [x] `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Dependencies:** Task 4

**Files likely touched:**
- `apps/web/src/components/StationPopover.tsx`
- `apps/web/src/components/StationCard.tsx`
- `apps/web/src/screens/StationDetailScreen.tsx`

**Estimated scope:** M

## Task 7: Bandeau et `StaleReading` : « non rafraîchis », avec l'âge

**Description:** Nouveaux textes pour `stale.banner` et `stale.reading` : « Prix {pays} non
rafraîchis : relevé du {date heure} ({âge}) ». On retire la mention « 48 h » de `stale.country`,
dans les 4 langues. Le bandeau et `StaleReading` passent l'âge via `formatInstantAge`. La mécanique
de masquage ne change pas.

**Acceptance criteria:**
- [x] Texte fr du bandeau pour Burgos : il nomme l'Espagne, la date et l'heure absolues, et « il y a 32 h » (S1)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] Aucune chaîne `stale.*` ne mentionne « 48 » ; mêmes placeholders dans les 4 langues (S8)
  verify: `node --test apps/web/scripts/test/price-age.test.mjs`
- [x] Types, lint et build propres (S9)
  verify: `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Verification:**
- [x] `node --test apps/web/scripts/test/price-age.test.mjs apps/web/scripts/test/freshness.test.mjs`

**Dependencies:** Task 2

**Files likely touched:**
- `apps/web/src/components/StaleDataBanner.tsx`
- `apps/web/src/components/StaleReading.tsx`
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/price-age.test.mjs`

**Estimated scope:** S

## Checkpoint B: site (après T4-T7)
- [x] `npm --prefix apps/web test` vert
- [x] `cd apps/web && npx tsc -b` propre ; `npm --prefix apps/web run lint` propre ; `npm --prefix apps/web run build` OK
- [x] S1-S9 cochés

## Task 8: Vérification finale S1-S11

**Description:** Lancer chaque commande S1-S11 de la spec et noter le résultat ici. Vérifier ensuite
que le pipeline, les workflows et Android sont intacts. La revue visuelle reste à faire par la
revue : `meta.json` local avec ES `stale` à J−32 h, liste, popover, fiche et bandeau, à 390 px et à
1280 px.

**Acceptance criteria:**
- [x] Pipeline, workflows et Android intacts (S10)
  verify: `git diff --quiet $(git merge-base main HEAD) -- .github apps/android apps/web/scripts/lib apps/web/scripts/process-data.mjs apps/web/scripts/process-data-iberia.mjs apps/web/scripts/finalize-meta.mjs`
- [x] Suite complète et tests du push verts (S11)
  verify: `npm --prefix apps/web test && node --test .github/checks/`
- [x] Types, lint et build propres (S9)
  verify: `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Verification:**
- [x] Les commandes S1-S11 sont toutes lancées, et leur résultat est noté sous cette tâche

**Résultats (23/12/2026, sur le commit de T7) :**
- S1-S5, S7 bis, S8 : `price-age.test.mjs` + `freshness.test.mjs` → 42/42 verts. S6 : `source.test.mjs` → 10/10.
  S7 : `render-age.test.mjs` → 9/9 (`PriceAgeText`, `PriceSourceLine`, `StationListItem` rendus en SSR par Vite,
  sans dépendance ajoutée). Les 4 fichiers ensemble : 61/61.
- S7 bis (grep) : `StaleReading` absent de `StationDetailScreen.tsx` ; `countryShownElsewhere` présent dans
  `StationCard.tsx` et `StationPopover.tsx`.
- S9 : `tsc -b` propre ; lint 0 erreur, 15 avertissements, tous dans des fichiers existants (dette notée dans
  `eslint.config.js`), aucun dans le code de ce lot ; `vite build` OK.
- S10 : diff vide contre la base réelle de la branche, `origin/main` = `a9d38d3`. **Écart :** la ref locale
  `main` de ce dépôt est en retard (`d4869e1`, avant #53 et #54). `git merge-base main HEAD` renvoie donc ce
  vieux commit, et la commande telle qu'écrite verrait les changements de #53/#54 (7 fichiers dans `.github` et
  `scripts/lib`), pas ceux de ce lot. Avec `main` à jour, elle passe. La ref n'a pas été touchée (partagée avec les
  autres worktrees).
- S11 : `npm --prefix apps/web test` → 320/320 ; `node --test .github/checks/` → 12/12.
- Reste à la revue : le contrôle visuel (390 px et 1280 px, `meta.json` local avec ES `stale` à J−32 h).

**Dependencies:** Tasks 1-7

**Files likely touched:**
- `tasks/todo.md`

**Estimated scope:** XS
