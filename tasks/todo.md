# Todo : bornes de recharge rapide

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026.

- [x] T1 `lib/csv.mjs` + `lib/ev-model.mjs` + tests
- [x] T2 `lib/ev-france.mjs` (statique, tarifs, dynamique) + fixtures + tests
- [x] T3 `lib/ev-spain.mjs`, `lib/ev-osm.mjs` + fixtures + tests
- [x] T4 `lib/ev-publish.mjs`, `process-ev.mjs`, workflows, `.gitignore`, cache PWA, run réel
- [x] T5 App : types, `lib/ev.ts`, filtres, couche lazy, fiche, attributions, i18n
- [x] T6 lint / test / build, captures 375 et 1280, relecture (corrections : attribution par pays, « Tesla · Tesla », textes et horaires IRVE nettoyés)

Run réel du 09/12/2026 (local, sans repli en ligne) : FR 11 682 stations (53 % avec disponibilité, ~3 % avec prix fiable), ES 5 342, PT 2 406.

## v2 — retouches PR #47 (portes validées d'avance par Angelo)

- [x] V1 Robot bornes séparé (statique quotidien, disponibilité 2 h, report dans les carburants)
- [x] V2 Filtres opérateur / libre maintenant / prises
- [x] V3 Mobile : puce ⚡ visible, épingles sans masquage
- [x] V4 Run réel, captures v2 375/1280, corrections (aide « Opérateur » sous les puces comme pour les prises), docs, fond de carte vérifié (prod = MapTiler avec clé injectée ; « API KEY REQUIRED » = repli CARTO local sans clé)
