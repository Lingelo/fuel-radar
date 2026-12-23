---
risk: routine
status: approved
date: 2026-12-23
---

# Spec : l'heure exacte partout, une fiche qui ne se contredit plus — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 23/12/2026). Les choix ci-dessous
> ont été tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée (lot #56) :
> [`docs/specs/2026-12-23-historique-carte-rechargee-spec.md`](docs/specs/2026-12-23-historique-carte-rechargee-spec.md).

## Objectif

Trois constats d'Angelo :

- **D1 — L'heure manque sur les bornes.** La fiche dit « Relevé il y a 2 h », alors que la source
  publie l'heure. Décision d'Angelo (23/12/2026) : il veut l'heure exacte.
- **D2 — L'en-tête trompe.** Autour de Melgaço, la fiche annonce « relevé il y a 1 h » (le fichier
  national) au-dessus d'un tarif que la station n'a pas modifié depuis neuf jours.
- **D3 — Unité et source absentes.** Les montants des carburants n'ont pas d'unité, et il faut ouvrir
  « Plus de détails » pour connaître l'organisme qui les publie.

Pour qui : le conducteur en route, qui décide vite où s'arrêter.

Ce que l'utilisateur doit constater après ce lot :

1. là où l'app connaît l'heure d'un relevé, elle l'écrit, à l'heure locale de la station, avec le
   jour si ce n'est pas aujourd'hui ; la durée l'accompagne ;
2. là où elle ne connaît qu'un jour, elle affiche ce jour seul, sans heure ;
3. l'en-tête des prix d'une fiche commence par la date du tarif de la station ; la date du fichier
   national vient après, plus discrète, et porte son nom ;
4. la première bulle ouverte depuis la carte montre « €/L » et l'organisme source ; les épingles ne
   changent pas.

## Constats (lus dans le code le 23/12/2026, base `main` = `6cfb042`)

### Ce que les données contiennent

- **C1 — France et Portugal : l'app ne reçoit qu'un jour, parce que notre robot retire l'heure.** Les
  flux portent une heure (`maj` en France ; `DataAtualizacao`, par exemple « 2026-07-06 17:25 », au
  Portugal), mais `france.mjs:187` et `iberia.mjs:415` ne gardent que `YYYY-MM-DD`. Mesure sur
  `public/data/departments` : 32 641 prix FR et 7 080 prix PT, tous au format `YYYY-MM-DD`.
  **Conséquence : ce lot ne peut pas afficher l'heure du tarif pour ces deux pays** (les robots sont
  hors périmètre). Voir Hors périmètre, premier point.
- **C2 — Espagne : une heure, mais celle du relevé national.** `d` est le jour de l'instantané du
  ministère (`iberia.mjs`, `Fecha`), le même pour toutes les stations ; l'instant exact est
  `meta.countries.ES.lastUpdate`. Le flux lu par le robot n'a pas de date par station : dire « mis à
  jour par la station » serait faux.
- **C3 — `lastUpdate` n'a pas le même sens partout.** `publish.mjs:278` : l'instant de l'instantané
  quand la source le donne (Espagne seulement, `spain-sources.mjs:270`), sinon l'heure du passage du
  robot (France, Portugal).
- **C4 — Dates différentes sur une même station.** 3 604 des 9 597 stations françaises (38 %) et 21
  des 3 190 portugaises ont des carburants datés de jours différents. Une date d'en-tête sans nom de
  carburant contredirait certaines lignes.
- **C5 — Bornes : instant ISO en UTC** (`av.t`), le plus ancien des relevés des points de la station.
  Publié en France seulement.

### Ce que l'écran affiche

- **C6 — Bornes, deux branches sans heure.** `EvStationCard.tsx` : `ev.readingAt` (durée, arrondie au
  plus proche : 1 h 35 devient « 2 h ») et `ev.availabilityOld` (« il y a {h} h ») au-delà de 4 h.
- **C7 — L'en-tête (`PriceSourceLine`)** affiche « Source : … — relevé du {date} ({ago}) » avec la date
  du pays. C'est aussi le seul indicateur « pays non rafraîchi » de la fiche (lot #55, A4).
- **C8 — Les prix espagnols** affichent « il y a 32 h » ; l'heure n'est que dans l'infobulle,
  inaccessible au doigt.
