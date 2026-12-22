---
risk: routine
status: approved
date: 2026-12-23
---

# Spec : les prix espagnols ne restent plus figés en silence — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 23/12/2026). Les choix
> ci-dessous ont été tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée :
> [`docs/specs/2026-12-22-robot-cle-data-push-spec.md`](docs/specs/2026-12-22-robot-cle-data-push-spec.md).

## Objectif

Le 22/12/2026, les deux hôtes de l'API officielle espagnole étaient en panne
(`energia.serviciosmin.gob.es` : délai dépassé ; `sedeaplicaciones.minetur.gob.es` : HTTP 503).
Le run `update-data.yml` a fini en rouge, et le site a continué d'afficher les prix espagnols
du 21/12 comme s'ils étaient à jour. Ce lot traite trois points :

1. **Le site dit quand un pays est en retard.** Si le dernier relevé d'un pays date de plus de
   48 h, le site affiche son horodatage et un indicateur visuel, là où l'utilisateur lit les prix.
2. **Le workflow avertit au lieu d'échouer.** Une panne de source produit un avertissement et une
   ligne dans le résumé du job. Les autres pays sont déployés. Le run ne passe au rouge que si les
   données publiées d'un pays dépassent 48 h.
3. **Un point d'accès officiel de secours en plus.** L'API du ministère par province
   (`FiltroProvincia`) devient la 4ᵉ source espagnole, en tout ou rien. Les données publiées ne sont
   jamais remplacées par un jeu vide ou partiel.

Pour qui : Angelo, et tout conducteur qui fait la route France → Espagne → Portugal (Antony →
Melgaço).

## Constats (lus dans le code le 23/12/2026, `main` = `7c3312d`)

Une bonne partie de la demande **existe déjà**. Ce lot la verrouille par des tests au lieu de la
réécrire.

- **Indépendance des pays : en place.** `runCountry` (`apps/web/scripts/lib/publish.mjs`) ne lève
  jamais d'exception pour une panne de source. Il valide le jeu, remplace les fichiers du pays de
  façon atomique, ou bien remet les fichiers du site en ligne (tout ou rien) et écrit
  `status: stale`. `process-data-iberia.mjs` sort en 0. Le déploiement a lieu, puis l'étape
  « Report failed sources » (`finalize-meta.mjs --check-sources`) **rend le run rouge, après
  le déploiement**. C'est le « workflow en erreur » du 22/12.
- **Reprises bornées : en place.** Chaque source a ses tentatives (`http.attempts`, backoff,
  `Retry-After`), son délai par requête et son budget. L'échéance ES est de 14 min (budgets
  5 + 3 + 3 + 2 = 13 min). **Reprise entre runs :** la porte `freshness` lit `meta.lastUpdate`,
  qui vaut le pays le plus ancien. Tant que l'Espagne est `stale`, chaque cron (minutes 17 et 47)
  relance donc l'Espagne toutes les 30 min environ. Effet de bord : **un run rouge toutes les
  30 min** pendant la panne.
- **Chaîne ES actuelle** (`lib/spain-sources.mjs`) :
  1. `energia.serviciosmin.gob.es`, API officielle ;
  2. `sedeaplicaciones.minetur.gob.es`, même API, hôte historique ;
  3. `geoportalgasolineras.es`, XLS officiel horaire ;
  4. `preciosgasolina.es`, CSV tiers, désactivé sans `FUEL_ES_THIRD_PARTY=1`.

  **Non vérifié :** pourquoi le XLS n'a pas pris le relais le 22/12. Les journaux du run n'ont pas
  pu être lus d'ici (`gh` refusé dans cette session).
- **Garde-fous de publication : en place, avec un trou.** `validateCountry` impose un plancher
  (ES 5 000, PT 1 500, FR 5 000 stations), un ratio 0,8–1,2 par rapport à la publication
  précédente, des prix et une médiane plausibles. **Trou :** un flux qui perd des provinces entières
  mais garde plus de 80 % des stations passe. `swapCountryFiles` **supprime** alors les fichiers des
  provinces absentes. C'est un jeu partiel publié. Taille des clés dans les fichiers du checkout :
  FR a 96 clés, la plus petite étant `90` avec 18 stations ; ES a 52 clés, les plus petites étant
  `ES-51` avec 10 stations et `ES-52` avec 11 ; PT a 18 clés, la plus petite étant `PT-portalegre`
  avec 53 stations. Aucune clé n'a moins de 10 stations. Une clé absente du flux national est donc
  un trou de la source, pas une clé qui se vide normalement.
