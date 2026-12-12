# Plan : corrections du rapport d'évaluation du 12/12/2026

> Portes SPEC et PLAN validées d'avance par Angelo. Spec : [`SPEC.md`](../SPEC.md).
> Plan précédent archivé : [`docs/plans/2026-12-09-007-bornes-recharge-plan.md`](../docs/plans/2026-12-09-007-bornes-recharge-plan.md).

## Ordre (une tranche verte et un commit par point)

1. **T1 Rayon (R1)** — `src/lib/stationList.ts` (prix, couleurs, tri, moins cher) ; `MapScreen`
   sans filtre de vue (liste carburants et bornes). Tests : `station-list.test.mjs`.
2. **T2 Cadrage (R2)** — `src/lib/mapFit.ts` (emprise position + 3 plus proches) ; composant
   `FitToNearest` déclenché une fois par position. Tests : `map-fit.test.mjs`.
3. **T3 Fraîcheur (R3)** — `evFreeNow.ts` : `EV_AVAILABILITY_FRESH_MS`, `evAvailabilityAge` ;
   `EvStationCard`, textes i18n paramétrés ; `update-ev.yml` (crons :07 :22 :37 :52 → voir coût,
   seuil 45 min) ; README. Tests : `ev-free-now.test.mjs` étendu (pas d'assertion retirée).
4. **T4 Réseaux (R4)** — `evNetworkOfStation` + appelants ; nouveaux réseaux (`evBrands.ts`,
   domaines vérifiés et datés) ; `src/lib/evDedupe.ts` appelé par `useNearbyEvStations`.
   Tests : `ev-networks`, `ev-brands`, `ev-dedupe.test.mjs` (paires réelles du 12/12).
5. **T5 Bonus (R5)** — couleurs par carburant (`priceColor.ts` : `fuelBoundsAround`), `dayLabel`
   pur pour les dates sans heure, `rankFrenchResults` (réponse BAN réelle « Antony » en fixture).
6. **T6 Vérification** — lint, tests, build ; mesure avant/après réseaux ; compte rendu.

## Coût de la planification (T3)

Hypothèse : dépôt public (GitHub Pages gratuit) → minutes Actions non facturées ; chiffré quand
même pour un dépôt privé (job facturé à la minute supérieure) :

```
 avant : 48 ticks/j × 1 min (plan)  + ~12 runs × ~3 min  ≈  84 min/j
 après : 96 ticks/j × 1 min (plan)  + ~24 runs × ~3 min  ≈ 168 min/j  (~5 000 min/mois)
```

Privé, cela dépasserait les 2 000 min/mois gratuites : à revoir (cron plus espacé) si le dépôt
devient privé. Déploiements Pages : ~24 bornes + ~12 carburants par jour.