- **C9 — Le fuseau est celui du téléphone.** `formatReading`, `formatInstantAge` et `calendarDaysAgo`
  utilisent le fuseau de l'appareil ; le paramètre `timeZone` ne sert qu'aux tests. À 00 h 30 à Paris,
  un tarif portugais du jour est annoncé « hier » alors qu'il est 23 h 30 au Portugal.
- **C10 — Îles.** Les données ES contiennent les Canaries (ES-35 et ES-38, 499 stations). Le robot
  accepte Madère et les Açores ; aucune station n'y figure dans les fichiers du dépôt. La France des
  bornes est limitée à la métropole et à la Corse (`ev-model.mjs`, `COUNTRY_BOUNDS`).
- **C11 — Formats `Intl`.** `timeStyle: 'short'` donne « 8:05 » en espagnol et « 08:05 » ailleurs
  (vérifié sous Node 26).

### Outillage

- **C12 — Les données du dépôt ne montrent pas la fonctionnalité.** `meta.json` n'a pas de `countries`
  et `data/ev/` est absent (généré, jamais commité). Les tests ont besoin de données simulées.
- **C13 — Le navigateur Playwright n'est pas installé** dans ce worktree
  (`apps/web/.playwright-browsers` absent). Suite unitaire de départ : 370 tests, tous verts.

## Décisions (tranchées en headless, avec leur trade-off)