- **Historique :** `generate-history-countries.mjs` saute les pays non `ok`. Aucun point figé n'est
  ajouté au graphique de tendance (rien à faire).
- **Site, ce qui existe :**
  - `isStale(main.d, 72)` met une icône rouge sur le prix d'une station si **sa** date dépasse
    72 h (réglage `showStaleWarning`).
  - Réglages › Données affiche les pays un par un, **seulement** si un pays n'est pas `ok`.
  - Rien n'est affiché sur la carte ni sur la liste. Personne ne voit donc qu'un pays est figé.
- **`d` d'une station n'est pas le relevé du pays.**
  - En France, `d` est la date de saisie par la station. Mesure sur les fichiers du checkout (relevé
    du 01/05/2026 19:48 UTC) : 16 263 prix FR sur 32 641 (49,8 %) dépassent 48 h, contre 12 241
    (37,5 %) au-delà de 72 h.
  - En Espagne, `d` est la date seule du relevé (`YYYY-MM-DD`), que `new Date` lit comme minuit
    UTC.
  - Le relevé exact par pays est `meta.countries[c].lastUpdate`. Pour l'Espagne, c'est l'instant
    `Fecha` converti depuis l'heure de Madrid.
- **Pays d'une station côté client :** son `id` suffit. FR < 100 000 000 ≤ ES
  (`ES_ID_OFFSET`) < 200 000 000 ≤ PT (`PT_ID_OFFSET`), d'après `lib/iberia.mjs`.
- **Sources de secours officielles (recherche du 23/12/2026)** :
  - La page d'aide officielle `energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes/help`
    (HTTP 200) liste, sans authentification mentionnée :
    - `EstacionesTerrestres/FiltroProvincia/{IDProvincia}` et les filtres CCAA, Municipio et
      Producto ;
    - `EstacionesTerrestresHist/{FECHA}` ;
    - `Listados/Provincias/`.
  - **Même hôte** que la source 1.
  - Les pages MITECO « consultas de carburantes » et la FAQ RISP ne citent comme accès public aux
    prix par station que `geoportalgasolineras.es` (déjà en 3ᵉ position) et
    `sedeaplicaciones.minetur.gob.es`.
  - La fiche datos.gob.es `e05068001-precio-de-carburantes-en-las-gasolineras-espanolas` a répondu
    **404** au fetch. D'après les résultats de recherche et les commentaires de la fiche, ses
    distributions sont l'API REST elle-même (**non vérifié** sur la fiche).
  - **Conclusion :** aucune source officielle sur un hôte indépendant n'a été trouvée au-delà du XLS
    déjà intégré.
- **App Android** (`apps/android`, Kotlin natif) : elle lit les mêmes fichiers de données mais a sa
  propre interface. Elle n'est pas modifiée (Hors périmètre).

## Décisions (tranchées en headless, avec leur trade-off)

- **D1 — « Relevé » = relevé du pays, seuil 48 h exact.** Un pays est « ancien » quand
  `now − meta.countries[c].lastUpdate > 48 h`.
  - Le seuil par station à 72 h (`isStale`, réglage `showStaleWarning`) **ne change pas** : à 48 h,
    il marquerait environ 50 % des prix français (mesure ci-dessus), qui reflètent la saisie de la
    station et non une panne.
  - *Trade-off :* deux notions coexistent, « station non mise à jour depuis 72 h » et « relevé du
    pays de plus de 48 h ». Les libellés les distinguent.
