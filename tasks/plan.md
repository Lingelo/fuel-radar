# Plan : les prix espagnols ne restent plus figés en silence

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 23/12/2026).
Plan précédent archivé :
[`docs/plans/2026-12-22-009-robot-cle-data-push-plan.md`](../docs/plans/2026-12-22-009-robot-cle-data-push-plan.md).

## Vue d'ensemble

Deux chantiers indépendants, qui partagent un même seuil de 48 h :

- **Pipeline** (`apps/web/scripts/`). Le rapport de fin de run avertit au lieu d'échouer (rouge
  seulement au-delà de 48 h). Un garde-fou empêche de perdre des provinces ou des départements. Une
  4ᵉ source officielle ES est ajoutée (API par province, tout ou rien). L'Espagne et le Portugal
  sont isolés l'un de l'autre.
- **Site** (`apps/web/src/`). Un module pur `freshness.ts` décide quels pays ont un relevé de plus
  de 48 h. Un bandeau sur la carte et la liste, un indicateur sur les cartes et fiches de station,
  et les réglages consomment ce module.

Pas de nouvelle dépendance, pas de nouveau service. Le workflow ne change que sur deux points : la
liste d'URL du diagnostic et le commentaire du pire cas.

## Dépendances

```
 Pipeline                                         Site
 ────────                                         ────
 T1 sourceReport + --check-sources (D4)           T5 freshness.ts (pur) + tests
        │                                                │
 T2 garde-fou clés perdues (D7)                   ┌──────┴───────┐
        │                                         ▼              ▼
 T3 source par province + budgets (D5, D6)     T6 i18n +      T7 bandeau carte/liste
        │                                         réglages       │
 T4 isolation ES/PT + scénario 22/12 (D8, S1)     │              ▼
        │                                         └────────► T8 indicateur station
        ▼                                                        │
 Checkpoint A (pipeline)                          Checkpoint B (site)
        └───────────────────────┬────────────────────────────────┘
                                ▼
                 T9 README + checkpoint final (S1-S12)
```

T1 à T4 se font en séquence : T2 et T3 touchent tous deux à la chaîne ES et aux tests de
`publish`/`iberia`. T5 à T8 sont indépendants du pipeline et peuvent avancer en parallèle.

## Décisions d'architecture (rappel ; le détail est dans la spec, § Décisions)

- **Relevé du pays.** Le site s'appuie sur `meta.countries[c].lastUpdate`, jamais sur le `d` de la
  station. Seuil strict de 48 h (D1, D3). Le seuil de 72 h par station reste tel quel.
- **Indicateur toujours actif.** L'indicateur pays ne dépend pas de `showStaleWarning`. Le bandeau
  peut être masqué pour la session (D2).
- **Rapport en fonction pure.** `sourceReport` dans `lib/meta.mjs`. `finalize-meta.mjs
  --check-sources` ne fait plus qu'écrire les annotations, le résumé et le code de sortie (D4).
- **Clés publiées.** Les clés précédentes viennent de `dept-bbox.json` en ligne : un seul appel
  léger par pays. Si l'appel échoue, le garde-fou est sauté avec un avertissement (D7).
- **Format `minetur-provinces`.**
  - 52 requêtes, 6 en parallèle (`mapLimit`, déjà dans `publish.mjs`), avec tout ou rien.
  - La `Fecha` retenue est la plus ancienne des réponses.
  - Les lignes sont doublonnées par `IDEESS`.
  - Le reste passe par `buildSpainGroups` et `checkSpainResult`, comme les autres sources (D5).

## Approche par tâche

- **T1.** Écrire d'abord `scripts/test/meta.test.mjs` (S2, S3) : rouge sur le code actuel, qui
  sort en 1 dès qu'un pays est `stale`. Ensuite, extraire `sourceReport(statuses, { now })`.
  - Il rend `{ warnings, errors, summary }`. `summary` contient les lignes markdown de la section
    « Pays non mis à jour ».
  - Il reprend tels quels les avertissements « brands/history » et « source non officielle ».
  - S3 lance `node scripts/finalize-meta.mjs --check-sources` dans un sous-processus, avec un
    `FUEL_PIPELINE_DIR` et un `FUEL_DATA_DIR` jetables (`lib/config.mjs`), et
    `FUEL_LIVE_BASE_URL=''`.
- **T2.** `validateCountry(…, { previousKeys })` ajoute une raison
  `missing departments vs the last publication: ES-07, …` (5 clés au plus, puis « +N »).
  - `runCountry` récupère les clés avec `fetchLiveKeys(cfg, country)`, extrait de
    `fetchLiveCountry`.
  - `FUEL_ACCEPT_COUNT_CHANGE` lève ce garde-fou au même titre que le ratio.
  - Test d'abord, en rouge : un jeu qui garde 90 % des stations mais perd une province est publié
    aujourd'hui.
