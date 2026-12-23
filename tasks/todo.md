# Todo : l'heure exacte partout, une fiche qui ne se contredit plus

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Task 1: Le format d'un relevé, à l'heure de la station (A1, A2, R1)

**Description:** Créer le module pur `src/lib/readingTime.ts` : `stationTimeZone(country, lat, lng)`,
`countryTimeZone(country)`, jour d'un instant dans un fuseau, écart en jours de calendrier dans ce
fuseau, et les libellés d'A1 (court et « dans une phrase ») pour un instant et pour un jour seul. Mention
« (heure locale) » si le fuseau de l'appareil, passé en paramètre, donne une autre heure. Ajouter les clés
`time.atToday`, `time.atYesterday`, `time.atDate`, `time.onDate`, `time.withAge`, `time.localTime` dans
les 4 langues. Tests rouges d'abord.

**Acceptance criteria:**
- [ ] S1 : aujourd'hui, hier, plus ancien, autre année, jour seul sans aucune heure, date illisible, instant légèrement futur
  verify: `node --test apps/web/scripts/test/reading-time.test.mjs`
- [ ] S2 (format) : Portugal en été (12:40Z → 13:40), Canaries, Madère, Açores, passage de minuit, « heure locale » seulement si les horloges diffèrent ; vert sous 3 fuseaux de machine
  verify: `for z in UTC Europe/Paris America/New_York; do TZ=$z node --test apps/web/scripts/test/reading-time.test.mjs || exit 1; done`
- [ ] S8 (clés `time.*`) : 4 langues, mêmes placeholders ; « a la / a las » et « à / às » selon l'heure, dont 00:30 et 01:05 en es et pt
  verify: `node --test apps/web/scripts/test/reading-time.test.mjs`

**Verification:**
- [ ] Types : `cd apps/web && npx tsc -b`

**Dependencies:** None

**Files likely touched:**
- `apps/web/src/lib/readingTime.ts`
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/reading-time.test.mjs`

**Estimated scope:** M

## Task 2: L'heure exacte sur la fiche d'une borne (A3, R2)

**Description:** Dans `EvStationCard.tsx`, écrire l'heure dans les deux branches (relevé récent et relevé
de plus de 4 h) avec le fuseau de la borne (`evCountryOf` + coordonnées). Supprimer `agoLabel`. Mettre à
jour `ev.readingAt` et `ev.availabilityOld` dans les 4 langues. Test SSR sur le harnais de
`render-age.test.mjs`.

**Acceptance criteria:**
- [ ] S3 : « Relevé à 13:40 · il y a 25 min » ; « Disponibilité relevée à 08:10 (il y a 5 h), peut avoir changé » ; « hier à … » si le relevé est de la veille ; sans disponibilité, texte actuel inchangé
  verify: `node --test apps/web/scripts/test/render-reading.test.mjs && ! grep -q agoLabel apps/web/src/components/ev/EvStationCard.tsx`
- [ ] La règle des 4 h et ses tests ne changent pas
  verify: `node --test apps/web/scripts/test/ev-free-now.test.mjs && git diff --quiet $(git merge-base main HEAD) -- apps/web/src/lib/evFreeNow.ts apps/web/scripts/test/ev-free-now.test.mjs`

**Verification:**
- [ ] `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Dependencies:** Task 1

**Files likely touched:**
- `apps/web/src/components/ev/EvStationCard.tsx`
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/render-reading.test.mjs`

**Estimated scope:** S

## Checkpoint: format et bornes (après T1-T2)
- [ ] Suite complète, types, lint : `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

## Task 3: L'âge d'un prix donne l'heure quand elle existe (R3)

**Description:** `priceAge` compte les jours dans le fuseau de la station (paramètre facultatif, défaut :
fuseau principal du pays) ; `formatPriceAge` et `priceAgeView` prennent leurs libellés dans
`readingTime.ts`. Seuils d'alerte inchangés. Mettre à jour les seules attentes listées en A7, en valeurs
exactes.

**Acceptance criteria:**
- [ ] S6 : prix espagnol → « hier à 13:00 · il y a 32 h » ; prix FR et PT → jour seul, jamais d'heure
  verify: `node --test apps/web/scripts/test/price-age.test.mjs apps/web/scripts/test/render-age.test.mjs`
- [ ] À 00 h 30 à Paris, un tarif portugais du jour (au Portugal) est « aujourd'hui »
  verify: `for z in UTC Europe/Paris America/New_York; do TZ=$z node --test apps/web/scripts/test/price-age.test.mjs || exit 1; done`

**Verification:**
- [ ] `npm --prefix apps/web test && (cd apps/web && npx tsc -b)`

**Dependencies:** Task 1