- **D2 — Où l'indicateur pays s'affiche :**
  - (a) Bandeau sur la carte et la liste, qui nomme chaque pays ancien avec sa date et son heure.
    Il peut être masqué pour la session et réapparaît si la liste des pays anciens change.
  - (b) Carte de station, popover et fiche station d'un pays ancien : icône d'alerte et « Relevé
    {pays} du {date heure} ».
  - (c) Réglages › Données : les trois pays sont **toujours** listés, avec date et heure du relevé,
    et une icône s'il est ancien.
  - L'indicateur pays **ne dépend pas** de `showStaleWarning` : c'est une information sur la source,
    pas une préférence. *Trade-off :* on ne peut pas le désactiver ; le bandeau, lui, se masque.
- **D3 — Cas limites de l'indicateur pays :**
  - `lastUpdate` absent, illisible ou dans le futur → pas d'indicateur. Un pays absent de `meta` →
    pas d'indicateur. On ne crie pas sans preuve.
  - `meta.json` injoignable → dernière copie gardée en mémoire (comportement actuel de
    `fetchMeta`) ; sans copie, pas d'indicateur.
  - Le seuil est strict : exactement 48 h n'est pas ancien.
- **D4 — Rapport du workflow : avertissement, puis rouge après 48 h.** `--check-sources` :
  - pays non mis à jour mais publié depuis 48 h au plus → `::warning::` et une ligne dans le résumé
    (pays, raison par source, date des données gardées), sortie 0 ;
  - données publiées de plus de 48 h, pays sans statut, ou statut sans date → `::error::`, sortie 1.

  Ce n'est pas « rendre la CI non bloquante » : il s'agit d'une étape de **rapport**, placée après
  le déploiement, dans le workflow de données, pas dans `ci.yml`. Elle ne garde aucune fusion, et
  les garde-fous qui bloquent le déploiement (`finalize-meta.mjs` sans option, `runBlockers`) ne
  changent pas. *Trade-off :* une panne de moins de 48 h ne produit plus de courriel « run failed » ;
  le signal fort revient au même seuil que le site.
- **D5 — 4ᵉ source officielle : l'API par province**, sur `energia.serviciosmin.gob.es`, insérée
  après le XLS et avant le CSV tiers.
  - Les 52 `IDProvincia` (01–52, liste déjà présente dans `geoportal-xls.mjs`) doivent **toutes**
    répondre avec une liste non vide. Sinon la source est refusée en entier.
  - Les lignes sont fusionnées et doublonnées par `IDEESS`. La `Fecha` retenue est **la plus
    ancienne** des réponses : on n'annonce jamais plus frais que la pire province.
  - 6 requêtes en parallèle, 30 s par requête, 2 tentatives, budget de 3 min.
  - *Trade-off :* même hôte que la source 1. Elle n'aide que si la panne vient de la taille de la
    réponse complète (délai de transfert), pas si l'hôte est injoignable. Elle coûte peu et elle est
    officielle, sans jeton.
  - L'URL `FiltroProvincia/28` est ajoutée au diagnostic manuel (`diagnose_es`) pour le mesurer.
