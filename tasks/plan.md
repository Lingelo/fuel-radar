# Plan : bornes de recharge rapide

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026. Spec : [`SPEC.md`](../SPEC.md).
> Plan précédent archivé : [`docs/plans/2026-11-30-006-fiabilite-donnees-plan.md`](../docs/plans/2026-11-30-006-fiabilite-donnees-plan.md).

## Composants et dépendances

```
 lib/http ─┬─► lib/csv ──► lib/ev-france (statique + dynamique + tarifs) ─┐
           ├─────────────► lib/ev-spain  (DATEX II, découpe en flux)     ├─► lib/ev-publish ─► process-ev.mjs ─► ev/meta.json
           └─────────────► lib/ev-osm    (Overpass PT)                   │     (valide, tuile,        │
                         lib/ev-model (tuiles, prises, emprises, garde-fous)    swap, repli en ligne)  │
                                                                                                    ▼
 app : FiltersContext (couche, réseau, kW) ─► lib/ev.ts (fetch meta + tuiles) ─► EvLayer (lazy) ─► EvStationCard
```

## Ordre (tranches verticales, chacune verte avant la suivante)

1. **T1 Modèle + CSV** — `lib/csv.mjs` (flux, guillemets, CRLF), `lib/ev-model.mjs` (tuile,
   emprises, normalisation id, kW, horaires) + tests.
2. **T2 France** — statique → stations, tarifs (liste blanche), dynamique (fuseau Paris, 3 h),
   fixtures extraites des vrais fichiers du 09/12/2026.
3. **T3 Espagne + Portugal** — DATEX II en flux, Overpass PT + tests sur extraits réels.
4. **T4 Publication** — `lib/ev-publish.mjs` (garde-fous, swap atomique du répertoire, repli en
   ligne, statut), `process-ev.mjs`, `ev/meta.json`, `--check-sources` en avertissement,
   workflows (`continue-on-error`), `.gitignore`, cache PWA. Run réel local des trois pays.
5. **T5 App** — types, `lib/ev.ts`, filtres persistés, couche lazy + cluster séparé, fiche,
   attributions carte + Réglages, i18n 4 locales.
6. **T6 Vérification** — lint, tests, build, captures 375/1280 (Playwright hors projet), relecture.

## Risques

| Risque | Parade |
|---|---|
| Flux FR 130 Mo, mémoire / durée | lecture en flux depuis un fichier temporaire, échéance 12 min |
| Overpass saturé | 1 requête / 20 h, repli publication en ligne, avertissement seulement |
| Prix faux affiché | liste blanche stricte + fixtures négatives réelles, Tesla forcé |
| Régression carte carburants | cluster séparé, chargement lazy, aucune requête couche éteinte |
| Première publication sans repli en ligne | pays `missing`, jamais bloquant |
| Taille mobile | clés courtes, tuiles 1° par pays, alerte > 600 Ko |
