---
risk: routine
status: approved
date: 2026-12-23
---

# Spec : l'âge réel et la source de chaque prix — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 23/12/2026). Les choix ci-dessous
> ont été tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée :
> [`docs/specs/2026-12-23-prix-espagnols-figes-spec.md`](docs/specs/2026-12-23-prix-espagnols-figes-spec.md).

## Objectif

Le rapport de défauts du 23/12/2026 décrit deux constats d'utilisateurs :

- **D1 (Burgos).** Tous les prix datent d'environ 32 h, parce que les données espagnoles ne sont plus
  rafraîchies. Ils sont marqués « hier », sans heure. La carte et la fiche n'en disent rien : seul
  l'écran Réglages le reconnaît. La fiche ne nomme pas la source.
- **D2 (Melgaço).** Les deux stations portugaises les plus proches (Beq à 1 km, Cepsa à 900 m)
  montrent des prix du 14/12, vieux de 8 jours. Les quatre stations espagnoles voisines sont
  marquées « hier » mais ont en réalité environ 32 h. Une seule station sur sept a un prix vraiment
  récent, et rien ne le distingue.

Ce que l'utilisateur doit pouvoir faire après ce lot, **là où il compare les prix** (liste de la
carte, popover, carte de station, fiche) :

1. lire l'âge réel de chaque prix, **à l'heure près** quand la source donne l'heure (Espagne) ;
2. voir d'un coup d'œil qu'un prix est ancien (plus de 72 h) ou que son pays n'est plus rafraîchi ;
3. savoir, sur la fiche, **d'où vient le prix** (organisme, hôte réellement utilisé, officiel ou non)
   et de quand date le relevé.

Pour qui : le conducteur qui compare des stations proches, surtout sur la route France → Espagne →
Portugal (Antony → Melgaço).

## Constats (lus dans le code le 23/12/2026, `main` = `a9d38d3`)

Les causes de D1 et D2 sont toutes côté site. Le pipeline publie déjà ce qu'il faut.

- **C1 — L'indicateur pays se déclenche trop tard.** `isCountryStale` (`src/lib/freshness.ts`) ne
  regarde que l'âge, avec un seuil de 48 h. Or 32 h < 48 h, donc ni le bandeau
  (`StaleDataBanner`) ni `StaleReading` ne s'affichent. Réglages réagit, lui, parce qu'il teste
  `status !== 'ok'` (`SettingsScreen.tsx`, `notUpdated`). C'est exactement « seul l'écran Réglages
  le reconnaît ».
- **C2 — Le `d` espagnol n'a pas d'heure.** `buildSpainGroups` (`scripts/lib/iberia.mjs`) écrit
  `d` = jour de `Fecha` (`YYYY-MM-DD`). `timeAgo` passe alors par `calendarDaysAgo`, qui renvoie
  « hier ». L'instant exact existe pourtant : `meta.countries.ES.lastUpdate`, qui est le `Fecha` du
  relevé converti depuis l'heure de Madrid. Il reste celui des fichiers gardés quand l'Espagne est
  `stale` (`runCountry`, `publish.mjs`).
- **C3 — Piège : `timeAgo` arrondit à des jours dès 24 h.** Même avec l'instant exact, 32 h donne
  `Math.round(32 / 24)` = « il y a 1 j ». Brancher l'instant sans changer le format ne corrige pas
  D1.
- **C4 — La liste ne signale rien.** `StationListItem` affiche l'âge (`freshness`) en gris, sans
  icône. C'est pourtant la vue où l'on compare les stations proches. L'icône 72 h (`isStale`,
  réglage `showStaleWarning`, `true` par défaut) n'existe que dans `StationCard` et
  `StationPopover`. À Melgaço, un prix vieux de 8 jours ressemble donc à un prix frais dans la
  liste.
- **C5 — La fiche cache l'âge.** Dans `StationDetailScreen.tsx` (bloc des prix, vers la l. 320),
  l'âge d'un carburant n'apparaît que si la variation hebdomadaire est nulle ou absente. Sinon, la
  fiche n'affiche aucune date.
- **C6 — La source n'est affichée nulle part.** `meta.countries[c].feed` (`{ id, official }`) est
  publié depuis le 09/12/2026, mais aucun composant ne le lit. Les `id` réellement écrits par le
  pipeline sont :
  - FR : `donnees.roulez-eco.fr` ;
  - ES : `energia.serviciosmin.gob.es`, `sedeaplicaciones.minetur.gob.es`, `geoportalgasolineras.es`,
    `energia.serviciosmin.gob.es (FiltroProvincia)` et `preciosgasolina.es` (non officiel) ;
  - PT : `precoscombustiveis.dgeg.gov.pt`.
