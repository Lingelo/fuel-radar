# Plan : fiabilité des données

> Portes SPEC et PLAN validées d'avance par Angelo le 30/11/2026. Spec : [`SPEC.md`](../SPEC.md).

## Composants et dépendances

```
 lib/http ──► lib/overpass ─┐
     │                      ├─► process-data.mjs (FR) ──┐
     ├──► lib/france ───────┘                           │
     ├──► lib/iberia ─────────► process-data-iberia.mjs ├─► finalize-meta.mjs ─► build ─► deploy ─► --check
     │   lib/validate ─► lib/publish (atomique, repli) ─┘          │
     └──► lib/history + lib/unzip ─► generate-history.mjs ─────────┘
```

## Ordre (tranches verticales, chacune verte avant la suivante)

1. **T1 Socle de test** — `npm test`, fixtures extraites des vrais flux, lint des scripts.
2. **T2 Parseurs purs** — extraction de `lib/france`, `lib/iberia` avec tests de caractérisation
   (parcelle ES, `pop="A"`, `Auto-estrada`, prix manquant), puis fermetures/ruptures FR (R4).
3. **T3 Client HTTP + Overpass** — UA, relances ciblées, 406 sans relance, cache réutilisé (R1.1-1.3).
4. **T4 Garde-fous + publication atomique + repli en ligne** — `lib/validate`, `lib/publish`,
   statut par pays, `finalize-meta.mjs` (R1.4-1.6, R2).
5. **T5 Historique** — dézippage en flux, année dynamique, fusion avec le publié (R3).
6. **T6 Workflows** — Node 24, actions node24, concurrence, commit non bloquant, `ci.yml` (R5, R6).
7. **T7 Fraîcheur côté site** — textes, type `MetaData`, pays en retard dans les Réglages (R6).

## Risques

| Risque | Parade |
|---|---|
| Le site en ligne n'a pas encore `meta.countries` (1er run) | planchers absolus seuls ; `lastUpdate` global du précédent |
| Site en ligne injoignable pendant un repli | repli checkout, statut `stale` + source `checkout` |
| `rename` entre systèmes de fichiers (variable d'env) | repli copie + suppression |
| Fixtures écrites à la main ≠ format réel | extraits octet par octet des flux du 30/11 ; tout ajout synthétique est commenté |
| Seuils trop stricts → pays bloqué en permanence | rejet sur agrégats uniquement ; prix aberrants écartés ligne à ligne |
| File d'attente `concurrency` : 1 seul run en attente | documenté pour Hermes (runs « annulés », pas « échoués ») |

## Points de vérification
- Après chaque tranche : `npm test`. Après T6/T7 : `npm run lint && npm run build && npm test`.
- Exécution réelle locale du pipeline avec `FUEL_DATA_DIR` hors dépôt (aucun fichier suivi modifié).

---

# Plan lot 2 (09/12/2026) : chaîne de sources ES

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026. Spec : `SPEC.md`, section « Lot 2 ».

```
 process-data-iberia.mjs ──► lib/spain-sources.mjs ──► fetchJson / fetchText (lib/http)
                               │  pour chaque source : budget ∩ échéance ES
                               ├─► energia.serviciosmin ─┐
                               ├─► sedeaplicaciones ─────┼─► buildSpainGroups ─► garde-fous chaîne
                               └─► preciosgasolina (opt) ─┘   (CSV → forme MINETUR)  (plancher, 36 h)
                               ▼
                         runCountry ─► status.feed ─► buildMeta ─► meta.countries.ES.feed
```

1. **T8** `lib/http.fetchText`, `parseCsv` + conversion CSV → forme MINETUR (pur, fixture réelle).
2. **T9** `lib/spain-sources.mjs` : chaîne, budgets, refus (plancher, fraîcheur), erreur agrégée.
3. **T10** `feed` dans statut et `meta.json` (report du précédent si `stale`), résumé et
   avertissement « source non officielle ».
4. **T11** Workflow : diagnostic temporaire, `FUEL_ES_THIRD_PARTY`, échéance ES 12 min.

Risque principal : aucune source officielle joignable depuis GitHub → ES reste `stale` (run
rouge, lisible) ; levier prêt : source tierce activable sans code.
