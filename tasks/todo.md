# Tâches : fiabilité des données

> Portes SPEC et PLAN validées d'avance par Angelo le 30/11/2026.

- [ ] T1 Socle de test : `npm test`, fixtures réelles, lint `scripts/**/*.mjs`
  - Vérif : `npm test` exécute au moins un test ; `npm run lint` vert
- [ ] T2 Parseurs FR/ES/PT extraits dans `scripts/lib/`, fermetures et ruptures FR
  - Vérif : tests parcelle ES, `pop="A"`, `Auto-estrada`, prix manquant, fermeture, rupture
- [ ] T3 Client HTTP commun + Overpass conforme
  - Vérif : tests 406 sans relance, 503 relancé, `Retry-After`, cache de marques réutilisé
- [ ] T4 Garde-fous, écriture atomique, repli sur le publié, `finalize-meta.mjs`
  - Vérif : tests pays rejeté / accepté, bbox préservée, `meta.lastUpdate` = plus ancien pays
- [ ] T5 Historique : dézippage en flux, année UTC, fusion avec le publié
  - Vérif : tests année (janvier → repli), fusion (écrasement même date, rétention)
- [ ] T6 Workflows Node 24, concurrence, commit non bloquant, `ci.yml`
  - Vérif : relecture YAML (parse), `workflow_dispatch` présent
- [ ] T7 Textes de fraîcheur, `MetaData.countries`, pays en retard dans les Réglages
  - Vérif : `npm run lint && npm run build`