**Files likely touched:**
- `apps/web/src/lib/priceAge.ts`
- `apps/web/scripts/test/price-age.test.mjs`, `apps/web/scripts/test/render-age.test.mjs`

**Estimated scope:** S

## Task 4: Le fuseau de la station branché dans les écrans (R3, R5)

**Description:** `usePriceAgeView` rend `ageOf(station, fuelPrice)` et passe le fuseau de la station et
celui de l'appareil. Adapter les appelants (liste, bulle, carte des favoris, fiche). `StaleReading` reçoit
la station et affiche l'heure de celle-ci. Dans `StationCard`, « Mis à jour {time} » utilise la forme
« dans une phrase » (« Mis à jour le 14 déc. · il y a 9 j »).

**Acceptance criteria:**
- [ ] Plus aucun appel `ageOf(station.id` ; `StaleReading` ne formate plus dans le fuseau de l'appareil
  verify: `! grep -rnE "ageOf\((p\.)?station\.id" apps/web/src && (cd apps/web && npx tsc -b)`
- [ ] Suite et lint verts
  verify: `npm --prefix apps/web test && npm --prefix apps/web run lint`

**Verification:**
- [ ] Build : `npm --prefix apps/web run build`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/src/hooks/usePriceAgeView.ts`
- `apps/web/src/components/StaleReading.tsx`, `StationPopover.tsx`, `StationCard.tsx`
- `apps/web/src/screens/MapScreen.tsx`, `StationDetailScreen.tsx` (une ligne chacun)

**Estimated scope:** M (6 fichiers, dont 4 pour le seul changement de signature)

## Task 5: Même relevé, même heure : bandeau et Réglages (R5)

**Description:** `StaleDataBanner` et les lignes par pays de `SettingsScreen` affichent la date dans le
fuseau principal du pays (`countryTimeZone`), par le paramètre `timeZone` existant de `staleCountryText` et
de `formatReading`.

**Acceptance criteria:**
- [ ] Le bandeau d'un relevé portugais d'été (12:40Z) donne 13:40, quel que soit le fuseau de la machine
  verify: `for z in UTC Europe/Paris America/New_York; do TZ=$z node --test apps/web/scripts/test/price-age.test.mjs || exit 1; done`
- [ ] Les deux composants passent un fuseau de pays
  verify: `grep -q countryTimeZone apps/web/src/components/StaleDataBanner.tsx && grep -q countryTimeZone apps/web/src/screens/SettingsScreen.tsx`

**Verification:**
- [ ] `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/src/components/StaleDataBanner.tsx`
- `apps/web/src/screens/SettingsScreen.tsx`
- `apps/web/scripts/test/price-age.test.mjs`

**Estimated scope:** S

## Checkpoint: heure de la station (après T3-T5)
- [ ] S2 et S6 verts : `for z in UTC Europe/Paris America/New_York; do TZ=$z node --test apps/web/scripts/test/reading-time.test.mjs apps/web/scripts/test/price-age.test.mjs apps/web/scripts/test/source.test.mjs || exit 1; done`

## Task 6: L'en-tête de la fiche commence par le tarif (A4, R4)

**Description:** Ajouter `detailHeaderView(...)` dans `source.ts` : ligne principale (tarif de la station en
FR et PT ; relevé national nommé en ES), note espagnole, ligne secondaire (source et fichier national,
« récupéré » en FR et PT), sans répétition de la date en ES sauf pays non rafraîchi. `PriceSourceLine`
affiche les deux lignes et garde l'alerte pays. Clés `source.tariffLead`, `source.snapshotLead`,
`source.snapshotNote`, `source.reading`, `source.fetched` dans les 4 langues. Brancher
`StationDetailScreen`.

**Acceptance criteria:**
- [ ] S4 (rejeu D2) : PT, tarif du 14/12, fichier d'il y a 1 h, le 23/12 → « Tarif Gazole mis à jour par la station le 14 déc. · il y a 9 j » avant « fichier national récupéré le … (il y a 1 h) »
  verify: `node --test apps/web/scripts/test/source.test.mjs apps/web/scripts/test/render-reading.test.mjs`
- [ ] S5 : ES jamais « mis à jour par la station », date non répétée ; ES non rafraîchie → alerte, date et raison présentes ; carburant sélectionné absent → premier affiché ; `meta` nul → pas de date nationale
  verify: `node --test apps/web/scripts/test/source.test.mjs`
- [ ] S8 (clés `source.*`) : 4 langues, mêmes placeholders
  verify: `node --test apps/web/scripts/test/source.test.mjs`

**Verification:**
- [ ] `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Dependencies:** Task 4

