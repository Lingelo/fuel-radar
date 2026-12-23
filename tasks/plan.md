# Plan : un historique sans point inventé, une carte qui se recharge

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 23/12/2026).
Plan précédent archivé (lot #55, fusionné, toutes cases cochées) :
[`docs/plans/2026-12-23-011-age-reel-source-prix-plan.md`](../docs/plans/2026-12-23-011-age-reel-source-prix-plan.md).

## Vue d'ensemble

Deux tranches indépendantes, plus un socle de test :

- **Graphique (D1)** : un module pur `stationHistory.ts` décide de la série, de la fenêtre, de la
  variation et de la vue du graphique ; un composant mince `StationHistoryChart` l'affiche ; la fiche
  les branche et `PriceTrendBars` disparaît.
- **Carte (D2)** : un module pur `viewportStations.ts` décide des fichiers à charger, des échecs, des
  épingles hors rayon et de la puce d'état ; un hook `useViewportStations` orchestre (délai, séquence,
  garde des épingles) ; `MapScreen` le branche sans toucher à R1 (liste sur le rayon).
- **Socle e2e** : Playwright + job CI, posé en premier parce que c'est le risque principal
  (téléchargement du navigateur, stabilité du glisser sur Leaflet).

Aucun fichier du pipeline, aucun workflow de données, rien d'Android (R8).

## Dépendances

```
 T1 socle Playwright + CI  ◄── risque principal, en premier
        │
        │      T2 série + variation (pur)          T5 plan de vue, échecs,
        │             │                               épingles, puce (pur)
        │             ▼                                     │
        │      T3 vue du graphique + composant              ▼
        │         + rendu SSR + i18n               T6 fetch qui rend compte
        │             │                               + useViewportStations
        │             ▼                                     │
        │      T4 fiche branchée,                           ▼
        │         PriceTrendBars supprimé          T7 MapScreen branché
        │             │                               (watcher, épingles, puce)
        │             │                                     │
        └─────────────┴──────────────┬──────────────────────┘
                                     ▼
                       T8 scénarios e2e de la carte (S8)
                                     ▼
                       T9 vérification finale S1-S13
```

T2→T4 et T5→T7 sont parallélisables (fichiers disjoints, sauf `messages.ts` : T3 et T7 y ajoutent
des clés dans des blocs différents ; le second à passer rebase).

## Décisions d'implémentation (complètent la spec, sans la changer)

- **Glisser la carte en e2e.** `page.mouse` (down, move en plusieurs pas, up) sur le conteneur
  Leaflet, après attente de la fin du cadrage (`FitToNearest`/`flyTo`). Repli si le glisser est
  instable : déplacer par `map.panBy` via une poignée de test **n'est pas** retenu (ça ne prouverait
  pas le geste). On garde le geste souris, et on attend les requêtes par `page.waitForRequest`.
- **Identifier une station espagnole.** L'e2e lit `public/data/departments/ES-20.json` (Node) pour
  connaître les ids possibles, puis cherche un `[data-station-id]` de cette liste dans la vue.
- **Les tests e2e ne sont pas dans la porte Kaizen** (`npm test`) : navigateur et durée. Ils sont
  dans la CI (job `e2e` bloquant) et lancés à la main dans la session de build.
- **`StationPopover`/`StationCard`** acceptent `distanceKm: number | null` (épingle hors rayon sans
  position) ; `null` → pas de distance affichée.

## Risques et parades

| Risque | Impact | Parade |
|---|---|---|
| Chromium non téléchargeable dans la session de build (sandbox, pas de `sudo`) | Haut : S8 non prouvé localement | T1 le teste en premier ; si échec, la session le dit, n'affirme rien, et le job CI fait foi |
| Le jeton de push de l'usine n'a pas le droit de modifier `.github/workflows/` | Moyen : PR refusée | Le job CI est dans un commit séparé (T1b), retirable sans toucher au reste |
| Glisser Leaflet instable en headless | Moyen : e2e flaky | Attendre la fin des animations, plusieurs pas de souris, assertions par `waitForRequest` + `expect.poll`, pas de délais fixes |
| Reconstruction de toutes les épingles à chaque changement de fichiers (C11) | Moyen : saccade | Ensemble d'épingles mémoïsé sur la liste triée des fichiers + filtres ; mesure du nombre de reconstructions dans T7 (compteur en dev) |
| Deux échelles de couleur au bord du cercle (A6) | Bas | Écrit dans la spec ; à juger en revue visuelle |
| Après un glisser vers l'Espagne, la liste et « Moins cher » décrivent encore Bayonne (R1 gardée, A6) : un testeur peut y voir un travail à moitié fait | Moyen | Choix délibéré écrit dans la spec ; « Rechercher dans cette zone » différé (décision produit d'Angelo) |
| Clics perdus sur une épingle hors rayon (`selectedId` réinitialisé l. 598-602, `popupStation` limité à `priced` l. 740) | Moyen | Pièges nommés dans T7, prouvés par le scénario e2e 6 |
| Fiche d'une épingle hors rayon « introuvable » (`StationDetailScreen.tsx:89-102`) | Haut | A13 : recherche dans les fichiers en cache d'abord (T5, T7), scénario e2e 6 |
| Les données du dépôt changent (robot) | Bas : e2e cassé | Aucune assertion sur un nombre exact ; ids lus dans le fichier au moment du test |
| `messages.ts` modifié par deux tâches | Bas | Blocs de clés séparés (`station.*`, `map.*`) |

## Points de contrôle

- **Après T1** : `npm run test:e2e` lance un vrai navigateur sur l'app (ou l'impossibilité est
  documentée).
- **Après T4** : S1 à S5 et S10 verts ; fiche FR et ES vérifiées à l'œil.
- **Après T7** : S6, S7 verts ; déplacement Bayonne → Espagne vérifié à la main dans `vite`.
- **Après T9** : S1 à S13 ; prêt pour la revue (`/kaizen:review`, lancée par l'usine).

## Questions ouvertes

Aucune qui bloque (voir la spec, § Questions ouvertes).