- **D6 — Budget ES re-calé.**
  - Échéance ES de 14 à 17 min ; budgets 5 + 3 + 3 + 3 + 2 = 16 min.
  - Pire cas du job ≈ 81 min, sous `timeout-minutes: 90` ; commentaire du workflow mis à jour.
  - Aucun autre délai ni aucune autre reprise ne change. La reprise entre runs (toutes les 30 min
    tant que l'Espagne est en retard) est gardée telle quelle et documentée.
- **D7 — Plus de provinces ou départements perdus.**
  - `validateCountry` refuse un jeu où manque une clé de département ou de province présente dans la
    publication précédente. Ces clés viennent de `dept-bbox.json` sur le site en ligne, déjà lu par
    `fetchLiveCountry`.
  - Clés précédentes inconnues (site injoignable) → garde-fou sauté avec un avertissement ; plancher
    et ratio s'appliquent toujours.
  - `FUEL_ACCEPT_COUNT_CHANGE` (échappatoire existante, manuelle, par pays) lève aussi ce
    garde-fou.
  - Le garde-fou vaut pour toutes les clés, sans seuil minimal : la plus petite clé compte
    10 stations (mesure ci-dessus).
  - *Trade-off :* une province réellement supprimée par la source demande un run manuel. Un trou
    de la source sur une seule clé met tout le pays en `stale`, ce qui garde les données d'hier
    complètes. Au-delà de 48 h, le rapport passe au rouge (D4).
- **D8 — Plantage ES isolé.** Dans `process-data-iberia.mjs`, une exception inattendue côté Espagne
  n'empêche plus le Portugal de tourner. Le script sort quand même en 1 (bug à voir), comme
  aujourd'hui. *Trade-off accepté :* un **bug** (pas une panne de source) bloque encore le
  déploiement. C'est voulu : `runBlockers` refuse de publier des fichiers que rien ne garantit.

## Exigences

- **R1 (site, pur) :** `apps/web/src/lib/freshness.ts`, sans import de valeur React, testable par
  `node --test` :
  - `stationCountry(id)` → `'FR' | 'ES' | 'PT'` ;
  - `staleCountries(meta, now)` → liste ordonnée FR, ES, PT de `{ country, lastUpdate }` dont le
    relevé dépasse `COUNTRY_STALE_MS = 48 h`, selon D3 ;
  - `isCountryStale(meta, country, now)` ;
  - `stationReading(meta, id, now)` → `null` ou `{ country, lastUpdate }` (R3) ;
  - `countryRows(meta, now)` → trois lignes FR, ES et PT, de la forme
    `{ country, lastUpdate | null, stale }` (R4) ;
  - `bannerDismissKey(staleList)` → clé stable de la liste des pays anciens (R2).

  Les composants ne font qu'afficher ce que ces fonctions décident. Toute la logique de R2 à R4
  est donc testée par `node --test`.
- **R2 (site, bandeau) :** sur la carte et la liste, `role="status"`, texte « Prix {pays} : relevé
  du {date heure} » par pays ancien, icône d'alerte, bouton « Masquer » (session ; réapparaît si la
  liste change). Il ne chevauche ni la feuille de stations ni les boutons existants, sur mobile
  comme sur bureau. Contraste AA.
- **R3 (site, station) :** carte de station, popover et fiche station d'un pays ancien affichent une
  icône d'alerte et « Relevé {pays} du {date heure} », en plus de l'horodatage existant.
- **R4 (site, réglages) :** Réglages › Données liste toujours FR, ES et PT, avec date et heure
  absolues du relevé, la durée relative (`timeAgo`) et une icône si le pays est ancien.
- **R5 (i18n) :** toutes les nouvelles chaînes existent en fr, es, pt et en. Les libellés à 72 h
  existants restent tels quels.
- **R6 (workflow, rapport) :** la logique de `--check-sources` passe dans une fonction pure
  (`sourceReport(statuses, { now })` → `{ warnings, errors, summary }` dans `lib/meta.mjs`),
  appliquée selon D4. Le résumé du job reçoit une section « Pays non mis à jour » : pays, raison
  (la liste par source de `status.error`), date des données gardées, âge en heures.
- **R7 (ES, source par province) :** D5. Elle est ajoutée à `ES_SOURCES`, avec le format
  `minetur-provinces`, `official: true` et `maxAgeMs` de 6 h. Son refus suit les mêmes règles que
  les autres sources, plus la règle des 52 provinces sur 52.
- **R8 (ES, budgets) :** D6. La somme des `budgetMs` reste inférieure à `ES_DEADLINE_MS`.
- **R9 (garde-fou partiel) :** D7.
- **R10 (isolation) :** D8.
- **R11 (inchangé) :** aucune autre modification du workflow. Les étapes, l'ordre, les
  déclencheurs, la clé `DATA_PUSH_KEY`, le step de commit et les permissions restent tels quels.
  Seuls changent : la liste d'URL du diagnostic, et le commentaire « Worst case » avec la ligne
  qu'il décrit. La valeur de `DATA_PUSH_KEY` n'est jamais lue ni affichée.

## Commandes

```
Tests (toute la suite)    npm --prefix apps/web test
Lint                      npm --prefix apps/web run lint
Types                     cd apps/web && npx tsc -b
Build                     npm --prefix apps/web run build
Tests du push (existants) node --test .github/checks/
Un fichier de test        node --test apps/web/scripts/test/<nom>.test.mjs
```

