# Tâches : fiabilité des données

> Portes SPEC et PLAN validées d'avance par Angelo le 30/11/2026.

- [x] T1 Socle de test : `npm test`, fixtures réelles, lint `scripts/**/*.mjs`
  - Vérif : `npm test` exécute au moins un test ; `npm run lint` vert
- [x] T2 Parseurs FR/ES/PT extraits dans `scripts/lib/`, fermetures et ruptures FR
  - Vérif : tests parcelle ES, `pop="A"`, `Auto-estrada`, prix manquant, fermeture, rupture
- [x] T3 Client HTTP commun + Overpass conforme
  - Vérif : tests 406 sans relance, 503 relancé, `Retry-After`, cache de marques réutilisé
- [x] T4 Garde-fous, écriture atomique, repli sur le publié, `finalize-meta.mjs`
  - Vérif : tests pays rejeté / accepté, bbox préservée, `meta.lastUpdate` = plus ancien pays
- [x] T5 Historique : dézippage en flux, année UTC, fusion avec le publié
  - Vérif : tests année (janvier → repli), fusion (écrasement même date, rétention)
- [x] T6 Workflows Node 24, concurrence, commit non bloquant, `ci.yml`
  - Vérif : relecture YAML (parse), `workflow_dispatch` présent
- [x] T7 Textes de fraîcheur, `MetaData.countries`, pays en retard dans les Réglages
  - Vérif : `npm run lint && npm run build`

- [x] Revue (kaizen:code-reviewer) : échéance par source, pas de déploiement du checkout ni sans statut, historique non fusionné sur le checkout, boucle de push, tests renforcés

# Tâches lot 2 (09/12/2026) : Espagne, chaîne de sources

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026.

- [x] T8 `fetchText`, `parseCsv`, CSV tiers → forme MINETUR
  - Vérif : mêmes ids/autoroutes que le flux officiel sur la fixture CSV réelle
- [x] T9 Chaîne de sources ES avec budgets et refus
  - Vérif : tests bascule 503, réseau, JSON invalide, liste vide, instantané périmé, plancher, budget, échéance, tout en échec, tiers désactivé/activé
- [x] T10 `feed` dans statut/meta, avertissement source non officielle
  - Vérif : tests `runCountry` + `buildMeta` (report du précédent)
- [x] T11 Workflow : diagnostic temporaire, variable tierce, échéance
  - Vérif : YAML parsé (js-yaml), `bash -n` et exécution locale du diagnostic ; `npm run lint && npm test && npm run build`
- [x] Vérif réseau réelle depuis le NAS (09/12, 19 h UTC) : energia `fetch failed`, ancien hôte 503,
  tiers 11 359 stations acceptées par les garde-fous (précédent publié : 11 375). **Reste : run CI.**
- [x] Revue (kaizen:code-reviewer, contexte neuf) : `Fecha` converti de l'heure de Madrid et
  utilisé comme `lastUpdate`, Fecha futur refusé, tiers jamais plus ancien que le publié, lignes
  CSV décalées écartées (> 1 % = refus), BOM, annotations échappées, test d'échéance en cours de
  requête. Dette documentée : job `freshness`, entrée manuelle qui ne désactive pas la variable.