- **C7 — Le Portugal date au jour.** `buildPortugalGroups` garde la date et jette l'heure de
  `DataAtualizacao` (`"2026-07-06 17:25"` → `"2026-07-06"`). La France fait de même
  (`formatDate(maj)`). Le `d` d'une station PT ou FR est la date à laquelle **la station** a saisi
  son prix. Les prix du 14/12 de D2 sont donc probablement réels : la station n'a rien saisi depuis.
  Ce n'est pas une panne (**non vérifié** sur le flux DGEG du 22/12 : le site en ligne n'a pas été lu,
  il est hors du worktree).
- **C8 — Le format de `d` est un contrat partagé.** Il est lu par `apps/android` (`Models.kt`,
  `Time.kt` : `LocalDate.parse`) et par `generate-history-countries.mjs`, qui compare des chaînes.
- **C9 — Outils de test.** Pas de bibliothèque de test de composants. Les modules purs `.ts` se
  testent par `node --test` (type stripping, imports `.ts` autorisés par `allowImportingTsExtensions`).
  Vite 7.3 est une dépendance directe : `createServer` + `ssrLoadModule` peut compiler un TSX pour
  le rendre avec `react-dom/server`, sans nouvelle dépendance.

## Décisions (tranchées en headless, avec leur trade-off)