## Structure touchée

```
apps/web/scripts/lib/spain-sources.mjs     source « par province », budgets
apps/web/scripts/lib/validate.mjs          garde-fou des clés perdues
apps/web/scripts/lib/publish.mjs           clés précédentes passées à validateCountry
apps/web/scripts/lib/meta.mjs              sourceReport() (pur)
apps/web/scripts/finalize-meta.mjs         --check-sources → sourceReport
apps/web/scripts/process-data-iberia.mjs   échéance ES, isolation ES/PT
apps/web/src/lib/freshness.ts              nouveau, pur
apps/web/src/components/StaleDataBanner.tsx  nouveau
apps/web/src/components/StationCard.tsx, StationPopover.tsx, screens/StationDetailScreen.tsx,
  screens/MapScreen.tsx (et l'écran liste s'il est séparé), screens/SettingsScreen.tsx
apps/web/src/i18n/messages.ts
apps/web/scripts/test/*.test.mjs           tests (nouveaux et complétés)
.github/workflows/update-data.yml          URL de diagnostic + commentaire du pire cas
README.md                                  section « Quand une source est en panne »
```

## Style de code

Le style du dépôt : ESM, JSDoc sur les fonctions exportées, commentaires qui donnent le **pourquoi**,
tests `node:test` + `assert/strict` avec des titres en français, faux `fetch` injecté. Exemple de la
forme attendue :

```js
/** Pays dont le dernier relevé publié dépasse COUNTRY_STALE_MS (D1, D3). */
export function staleCountries(meta, now = new Date()) {
  return COUNTRIES.flatMap((c) => (isCountryStale(meta, c, now) ? [{ country: c, lastUpdate: meta.countries[c].lastUpdate }] : []));
}
```

## Stratégie de test

- Logique pure côté site (`freshness.ts`) : `node --test` par type stripping, comme
  `ev-free-now.test.mjs`. Cas : 47 h 59 / 48 h / 48 h 01, date absente, illisible ou future, pays
  absent, `countries` absent, bornes d'id des trois pays.
- Pipeline : faux `fetch`, aucun réseau. Chaîne ES complète en panne (délai, 503, XLS 503, provinces
  en échec) → `stale`, fichiers en ligne gardés, Portugal publié.
- Composants React : il n'y a pas d'outil de test de composant dans le dépôt, et ce lot n'en ajoute
  pas. Ils sont vérifiés par les types, le lint et le build. La revue regarde le rendu.

## Critères de réussite (chacun avec sa commande)