- **A1 — Un seul format, l'heure d'abord.** Nouveau module pur `src/lib/readingTime.ts` :

  | Relevé | Libellé court (puce, liste, ligne de prix) | Dans une phrase |
  |---|---|---|
  | instant, aujourd'hui | `à 13:40 · il y a 25 min` | idem |
  | instant, hier | `hier à 13:00 · il y a 32 h` | idem |
  | instant, plus ancien | `14 déc. à 08:05 · il y a 9 j` | `le 14 déc. à 08:05 · il y a 9 j` |
  | jour seul, aujourd'hui / hier | `aujourd'hui` / `hier` | idem |
  | jour seul, plus ancien | `14 déc. · il y a 9 j` | `le 14 déc. · il y a 9 j` |

  - Heure sur deux chiffres, 24 h (`hourCycle: 'h23'`), dans les 4 langues.
  - L'année est ajoutée si elle diffère de l'année en cours à la station (« 14 déc. 2025 »).
  - Durée : unités entières écoulées jusqu'à 48 h, puis jours. 1 h 35 donne « il y a 1 h ».
  - L'heure vient en premier : si la place manque, c'est la durée qui est coupée.
  - *Pourquoi pas « aujourd'hui à 13:40 » :* la demande ne veut le jour que si ce n'est pas aujourd'hui,
    et la puce est étroite.
  - `formatInstantAge` et `formatReading` gardent leur comportement (Réglages, bandeau, Tendances).
- **A2 — Heure locale de la station.** `stationTimeZone(country, lat, lng)` : FR `Europe/Paris` ; ES
  `Europe/Madrid`, Canaries `Atlantic/Canary` ; PT `Europe/Lisbon`, Madère `Atlantic/Madeira`, Açores
  `Atlantic/Azores` (par coordonnées, mêmes zones que `COUNTRY_BOUNDS`). « Aujourd'hui » et « hier »
  sont aussi jugés dans ce fuseau.
  - S'applique aux libellés, infobulles, `StaleReading` et en-tête de fiche. Bandeau et lignes par
    pays des Réglages : fuseau principal du pays, pour que le même relevé ait la même heure partout.
  - Si l'horloge de l'appareil diffère de celle de la station à cet instant, l'heure est suivie de
    « (heure locale) » : `à 12:40 (heure locale) · il y a 25 min`. Cas réel : un téléphone portugais
    qui regarde une station de Galice.
  - *Trade-off :* cette mention peut faire couper la durée dans la liste ; l'heure reste entière.
- **A3 — Bornes : les deux branches.**
  - relevé récent : « Relevé à 13:40 · il y a 25 min » ;
  - relevé de plus de 4 h : « Disponibilité relevée à 08:10 (il y a 5 h), peut avoir changé ».
  - `av.t` reste le relevé le plus ancien des points (C5) : la fiche n'annonce jamais plus frais que le
    réel.
- **A4 — En-tête de fiche : le tarif d'abord.** Fonction pure `detailHeaderView(...)` dans
  `source.ts` :
  - **ligne principale, FR et PT** : « Tarif Gazole mis à jour par la station le 14 déc. · il y a 9 j » ;
  - **ligne principale, ES** : « Prix relevés à 13:00 · il y a 1 h », puis en petit « Relevé national :
    la date de chaque tarif n'est pas publiée. » (C2) ;
  - **ligne secondaire** (plus petite, plus pâle) : « Source : DGEG · hôte — fichier national récupéré le
    23/12/2026 12:40 (il y a 1 h) ». « Récupéré » en FR et PT, « fichier national du » en ES (C3) ;
  - en ES, la date du fichier national est la même que celle de la ligne principale : la ligne
    secondaire ne la répète pas, **sauf** si le pays n'est pas rafraîchi, où elle porte l'alerte.
  - **Carburant nommé (C4)** : le carburant sélectionné ; s'il n'est pas vendu, le premier affiché dans
    la liste des prix. Aucun carburant : pas de ligne principale.
  - Alerte de plus de 72 h : la ligne principale suit `priceAgeView` (icône, couleur, raison, réglage
    `showStaleWarning`). L'alerte « pays non rafraîchi » reste sur la ligne secondaire (C7).
- **A5 — « €/L ».** `formatPricePerLitre(p)` → « 1,789 €/L » : bulle (prix principal et autres
  carburants), lignes de la liste, carte des favoris, fiche.
  - Les épingles, les groupes et leurs infobulles ne changent pas (demande : ne pas les surcharger).
  - Les écarts restent en « € » (économie, variation, graphique) : Hors périmètre.
- **A6 — La source dans la bulle.** Une ligne en bas : « Source : Direção-Geral de Energia e Geologia
  (DGEG) », sans l'hôte, avec « (source non officielle) » s'il y a lieu. Le texte peut passer sur deux
  lignes, jamais coupé.
  - La bulle n'affiche **pas** la date du fichier national : ce serait recréer D2.
- **A7 — Tests existants qui changent.** L'affichage change, donc ces attentes changent ; chacune
  devient **exacte**, aucune n'est assouplie, aucun test n'est retiré :

  | Fichier | Avant | Après |
  |---|---|---|
  | `price-age.test.mjs` (D1, D2 ×4, `countryShownElsewhere`, `formatPriceAge`) | `il y a 32 h` | `hier à 13:00 · il y a 32 h` |
  | `render-age.test.mjs`, StationListItem Burgos | `doesNotMatch(/hier/)` | contient `hier à 13:00 · il y a 32 h` |
  | `source.test.mjs`, ES | `relevé du 21/12/2026 13:00 (il y a 32 h)` | `fichier national du 21/12/2026 13:00 (il y a 32 h)` |
  | `source.test.mjs`, PT | `relevé du 22/12/2026 20:00 (il y a 1 h)` | `fichier national récupéré le 22/12/2026 20:00 (il y a 1 h)` |

  L'interdiction de « hier » (lot #55) visait un « hier » sans heure à la place de « 32 h » : le nouveau
  libellé porte les deux.

## Exigences

- **R1 (`readingTime.ts`, pur)** : fuseaux, jour dans un fuseau, libellés d'A1 et A2. Le fuseau de
  l'appareil est un paramètre facultatif ; sans lui, pas de mention « heure locale ». Date illisible :
  « — » ou la chaîne brute, jamais une heure.
- **R2 (bornes)** : `EvStationCard` applique A3 avec le fuseau de la borne. `agoLabel` disparaît.
- **R3 (prix)** : `priceAge` et `priceAgeView` utilisent R1 ; le hook `usePriceAgeView` reçoit la
  station (coordonnées) et passe son fuseau et celui de l'appareil. Seuils de 72 h, 48 h et 6 h
  inchangés.
- **R4 (en-tête)** : A4. `PriceSourceLine` garde l'alerte pays et sa raison lue par les lecteurs d'écran.
- **R5 (fuseau ailleurs)** : `StaleReading`, `StaleDataBanner`, lignes par pays des Réglages (A2).
- **R6 (unité et source)** : A5 et A6.
- **R7 (i18n)** : clés `time.atToday`, `time.atYesterday`, `time.atDate`, `time.onDate`,
  `time.withAge`, `time.localTime`, `ev.readingAt`, `ev.availabilityOld`, `source.tariffLead`,
  `source.snapshotLead`, `source.snapshotNote`, `source.reading`, `source.fetched` en fr, es, pt et en,
  avec le même ensemble de `{placeholders}` (sans compter les doublons d'une forme « singulier|pluriel »).
  En espagnol et en portugais, « a la / a las » et « à / às » suivent l'heure : singulier à 1 h
  seulement. `format()` ne choisit le pluriel que si `n > 1` : passer `n = 1` à 1 h et `n = 2` sinon, y
  compris à 0 h (« a las 00:30 », « a la 01:05 »).
- **R8 (inchangé)** : robots et format des données (`apps/web/scripts/lib`, `apps/web/scripts/*.mjs`,
  `apps/web/public/data`), workflows, `apps/android`, HTML des épingles.

## Commandes

```
Tests unitaires (suite)   npm --prefix apps/web test
Un fichier de test        node --test apps/web/scripts/test/<nom>.test.mjs
Navigateur (une fois)     npm --prefix apps/web run test:e2e:install
Bout en bout              npm --prefix apps/web run test:e2e
Lint                      npm --prefix apps/web run lint
Types                     cd apps/web && npx tsc -b
Build                     npm --prefix apps/web run build
Tests du push (existants) node --test .github/checks/
```

## Structure touchée

```
apps/web/src/lib/readingTime.ts              nouveau, pur (A1, A2)
apps/web/src/lib/priceAge.ts                 libellés via readingTime (R3)
apps/web/src/lib/source.ts                   detailHeaderView, source de la bulle (A4, A6)
apps/web/src/lib/format.ts                   formatPricePerLitre (A5)
apps/web/src/hooks/usePriceAgeView.ts        reçoit la station (R3)
apps/web/src/components/ev/EvStationCard.tsx A3
apps/web/src/components/PriceSourceLine.tsx  ligne principale + secondaire (A4)
apps/web/src/components/StationPopover.tsx   €/L, source (A5, A6)
apps/web/src/components/StationCard.tsx, StationListItem.tsx     €/L, âge
apps/web/src/components/StaleReading.tsx, StaleDataBanner.tsx    fuseau (R5)
apps/web/src/screens/StationDetailScreen.tsx, MapScreen.tsx, SettingsScreen.tsx
apps/web/src/i18n/messages.ts                R7
apps/web/scripts/test/reading-time.test.mjs  nouveau
apps/web/scripts/test/render-reading.test.mjs nouveau (SSR : borne, en-tête, bulle)
apps/web/scripts/test/price-age.test.mjs, render-age.test.mjs, source.test.mjs   A7
apps/web/e2e/reading-time.spec.ts            nouveau (Playwright)
```

## Style de code

Le style du dépôt s'applique : modules purs sans import de valeur React, imports `.ts` explicites,
commentaires qui donnent le **pourquoi**, tests `node:test` + `assert/strict` avec des titres en
français.

```ts
/** A2 : l'heure affichée est celle de la station, pas celle du téléphone. */
export function stationTimeZone(country: CountryCode, lat: number, lng: number): string {
  if (country === 'PT') return lng < -24 ? 'Atlantic/Azores' : lng < -15 ? 'Atlantic/Madeira' : 'Europe/Lisbon';
  if (country === 'ES') return lat < 30 && lng < -13 ? 'Atlantic/Canary' : 'Europe/Madrid';
  return 'Europe/Paris';
}
```

## Stratégie de test

- **Format, logique pure** (`reading-time.test.mjs`) :
  - aujourd'hui, hier, plus ancien, autre année, jour seul (les trois cas), date illisible, instant
    légèrement futur ;
  - **un jour seul ne produit jamais d'heure** : aucun `\d{2}:\d{2}`, dans les 4 langues ;
  - **Portugal, avec un instant d'été** : `2026-07-14T12:40:00Z` donne 13:40 à Lisbonne et 14:40 à Paris.
    En hiver, Lisbonne = UTC : un fuseau oublié passerait inaperçu sur un runner en UTC ;
  - passage de minuit : à 00 h 30 à Paris, un relevé portugais de 23:10 est « aujourd'hui » au Portugal ;
  - Canaries, Madère, Açores ; « (heure locale) » présent seulement si les horloges diffèrent ;
  - toute la suite passe sous `TZ=America/New_York`, `TZ=Europe/Paris` et `TZ=UTC`.
- **En-tête, logique pure** (`source.test.mjs`) : **rejeu de D2** (PT, tarif du 14/12, fichier d'il y a
  1 h, le 23/12) ; carburants de dates différentes ; carburant sélectionné absent ; Espagne sans
  répétition, puis non rafraîchie avec alerte ; `meta` nul.
- **Rendu SSR** (`render-reading.test.mjs`, harnais de `render-age.test.mjs`) : fiche borne récente et
  ancienne ; en-tête (la date du tarif précède celle du fichier national) ; bulle avec « €/L » et
  l'organisme source.
- **Bout en bout** (`e2e/reading-time.spec.ts`, 1280×800 et 390×844, `page.route` pour `meta.json`, un
  fichier de stations et une tuile de bornes, horloge fixée par `page.clock.install`) :
  1. bulle ouverte depuis une épingle : « €/L », organisme source ; puce du prix principal, puce de date et
     ligne de source entières (le nom, l'adresse et la rangée défilante gardent leur comportement) ;
  2. fiche portugaise au tarif de 9 jours : la date du tarif est au-dessus de celle du fichier national ;
  3. fiche d'une borne : l'heure exacte est visible.
- **Non-régression** : suite complète ; seules les attentes d'A7 changent.

## Critères de réussite (chacun avec sa commande)

| # | Critère | Vérification |
|---|---|---|
| S1 | **Format** : aujourd'hui, hier, plus ancien, autre année, jour seul (jamais d'heure), date illisible, 4 langues | `node --test apps/web/scripts/test/reading-time.test.mjs` |
| S2 | **Fuseau** : Portugal (été), Canaries, Madère, Açores, minuit, « heure locale » ; résultat indépendant du fuseau de la machine | `set -e; for z in UTC Europe/Paris America/New_York; do TZ=$z node --test apps/web/scripts/test/reading-time.test.mjs apps/web/scripts/test/price-age.test.mjs apps/web/scripts/test/source.test.mjs; done` |
| S3 | **Bornes** : « Relevé à HH:MM · il y a … » et « Disponibilité relevée à HH:MM (il y a N h), peut avoir changé » ; plus de durée seule | `node --test apps/web/scripts/test/render-reading.test.mjs && ! grep -q agoLabel apps/web/src/components/ev/EvStationCard.tsx` |
| S4 | **D2 rejoué** : « Tarif Gazole mis à jour par la station le 14 déc. · il y a 9 j » en ligne principale ; « fichier national récupéré le … » en secondaire | `node --test apps/web/scripts/test/source.test.mjs apps/web/scripts/test/render-reading.test.mjs` |
| S5 | **Espagne** : jamais « mis à jour par la station » ; date nationale non répétée ; alerte gardée si le pays n'est pas rafraîchi | `node --test apps/web/scripts/test/source.test.mjs` |
| S6 | **Prix ES** : « hier à 13:00 · il y a 32 h » en liste, bulle et fiche ; attentes d'A7 exactes | `node --test apps/web/scripts/test/price-age.test.mjs apps/web/scripts/test/render-age.test.mjs` |
| S7 | **Bulle** : « €/L » sur chaque montant, organisme source, mention non officielle, pas de date de fichier national | `node --test apps/web/scripts/test/render-reading.test.mjs` |
| S8 | **i18n** : chaque clé de R7 dans les 4 langues, mêmes placeholders | `node --test apps/web/scripts/test/reading-time.test.mjs apps/web/scripts/test/source.test.mjs` |
| S9 | **Bout en bout** : les 3 scénarios et ceux de la carte, dans les 2 tailles | `npm --prefix apps/web run test:e2e` |
| S10 | **Périmètre** (R8) intact | `git diff --quiet $(git merge-base main HEAD) -- apps/web/scripts/lib ':(glob)apps/web/scripts/*.mjs' apps/web/public/data .github/workflows apps/android apps/web/src/lib/evPin.ts` |
| S11 | Types, lint et build propres | `cd apps/web && npx tsc -b && npm run lint && npm run build` |
| S12 | Suite complète verte ; tests du push verts | `npm --prefix apps/web test && node --test .github/checks/` |

À contrôler en revue, sur le rendu réel (390 px et 1280 px) : la bulle avec le nom long du ministère
espagnol, une ligne de liste espagnole, l'en-tête d'une fiche portugaise ancienne.

## Limites (Toujours / Demander / Jamais)

- **Toujours :**
  - test rouge avant le code ; tests avant chaque commit ; les 4 langues ;
  - une heure affichée vient d'un instant publié ; un jour reste un jour ;
  - nommer ce que la date désigne (tarif de la station, ou fichier national).
- **Demander d'abord :** (en headless : trancher, noter dans la spec)
  - toucher aux robots ou au format des données ;
  - ajouter une dépendance ; changer les seuils d'alerte.
- **Jamais :**
  - retirer ou assouplir un test ; rendre un job CI non bloquant ;
  - écrire « mis à jour par la station » pour l'Espagne ;
  - modifier les épingles ; pousser sur `main`, `--force`.

## Hors périmètre (différé)

- **L'heure du tarif en France et au Portugal** (C1). Les flux la contiennent ; il faut que le robot la
  garde. Lot « données » à décider par Angelo : `d` avec heure et décalage UTC, compatibilité avec les
  fichiers en cache et avec l'app Android. `priceAge` lit déjà un `d` ISO complet (testé) : l'écran
  suivrait sans autre changement.
- **Rapprochement des stations espagnoles** : lot séparé (demande).
- **App Android** : mêmes libellés à reprendre dans un lot Android.
- **« €/L » sur les écarts, le graphique et l'écran Tendances** : montants relatifs ou moyennes, hors des
  écrans cités par la demande.
- **Heure exacte de « Dernière mise à jour » (Réglages) et de l'écran Tendances** : ce ne sont pas des
  relevés de station ; les lignes par pays des Réglages donnent déjà l'heure.
- **Heure de chaque point de charge** : la donnée publiée n'a qu'un instant par station (C5).

## Choix faits pendant le build

- **B1 — Durée d'un relevé de borne ancien** : la règle d'A1 s'applique (heures jusqu'à 48 h, puis jours),
  donc « relevée le 14 déc. à 08:05 (il y a 9 j) » et non « il y a 222 h ». Conséquence, contre le plan :
  `evAvailabilityAgeHours` n'a plus d'appelant dans l'app. Elle reste en place avec ses tests, la tâche 2
  gelant `evFreeNow.ts` : dette à retirer dans un autre lot.
- **B2 — « (heure locale) » partout où une heure absolue est écrite**, pas seulement dans les libellés :
  infobulle, bandeau, Réglages, ligne du fichier national. Sinon un téléphone français lirait « 13:05
  (il y a 1 h) » à 15:05. Une seule parenthèse : « (heure locale, il y a 1 h) », clé `time.localTimeAgo`.
- **B3 — Panne de plus d'une semaine** : le bandeau et la fiche écrivent « il y a 9 j » au lieu de répéter
  la date entre parenthèses.
- **B4 — En-tête espagnol** : la date nationale n'est masquée que si la ligne principale donne déjà cet
  instant. Quand le jour de la station et celui du fichier diffèrent, les deux dates sont écrites.
- **B5 — Largeur à 390 px** : dans la liste, la ligne de prix est resserrée et passe à la ligne au lieu de
  couper « 24h/24 » ; dans les favoris, la date du relevé passe à la ligne et « /L » est en petit.
- **B6 — Favoris espagnols : « Prix relevés à 13:00 » et non « Mis à jour à 13:00 »**. L'heure est celle du
  relevé national (C2) : la carte des favoris ne doit pas dire le contraire de la fiche (A4). La France et le
  Portugal, qui publient une date par tarif, gardent « Mis à jour ».

## Questions ouvertes

Aucune qui bloque. À confirmer en revue :

- faut-il un lot « données » pour l'heure des tarifs FR et PT (premier point du Hors périmètre) ;
- la mention « (heure locale) » quand le téléphone est sur un autre fuseau (A2) ;
- le carburant nommé dans l'en-tête (A4).