- **A1 — Un pays est « non rafraîchi » plus tôt.** On ajoute `isCountryLate(meta, c, now)` :
  - vrai si `status === 'stale'` **et** relevé de plus de **6 h** ;
  - vrai aussi si le relevé a plus de **48 h**, quel que soit le statut (filet si le robot de données
    s'arrête complètement).

  Le bandeau, `StaleReading` et l'alerte sur les prix utilisent `isCountryLate`. En revanche,
  `isCountryStale` (48 h, âge seul) **ne change pas** : il reste la parité avec le rapport rouge du
  workflow (`scripts/lib/meta.mjs`) et l'icône forte de Réglages.
  - *Pourquoi :* ce n'est pas re-litiger le seuil de 48 h de #54. Ce seuil est la cause directe de
    D1, et le rapport de défauts demande d'en sortir.
  - *Pourquoi 6 h :* c'est 3 fois la cadence visée du robot (environ 2 h, `update-data.yml`). Un seul
    run raté ne déclenche donc pas d'alerte. `stale` est une preuve d'échec, pas une supposition
    (règle « on ne crie pas sans preuve » de #54).
  - *Trade-off :* deux seuils coexistent. Un pays peut être « non rafraîchi » (plus de 6 h, `stale`)
    sans être rouge dans le workflow (48 h). Les libellés disent « non rafraîchi », jamais « 48 h ».
  - *Écart assumé, Réglages :* l'icône rouge de Réglages reste à 48 h (`countryRows`, test
    `deepEqual` existant, non modifié). Entre 6 h et 48 h en `stale`, Réglages montre déjà son icône
    neutre (`notUpdated`) et le texte `settings.countryLagging`. Le signal y est donc présent, mais
    plus faible que sur le bandeau.
- **A2 — L'âge d'un prix vient d'une seule fonction pure.** Elle s'appelle
  `priceAge(stationId, fuelPrice, meta, now)`, dans le nouveau module `src/lib/priceAge.ts`. Elle
  renvoie `{ precision: 'instant' | 'day', at, day, ageMs, old, countryLate }`.
  - **ES :** l'instant est `meta.countries.ES.lastUpdate`, mais **seulement** si son jour à l'heure
    de Madrid est égal au `d` de la station. Sinon (`meta.json` et fichiers de dates différentes,
    cache), on revient à la précision au jour. On n'invente jamais une heure.
  - **FR et PT :** précision au jour (C7, C8).
  - `old` : plus de 72 h. Pour un instant, c'est l'âge exact. Pour un jour, c'est la règle actuelle
    d'`isStale` (minuit UTC + 72 h), qui reste inchangée.
- **A3 — Les libellés d'âge.** Ils sont produits par une fonction pure
  `formatPriceAge(age, messages, localeTag, timeZone?)`, qui prend un dictionnaire en entrée pour
  être testable sans React.
  - Instant :
    - moins d'1 min → « à l'instant » ;
    - moins d'1 h → « il y a N min » ;
    - **moins de 48 h → « il y a N h »** ;
    - moins de 7 j → « il y a N j » ;
    - au-delà → la date.

    Le titre (infobulle) et la fiche affichent en plus la date et l'heure absolues, par exemple
    « 21/12/2026 12:00 ».
  - Jour : « aujourd'hui », « hier », puis « 14 déc. · il y a 8 j ». Le nombre de jours est
    désormais écrit.
  - `timeAgo` (`lib/data.ts`) délègue ses instants à la même règle des 48 h. Réglages et Tendances
    affichent donc aussi « il y a 32 h ».
  - *Trade-off :* « hier » reste affiché pour un prix FR ou PT saisi hier, faute d'heure dans les
    données (C7). C'est exact au jour, et c'est dit (A6).
- **A4 — Alerte sur le prix, partout où il est lu.** La liste, le popover, la carte de station et
  la fiche affichent une icône d'alerte, la couleur `text-error` et une raison lisible par lecteur
  d'écran dans deux cas :
  - `old`, avec `showStaleWarning` actif (réglage existant, conservé) ;
  - `countryLate`, sans dépendre du réglage, puisque c'est une information sur la source.

  Si les deux s'appliquent, une seule icône est affichée, et la raison « non rafraîchi » prime.

  **Un seul indicateur pays par vue.** `StaleReading` est déjà monté dans `StationCard`,
  `StationPopover` et `StationDetailScreen`. Sans règle, Burgos aurait deux alertes rouges sur la
  même carte. On fixe donc qui porte l'indicateur dans chaque vue :

  | Vue | Porteur de l'indicateur pays | Alerte de l'âge du prix |
  |---|---|---|
  | Liste de la carte | `PriceAgeText` (`warn = 'countryLate'`) | `old` ou `countryLate` |
  | Carte de station, popover | `StaleReading` (existant) | `old` seulement |
  | Fiche | `PriceSourceLine`, qui **remplace** `StaleReading` | `old` seulement |

  `priceAgeView` prend une option `countryShownElsewhere`. Quand elle vaut vrai, `countryLate`
  ne produit pas d'alerte sur le prix.
- **A5 — Source nommée sur la fiche.** Une ligne « Source : {organisme} · {hôte} » apparaît
  au-dessus des prix, suivie de « relevé du {date heure} ({âge}) ». Elle est donnée par la fonction
  pure `sourceOf(meta, country)`.

  | `feed.id` | Organisme affiché | Hôte affiché |
  |---|---|---|
  | `donnees.roulez-eco.fr` | prix-carburants.gouv.fr | donnees.roulez-eco.fr |
  | `energia.serviciosmin.gob.es`, `… (FiltroProvincia)`, `sedeaplicaciones.minetur.gob.es`, `geoportalgasolineras.es` | Ministère espagnol de la Transition écologique (MITECO) | l'hôte, sans le suffixe entre parenthèses |
  | `precoscombustiveis.dgeg.gov.pt` | Direção-Geral de Energia e Geologia (DGEG) | l'hôte |
  | `preciosgasolina.es` ou tout `official: false` | l'hôte | l'hôte, avec la mention « source non officielle » |
  | id inconnu | l'hôte brut | l'hôte brut |
  | `feed` absent (metas d'avant le 09/12) ou `meta` nul | l'organisme officiel par défaut du pays | aucun |

  - *Vérifié au lot #54 (non relu ici) :* MITECO est l'organisme cité par les pages « consultas de
    carburantes ».
  - *Déduit, non lu :* DGEG, d'après le domaine `dgeg.gov.pt`.
  - *Non vérifié :* le nom officiel de l'opérateur de prix-carburants.gouv.fr. On affiche donc le nom
    du site, pas un ministère.
  - Les noms d'organismes sont traduits dans les 4 langues ; les hôtes ne le sont pas.
- **A6 — Aucune donnée ne change.** Le format de `d` reste tel quel (C8), et le pipeline comme les
  workflows ne sont pas touchés. L'heure portugaise (`DataAtualizacao`) et l'heure française
  (`maj`) sont différées (Hors périmètre).
- **A7 — Composants minces, testés par rendu SSR.** Toute la décision vit dans les fonctions pures.
  Les composants affichent les `PriceAgeView` qu'on leur donne, de la forme
  `{ label, title, warn: null | 'old' | 'countryLate' }`. Deux petits composants nouveaux,
  `PriceAgeText` et `PriceSourceLine`, sont rendus par `react-dom/server` via `ssrLoadModule` de
  Vite (C9).
  - *Repli :* si ce harnais n'est pas faisable sans nouvelle dépendance, la tâche le signale, et ces
    critères (S7) passent au contrôle visuel de la revue. Aucune dépendance n'est ajoutée.

## Exigences

- **R1 (`freshness.ts`) :**
  - `COUNTRY_LATE_STALE_MS = 6 h` ;
  - `isCountryLate(meta, c, now)` selon A1 ;
  - `staleCountries` et `stationReading` passent sur `isCountryLate` ;
  - `isCountryStale`, `countryRows` et `COUNTRY_STALE_MS` sont inchangés, ainsi que leurs tests.
- **R2 (`priceAge.ts`, pur) :** `priceAge`, `formatPriceAge` et `formatInstantAge` (la règle des
  instants d'A3, réutilisée par `timeAgo`), plus `priceAgeView(...)`, qui donne
  `{ label, title, warn }` selon A4.
- **R3 (`source.ts`, pur) :** `sourceOf(meta, country)` → `{ nameKey | name, host | null, official }`
  selon A5.
- **R4 (liste) :** `StationListItem` reçoit un `PriceAgeView` à la place de la chaîne `freshness`.
  `MapScreen` le calcule avec `useMeta()`, sans requête par station.
- **R5 (popover, carte, fiche) :** ces vues utilisent `PriceAgeText`, avec
  `countryShownElsewhere: true`. Dans la fiche :
  - chaque carburant affiche toujours son âge, **en plus** de la variation hebdomadaire (C5) ;
  - `PriceSourceLine` apparaît en tête du bloc des prix et remplace `StaleReading` (A4, un seul
    indicateur pays par vue).
- **R5 bis (composants sans i18n) :** `PriceAgeView` porte aussi la raison déjà traduite,
  `{ label, title, warn, reason }`. `PriceAgeText` et `PriceSourceLine` n'appellent donc pas
  `useI18n` et se rendent en SSR sans provider. En SSR, `detectLocale` lit `localStorage` et
  `navigator`, ce qui donnerait `en` sous Node.
- **R5 ter (pluriels) :** `formatPriceAge` applique la même interpolation que `i18n/index.tsx`,
  y compris la forme « singulier|pluriel » choisie par `n`. Cette fonction `format` est extraite
  dans un module pur partagé, pour éviter une deuxième implémentation.
- **R6 (bandeau et `StaleReading`) :** nouveaux textes, « Prix {pays} non rafraîchis : relevé du
  {date heure} ({âge}) ». On retire la mention « 48 h » de `stale.country`. La mécanique de masquage
  ne change pas.
- **R7 (i18n) :** chaque nouvelle clé existe en fr, es, pt et en, avec les mêmes `{placeholders}`
  dans les 4 langues.
- **R8 (inchangé) :** rien ne change dans `apps/web/scripts/lib/`, `apps/web/scripts/*.mjs`,
  `.github/` ni `apps/android/`.

## Commandes

```
Tests (toute la suite)    npm --prefix apps/web test
Un fichier de test        node --test apps/web/scripts/test/<nom>.test.mjs
Lint                      npm --prefix apps/web run lint
Types                     cd apps/web && npx tsc -b
Build                     npm --prefix apps/web run build
Tests du push (existants) node --test .github/checks/
```

## Structure touchée

```
apps/web/src/lib/freshness.ts              isCountryLate (A1)
apps/web/src/lib/priceAge.ts               nouveau, pur (A2, A3, A4)
apps/web/src/lib/source.ts                 nouveau, pur (A5)
apps/web/src/lib/data.ts                   timeAgo délègue à formatInstantAge
apps/web/src/components/PriceAgeText.tsx   nouveau
apps/web/src/components/PriceSourceLine.tsx  nouveau
apps/web/src/components/StationListItem.tsx, StationPopover.tsx, StationCard.tsx,
  StaleReading.tsx, StaleDataBanner.tsx
apps/web/src/screens/MapScreen.tsx, StationDetailScreen.tsx
apps/web/src/i18n/messages.ts
apps/web/scripts/test/price-age.test.mjs   nouveau (rejoue D1 et D2)
apps/web/scripts/test/source.test.mjs      nouveau
apps/web/scripts/test/render-age.test.mjs  nouveau (SSR, A7)
apps/web/scripts/test/freshness.test.mjs   complété (isCountryLate), rien de retiré
```

## Style de code

Le style du dépôt s'applique : modules purs sans import de valeur React, imports `.ts` explicites,
commentaires qui donnent le **pourquoi**, et tests `node:test` + `assert/strict` avec des titres en
français.

```ts
/** A1 : `stale` depuis plus de 6 h, ou plus de 48 h quoi qu'il arrive. Jamais sans date lisible. */
export function isCountryLate(meta: Meta, country: CountryCode, now: number = Date.now()): boolean {
  const iso = readingOf(meta, country);
  if (iso === null) return false;
  const age = now - Date.parse(iso);
  const failed = meta?.countries?.[country]?.status === 'stale';
  return age > COUNTRY_STALE_MS || (failed && age > COUNTRY_LATE_STALE_MS);
}
```

## Stratégie de test

- **Rejeu du rapport, en logique pure** (`price-age.test.mjs`).
  - Horloge `NOW = 2026-12-22T20:00:00Z`. Elle reste hors minuit à Paris comme en UTC, pour que le
    test passe quel que soit le fuseau du runner.
  - Fixture **Burgos** (D1) : station `ES-09`, `d = 2026-12-21`, ES `stale` avec
    `lastUpdate = NOW − 32 h`.
  - Fixture **Melgaço** (D2), 7 stations :
    - 2 PT avec `d = 2026-12-14` ;
    - 4 ES comme Burgos ;
    - 1 PT avec `d = 2026-12-22`.
  - Les chaînes fr sont comparées **mot pour mot** avec `MESSAGES.fr`. Pour l'espagnol, on vérifie au
    moins que le libellé contient « 32 h ».
- **Cas limites :**
  - seuil de 6 h (5 h 59 / 6 h 01) et de 48 h ;
  - `status` `ok`, `stale`, `unknown` ou absent ;
  - date absente, illisible ou future ;
  - garde du jour de Madrid ES (`d` ≠ jour de `lastUpdate`), et passage minuit à Madrid
    (`lastUpdate` à 23:30Z le 20/12 = 21/12 à Madrid) ;
  - `meta` nul ;
  - `showStaleWarning` à faux.
- **Rendu** (`render-age.test.mjs`, A7) : Vite `createServer({ configFile: false, … })` +
  `ssrLoadModule`, puis `renderToString` de `PriceAgeText`, `PriceSourceLine` et `StationListItem`
  avec les fixtures. On vérifie la présence du texte, de l'icône d'alerte et de la raison
  `sr-only`, et l'absence d'alerte sur la station fraîche.
- La non-régression repose sur la suite complète, sans retirer ni affaiblir aucun test.

## Critères de réussite (chacun avec sa commande)

| # | Critère | Vérification |
|---|---|---|
| S1 | **D1 rejoué** : la station de Burgos affiche « il y a 32 h » et non « hier » ; elle a pour titre la date et l'heure absolues du relevé et `warn = 'countryLate'`. `staleCountries` contient ES, donc le bandeau s'affiche. Le texte du bandeau nomme l'Espagne, la date, l'heure et « il y a 32 h » | `node --test apps/web/scripts/test/price-age.test.mjs` |
| S2 | **D2 rejoué** : sur les 7 stations, les 2 PT du 14/12 → « 14 déc. · il y a 8 j », `old`, `warn = 'old'` ; les 4 ES → « il y a 32 h », `warn = 'countryLate'` ; la PT du jour → « aujourd'hui », sans alerte. Exactement 1 station sur 7 n'a pas d'alerte | `node --test apps/web/scripts/test/price-age.test.mjs` |
| S3 | `isCountryLate` : `stale` à 5 h 59 → faux, à 6 h 01 → vrai ; `ok` à 47 h → faux, à 48 h 01 → vrai ; `unknown` ou statut absent à 30 h → faux ; date absente, illisible ou future → faux. Les tests existants d'`isCountryStale` et de `countryRows` passent **sans modification** | `node --test apps/web/scripts/test/freshness.test.mjs` |
| S4 | La précision à l'instant ne s'applique qu'à l'Espagne, quand le jour de Madrid de `lastUpdate` est égal à `d`. Sinon, ou pour FR, PT ou `meta` nul, la précision est au jour. Le passage minuit à Madrid est traité | `node --test apps/web/scripts/test/price-age.test.mjs` |
| S5 | `formatInstantAge` : 59 s → « à l'instant », 59 min → « il y a 59 min », 47 h → « il y a 47 h », 49 h → « il y a 2 j », 8 j → date ; `timeAgo` utilise cette règle (lecture du code en revue, `data.ts` importe React) | `node --test apps/web/scripts/test/price-age.test.mjs` |
| S6 | `sourceOf` : chaque ligne du tableau d'A5 ; `(FiltroProvincia)` → MITECO avec l'hôte `energia.serviciosmin.gob.es` ; `preciosgasolina.es` → non officiel ; id inconnu → hôte brut ; `feed` absent → organisme par défaut, hôte `null` | `node --test apps/web/scripts/test/source.test.mjs` |
| S7 | Rendu SSR : `StationListItem` (Burgos) contient « il y a 32 h », l'icône d'alerte et la raison `sr-only` ; la station fraîche n'a pas d'icône ; `PriceSourceLine` (ES `stale`) contient « MITECO », l'hôte et « il y a 32 h » ; PT → « DGEG » | `node --test apps/web/scripts/test/render-age.test.mjs` |
| S8 | Chaque nouvelle clé i18n existe dans les 4 langues, avec les mêmes placeholders | `node --test apps/web/scripts/test/price-age.test.mjs` |
| S9 | Types, lint et build propres | `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build` |
| S7 bis | Un seul indicateur pays par vue (A4) : la fiche n'importe plus `StaleReading` ; la carte de station et le popover passent `countryShownElsewhere` ; `priceAgeView(…, { countryShownElsewhere: true })` pour Burgos → `warn = null` | `node --test apps/web/scripts/test/price-age.test.mjs && ! grep -q "StaleReading" apps/web/src/screens/StationDetailScreen.tsx && grep -q "countryShownElsewhere" apps/web/src/components/StationCard.tsx apps/web/src/components/StationPopover.tsx` |
| S10 | Pipeline, workflows et Android intacts (R8). On compare à la base de la branche, car `main` reçoit chaque jour des commits du robot de données | `git diff --quiet $(git merge-base main HEAD) -- .github apps/android apps/web/scripts/lib apps/web/scripts/process-data.mjs apps/web/scripts/process-data-iberia.mjs apps/web/scripts/finalize-meta.mjs` |
| S11 | Suite complète verte ; tests du push verts | `npm --prefix apps/web test && node --test .github/checks/` |

À contrôler en revue, sur le rendu réel : un `meta.json` local avec ES `stale` à J−32 h, à 390 px et
à 1280 px. On vérifie que la liste, le popover et la fiche affichent l'âge sans le tronquer, et que
la ligne Source ne fait pas déborder la fiche.

## Limites (Toujours / Demander / Jamais)

- **Toujours :**
  - tests avant chaque commit ;
  - les 4 langues ;
  - une alerte qui a une raison lisible par un lecteur d'écran ;
  - aucune heure inventée (A2).
- **Demander d'abord :**
  - changer le format de `d` ou toucher le pipeline ;
  - ajouter une dépendance, y compris un outil de test de composants ;
  - changer `showStaleWarning` ou son défaut.
- **Jamais :**
  - retirer ou affaiblir un test existant ;
  - lire le site en ligne pour « vérifier » une donnée ;
  - pousser sur `main`.

## Hors périmètre (différé)

- **Heure des prix PT et FR :** il faudrait garder l'heure de `DataAtualizacao` et de `maj` dans un
  champ optionnel séparé. Cela touche le contrat de données lu par Android et par l'historique (C8).
  C'est un lot à part. À 8 jours, la précision au jour suffit pour D2.
- **App Android (`apps/android`)** : mêmes libellés et même source, dans son propre lot.
- **Épingles de la carte** : aucun marquage d'âge sur l'épingle elle-même. La liste et le popover,
  ouverts depuis l'épingle, le portent.
- **Tri ou exclusion des prix anciens** dans « la moins chère » : c'est un changement de produit, pas
  un défaut rapporté. À décider par Angelo.
- **Rapport rouge du workflow à 48 h** : inchangé (autre public, lot #54).
- **Vérifier sur le flux DGEG** que les prix du 14/12 sont bien la saisie des stations (C7) : à faire
  hors de cette session.

## Questions ouvertes

Aucune qui bloque. À confirmer en revue :

- le seuil de 6 h d'A1 (3 fois la cadence) ;
- le libellé de l'organisme français (A5, non vérifié, d'où le nom du site plutôt qu'un ministère).