| # | Critère | Vérification |
|---|---|---|
| S1 | Toutes les sources ES en panne (énergie : délai, sedeaplicaciones : 503, XLS : 503, provinces : échec) → ES `stale`, fichiers du site en ligne gardés à l'identique, le Portugal publié dans le même run, script en sortie 0 | `node --test apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/iberia.test.mjs` |
| S2 | `sourceReport` : pays `stale` avec des données de 47 h → 1 warning, 0 error ; 49 h → 1 error ; pays sans statut → error ; tout `ok` → rien ; le résumé nomme le pays, chaque source et sa raison, et l'âge | `node --test apps/web/scripts/test/meta.test.mjs` |
| S3 | `finalize-meta.mjs --check-sources` sort en 0 dans le cas « warning » et en 1 dans le cas « error » (statuts écrits dans un dossier jetable) | `node --test apps/web/scripts/test/meta.test.mjs` |
| S4 | Source par province : 52/52 réponses → acceptée, `Fecha` = la plus ancienne, doublons `IDEESS` retirés ; 51/52, une liste vide ou une réponse illisible → refusée, avec une raison qui nomme la province ; budget dépassé → source suivante | `node --test apps/web/scripts/test/iberia.test.mjs` |
| S5 | Ordre de la chaîne : energia → sedeaplicaciones → XLS → provinces → tiers ; `sum(budgetMs) < ES_DEADLINE_MS` | `node --test apps/web/scripts/test/iberia.test.mjs` |
| S6 | Jamais vide ou partiel : un jeu vide, un jeu sous le plancher, ou un jeu sans une province publiée (même à plus de 80 % des stations) → refusé, fichiers précédents gardés ; clés précédentes inconnues → garde-fou sauté avec avertissement ; `FUEL_ACCEPT_COUNT_CHANGE=ES` le lève | `node --test apps/web/scripts/test/publish.test.mjs` |
| S7 | Une exception inattendue côté ES n'empêche pas le Portugal de tourner | `node --test apps/web/scripts/test/publish.test.mjs` |
| S8 | `freshness.ts` : seuil strict de 48 h, cas limites de D3, `stationCountry` aux bornes 99 999 999 / 100 000 000 / 199 999 999 / 200 000 000 ; `stationReading` (station ES avec ES ancien → relevé ; station FR avec FR à jour → `null`) ; `countryRows` (toujours 3 lignes, `lastUpdate` absent → `null`, pas ancien) ; `bannerDismissKey` (même liste → même clé, liste changée → autre clé) | `node --test apps/web/scripts/test/freshness.test.mjs` |
| S9 | Chaque nouvelle clé i18n existe dans les 4 langues | `node --test apps/web/scripts/test/freshness.test.mjs` |
| S10 | Le bandeau, la carte de station, le popover, la fiche et les réglages compilent et passent le lint | `cd apps/web && npx tsc -b && npm --prefix apps/web run lint && npm --prefix apps/web run build` |
| S11 | Le workflow ne change que là où R11 l'autorise ; les autres workflows ne changent pas ; les tests du push existants passent | `git diff --quiet main -- .github/workflows/ci.yml .github/workflows/deploy.yml .github/workflows/update-ev.yml .github/workflows/android.yml && node --test .github/checks/` ; diff de `update-data.yml` relu en revue |
| S12 | Suite complète verte | `npm --prefix apps/web test` |

Après la fusion, pas vérifiable ici :

- **P1** Prochain run avec l'Espagne en panne : run vert, `::warning::` ES et section « Pays non mis
  à jour » dans le résumé.
- **P2** Sur le site, quand ES dépasse 48 h : bandeau, et « Relevé Espagne du … » sur une station
  espagnole.
- **P3** Run manuel `diagnose_es` : statut de `FiltroProvincia/28`.

## Limites (Toujours / Demander / Jamais)

- **Toujours :**
  - tests avant chaque commit ;
  - un pays en échec garde ses fichiers en ligne ;
  - un message de rapport qui nomme le pays, la source et la raison ;
  - les 4 langues.
- **Demander d'abord :**
  - toute nouvelle source non officielle ou soumise à un jeton ou une inscription ;
  - tout changement de `ci.yml`, des déclencheurs ou de la porte `freshness` ;
  - toute nouvelle dépendance.
- **Jamais :**
  - lire ou afficher la valeur de `DATA_PUSH_KEY` ;
  - publier un pays depuis les fichiers du checkout alors que le site en ligne est configuré ;
  - affaiblir ou retirer un test existant ;
  - pousser sur `main`.

## Hors périmètre (différé)

- **App Android native (`apps/android`)** : indicateur « relevé ancien » à faire dans son propre
  lot. Elle a sa propre interface Kotlin.
- **Seuil par station à 48 h :** refusé (D1, mesure à environ 50 % des prix FR). À revoir seulement
  avec une autre définition.
- **`EstacionesTerrestresHist`** : même hôte, et il ne donne que les prix d'un jour déjà passé.
  Inutile en repli.
- **Hôte de secours non officiel ou à clé :** interdit par la demande. Le CSV tiers existant reste
  optionnel, sans changement.
- **Lire les journaux du run du 22/12** pour savoir pourquoi le XLS n'a pas pris le relais : à faire
  par Hermes avec `gh`, avant de conclure sur D5.
- **Refonte de la carte et des autres pays :** exclue par la demande.

## Questions ouvertes

Aucune qui bloque. À confirmer après la fusion : le format réel de `FiltroProvincia`. On suppose
qu'il a la même forme que la réponse complète (`ListaEESSPrecio`, `Fecha`). Si ce n'est pas le cas,
la source est refusée proprement et rien n'est publié à partir d'elle (P3).