**Files likely touched:**
- `apps/web/src/lib/source.ts`
- `apps/web/src/components/PriceSourceLine.tsx`
- `apps/web/src/screens/StationDetailScreen.tsx`
- `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/source.test.mjs`, `apps/web/scripts/test/render-reading.test.mjs`

**Estimated scope:** M

## Task 7: « €/L » et l'organisme source dès la bulle (A5, A6, R6)

**Description:** `formatPricePerLitre` dans `format.ts`, utilisé par la bulle (prix principal et autres
carburants), la liste, la carte des favoris et la fiche. Dans la bulle, une ligne « Source : {organisme} »
avec la mention non officielle, sans hôte ni date du fichier national ; elle peut passer sur deux lignes.
Les épingles ne changent pas.

**Acceptance criteria:**
- [ ] S7 : chaque montant de la bulle porte « €/L », l'organisme source est écrit, aucun « fichier national »
  verify: `node --test apps/web/scripts/test/render-reading.test.mjs apps/web/scripts/test/source.test.mjs`
- [ ] Épingles inchangées : `MapScreen.tsx` n'utilise pas `formatPricePerLitre`
  verify: `! grep -q formatPricePerLitre apps/web/src/screens/MapScreen.tsx && git diff --quiet $(git merge-base main HEAD) -- apps/web/src/lib/evPin.ts`

**Verification:**
- [ ] `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint`

**Dependencies:** Task 6

**Files likely touched:**
- `apps/web/src/lib/format.ts`, `apps/web/src/lib/source.ts`
- `apps/web/src/components/StationPopover.tsx`, `StationCard.tsx`, `StationListItem.tsx`
- `apps/web/src/screens/StationDetailScreen.tsx`
- `apps/web/scripts/test/render-reading.test.mjs`

**Estimated scope:** M

## Checkpoint: demande couverte (après T6-T7)
- [ ] Suite, types, lint, build : `npm --prefix apps/web test && (cd apps/web && npx tsc -b) && npm --prefix apps/web run lint && npm --prefix apps/web run build`

## Task 8: Preuves de bout en bout (S9)

**Description:** Créer `e2e/reading-time.spec.ts` sur les stubs existants (`stubs.ts`, `map.ts`) :
`page.clock.install`, `page.route` pour `meta.json`, un fichier de stations et une tuile de bornes simulés
près de Bayonne. Trois scénarios de la spec, dans les deux tailles, plus un contrôle de largeur (puce du prix
principal, puce de date et ligne de source de la bulle, heure de la liste : rien de coupé ; le nom, l'adresse
et la rangée défilante des autres carburants ne sont pas concernés). Installer Chromium d'abord ; si c'est impossible, écrire ici le
message d'erreur exact, sans cocher.

**Acceptance criteria:**
- [ ] S9 : scénarios bulle, fiche portugaise et borne verts en 1280×800 et 390×844, 3 fois de suite
  verify: `npm --prefix apps/web run test:e2e -- reading-time --repeat-each=3`
- [ ] Les scénarios de la carte restent verts
  verify: `npm --prefix apps/web run test:e2e`

**Verification:**
- [ ] Navigateur : `npm --prefix apps/web run test:e2e:install`

**Dependencies:** Tasks 2, 7

**Files likely touched:**
- `apps/web/e2e/reading-time.spec.ts`
- `apps/web/e2e/stubs.ts` (données simulées)

**Estimated scope:** M

## Task 9: Vérification finale

**Description:** Passer tous les critères S1 à S12 et la revue visuelle de la spec.

**Acceptance criteria:**
- [ ] S1-S8 : tests du lot verts sous 3 fuseaux
  verify: `for z in UTC Europe/Paris America/New_York; do TZ=$z npm --prefix apps/web test || exit 1; done`
- [ ] S9 : bout en bout vert
  verify: `npm --prefix apps/web run test:e2e`
- [ ] S10 : périmètre intact
  verify: `git diff --quiet $(git merge-base main HEAD) -- apps/web/scripts/lib ':(glob)apps/web/scripts/*.mjs' apps/web/public/data .github/workflows apps/android apps/web/src/lib/evPin.ts`
- [ ] S11 : types, lint et build propres
  verify: `cd apps/web && npx tsc -b && npm run lint && npm run build`
- [ ] S12 : tests du push verts
  verify: `node --test .github/checks/`
- [ ] Seules les attentes d'A7 ont changé dans les tests existants (relecture du diff de `price-age`, `render-age` et `source`)
- [ ] Revue visuelle à 390 px et 1280 px : bulle espagnole (nom long), ligne de liste espagnole, fiche portugaise ancienne, fiche borne

**Dependencies:** Tasks 1-8

**Files likely touched:** aucun (corrections éventuelles dans les fichiers des tâches précédentes)

**Estimated scope:** XS