- **T3.** Source `energia.serviciosmin.gob.es (FiltroProvincia)`, placée après le XLS.
  - URL : `${ES_URL}FiltroProvincia/${id}`, à vérifier contre `ES_URL`, qui finit par
    `EstacionesTerrestres/`.
  - Liste des 52 codes : exporter `ES_PROVINCE_CODES` depuis `geoportal-xls.mjs`, sans la
    recopier.
  - `ES_DEADLINE_MS` passe à 17 min. Le commentaire des budgets dans `spain-sources.mjs` est mis à
    jour, ainsi que le commentaire « Worst case » de `update-data.yml` (≈ 81 min).
  - Ajout de `…/EstacionesTerrestres/FiltroProvincia/28` à la liste `diagnose_es`.
- **T4.** `main()` de `process-data-iberia.mjs` délègue à une fonction testable
  `runCountriesIsolated(jobs)`, dans `publish.mjs`.
  - Chaque pays tourne dans son `try`.
  - Elle rend la liste des plantages, et `main` sort en 1 s'il y en a.
  - Test S1 de bout en bout : vraie chaîne `spainSources()` et faux `fetch`, avec energia en délai,
    sedeaplicaciones en 503, XLS en 503 et provinces en 503. Attendu : ES `stale`, fichiers en
    ligne recopiés à l'octet près, PT `ok`.
- **T5.** `src/lib/freshness.ts`, avec uniquement des imports de type.
  - Il exporte `COUNTRY_STALE_MS`, `stationCountry`, `isCountryStale` et `staleCountries`.
  - Il exporte aussi `formatReading(iso, locale)`, qui donne la date et l'heure locales ; pas de
    texte traduit dans ce module.
  - Il exporte enfin `stationReading`, `countryRows` et `bannerDismissKey`. Toute la décision
    d'affichage de T6 à T8 est ainsi testée par `node --test` ; les composants ne font que rendre
    le résultat.
  - Les offsets d'id sont recopiés de `iberia.mjs`. Un test vérifie l'égalité avec les constantes
    du script, pour éviter la dérive.
- **T6.** Clés i18n, avec un test des 4 langues dans `freshness.test.mjs`, qui lit `messages.ts`
  par type stripping.
  - Clés : `stale.banner`, `stale.country`, `stale.reading`, `stale.dismiss`, `settings.reading`,
    plus les noms de pays s'ils manquent.
  - Réglages : les trois pays sont toujours listés, avec date, heure et `timeAgo`, et une icône si
    le pays est ancien. Le paragraphe `settings.countryLagging` n'apparaît que s'il y a un pays
    ancien ou non `ok`.
- **T7.** `StaleDataBanner.tsx`, monté dans `MapScreen`, qui contient aussi la liste.
  - Il lit `fetchMeta()` au montage et à chaque `foregroundVersion`, comme `SettingsScreen`.
  - Le masquage est gardé dans `sessionStorage`, sous la clé de la liste des pays anciens.
  - Position : haut de carte, sous la barre de recherche, `z` sous les toasts existants.
  - Contrôle visuel en revue sur mobile (390 px) et sur bureau.
- **T8.** `StationCard`, `StationPopover` et `StationDetailScreen` :
  - `isCountryStale(meta, stationCountry(station.id))` affiche une icône d'alerte et le texte
    `stale.reading` ;
  - `meta` passe par un petit hook `useMeta()`, en mémoire, partagé avec le bandeau et les
    réglages ;
  - Favoris : couvert par `StationCard`.

## Risques et parades

| Risque | Impact | Parade |
|---|---|---|
| Le format réel de `FiltroProvincia` diffère du flux complet (non vérifié) | Moyen : la 4ᵉ source ne sert à rien | La source est refusée proprement, sans publication. P3 la mesure avec `diagnose_es` |
| Même hôte que la source 1 : l'API par province ne survit pas à une coupure de l'hôte | Moyen | Documenté (D5). Le XLS, sur un autre hôte, reste en 3ᵉ position |
| Le garde-fou D7 bloque une province réellement supprimée par le ministère | Faible | Message explicite. Échappatoire manuelle `FUEL_ACCEPT_COUNT_CHANGE` |
| Run vert pendant une panne de moins de 48 h : plus de courriel d'échec | Faible | `::warning::` et section dans le résumé. Rouge au-delà de 48 h (D4) |
| Le bandeau masque des contrôles de la carte sur petit écran | Moyen | Position fixée en T7, contrôle à 390 px en revue, bandeau masquable |
| L'appel en plus à `dept-bbox.json` par pays rallonge le run | Faible | Une petite requête par pays, déjà faite en cas de repli |
| Dérive entre les offsets d'id du site et ceux du script | Faible | Test d'égalité (T5) |
| Pas de test de composant React dans le dépôt | Moyen | Logique dans `freshness.ts` (testée). Composants vérifiés par `tsc`, lint, build et revue visuelle |

## Questions ouvertes

Aucune qui bloque. Hors session : lire les journaux du run du 22/12 pour savoir pourquoi le XLS n'a
pas pris le relais (Hermes, avec `gh`).
