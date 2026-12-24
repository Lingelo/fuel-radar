# Plan : l'heure exacte partout, une fiche qui ne se contredit plus

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 23/12/2026).
Plan précédent archivé (lot #56, fusionné, toutes cases cochées) :
[`docs/plans/2026-12-23-012-historique-carte-rechargee-plan.md`](../docs/plans/2026-12-23-012-historique-carte-rechargee-plan.md).

## Vue d'ensemble

Un module pur, `readingTime.ts`, décide de tous les libellés d'heure et de jour, dans le fuseau de la
station. Trois surfaces le branchent : la fiche d'une borne, l'âge des prix, l'en-tête de la fiche
carburant. L'unité et la source de la bulle sont indépendantes de ce module.

Aucun robot, aucune donnée publiée, aucun workflow, rien d'Android (R8).

## Dépendances

```
              T1 readingTime.ts (fuseaux, libellés, i18n)
                 │
      ┌──────────┼─────────────────┐
      ▼          ▼                 ▼
 T2 fiche     T3 âge des prix   (fuseau)
    borne        (pur + tests)
      │          │
      │          ▼
      │       T4 hook + écrans, fuseau de la station,
      │          StaleReading
      │          │
      │          ├──────────────► T5 bandeau et Réglages (fuseau du pays)
      │          ▼
      │       T6 en-tête de la fiche (tarif d'abord)
      │          │
      │          ▼
      │       T7 €/L et source dans la bulle
      │          │
      └────┬─────┘
           ▼
        T8 bout en bout ──► T9 vérification finale S1-S12
```

T2 est parallélisable avec T3 à T7 (fichiers disjoints, sauf `messages.ts` et
`render-reading.test.mjs`). T4, T6 et T7 touchent `StationDetailScreen` ou `StationPopover` : dans l'ordre.

## Décisions d'implémentation (complètent la spec, sans la changer)

- **Signature du hook.** `ageOf(station.id, fp)` devient `ageOf(station, fp)` : les Canaries se
  reconnaissent aux coordonnées, pas à l'identifiant.
- **`sourceLineView` garde sa signature et sa forme** `{ source, reading, late, reason }` : un test existant
  la compare entière, et trois rendus de `PriceSourceLine` ne reçoivent que `view`. `detailHeaderView` la
  compose, et porte seule la règle « ne pas répéter la date en Espagne ». La ligne principale est une prop
  facultative de `PriceSourceLine`.
- **Fuseau par défaut dans `priceAge`.** Paramètre facultatif ; sans lui, le fuseau principal du pays de
  l'identifiant, jamais celui de la machine. Les tests existants gardent leurs appels.
- **Fuseau de l'appareil.** Lu une fois par le hook (`Intl.DateTimeFormat().resolvedOptions().timeZone`)
  et passé en paramètre. Une fonction pure qui le lirait elle-même rendrait les tests dépendants du
  runner.
- **« Hier » par le calendrier.** Comparer les jours `YYYY-MM-DD` dans le fuseau de la station, sans
  soustraire 24 h : un jour de changement d'heure dure 23 ou 25 h.
- **`formatInstantAge` reste tel quel** (au-delà d'une semaine il renvoie une date). `readingTime.ts` a sa
  propre fonction de durée, sinon on lirait « 14 déc. à 08:05 · 14/12/2026 ».
- **`evAvailabilityAgeHours` reste utilisé** par la branche « plus de 4 h » : pas de code mort, tests
  existants intacts.
- **Horloge en e2e.** `page.clock.install({ time })`, qui laisse le temps s'écouler. `setFixedTime` figerait
  `Date.now()`, dont les animations de Leaflet dépendent.
- **`useMeta` en SSR** rend `meta` nul : la source de la bulle est donc testée par sa fonction pure, et le
  rendu SSR vérifie l'organisme par défaut du pays.

## Risques

| Risque | Impact | Parade |
|---|---|---|
| FR et PT restent au jour : « l'heure exacte partout » n'est pas atteint pour ces tarifs (C1) | Fort (attente d'Angelo) | Dit en tête du compte rendu ; lot « données » proposé dans la spec |
| Un fuseau oublié passe sur un runner en UTC (Lisbonne = UTC en hiver) | Moyen | Instant d'été ; S2 rejoue les tests sous 3 fuseaux |
| Attentes de tests modifiées, prises pour un affaiblissement | Moyen | Liste fermée dans la spec (A7), valeurs exactes |
| Libellés plus longs coupés à 390 px | Moyen | Heure en premier ; contrôle de largeur dans l'e2e (T8) |
| L'alerte « pays non rafraîchi » se perd en réécrivant l'en-tête | Fort | Cas dédié dans S5 ; tests `PriceSourceLine` existants gardés |
| Navigateur Playwright non téléchargeable en session de build | Faible | La session le dit et ne coche pas ; le job CI `e2e`, bloquant, le prouve |

## Points de contrôle

- Après T2 : format et bornes complets, livrables seuls.
- Après T5 : toutes les dates de relevé sont à l'heure de la station.
- Après T7 : la demande est couverte ; restent les preuves de bout en bout.
