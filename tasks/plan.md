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

# Plan lot 3 (10/12/2026) : XLS officiel du Géoportail

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026. Spec : `SPEC.md`, section « Lot 3 ».

```
 lib/spain-sources ── energia ─► sedeaplicaciones ─► geoportal-xls ─► preciosgasolina (opt)
                                                       │
           fetchBuffer (binaire) ─► signature OLE2 ─► SheetJS (import dynamique)
                                                       │  lignes forme MINETUR sans id
           loadSpainReference ─► publication ES en ligne │ (repli : checkout)
                                                       ▼
                      matchStationIds (≤ 2 m, adresse, injectif) ─► buildSpainGroups
                                                       ▼
                 checkSpainResult (Fecha ≤ 6 h, plancher) ─► checkIdCoverage (≤ 5 % sans id)
```

1. **T12** Étude du fichier réel (copie Wayback du 02/09) + mesure du rapprochement contre le REST
   archivé du 03/09 et la publication en ligne.
2. **T13** Dépendance SheetJS 0.20.3 vendorisée, `fetchBuffer`, `lib/geoportal-xls.mjs`.
3. **T14** Chaîne : 3e source, référence d'ids, budgets, échéance 14 min, `signal` de
   `fetchLiveCountry`.
4. **T15** Fixture réduite réelle + outil de régénération, tests (lecture, modèle, ids, invalides,
   chaîne, référence, binaire).
5. **T16** Workflow (diagnostic derrière `diagnose_es`), ESLint, docs ; lint / test / build ;
   essai de bout en bout sur le fichier réel.

Risque principal : un mauvais id (favori, lien profond d'une autre station) → rayon 2 m, départage,
injectivité, mesure de concordance entre deux références (0 désaccord sur 11 121).

## v2 — retouches PR #47 (portes validées d'avance par Angelo)

```
 update-ev.yml (nouveau)                         update-data.yml / deploy.yml
 ┌──────────┐  ┌──────────────────────┐  ┌───────────────────────────┐     ┌──────────────────────────┐
 │ plan     │→ │ produce (sans verrou)│→ │ deploy (verrou pages)     │     │ carburants (inchangés)   │
 │ mode :   │  │ base = dernier       │  │ base = dernier artefact   │     │ + report data/ev depuis  │
 │ static / │  │ artefact Pages       │  │ data/ev ← produce         │     │   le dernier artefact    │
 │ avail. / │  │ process-ev --mode    │  │ checkPublication          │     │ verrou pages au job      │
 │ skip     │  │ → artefact ev-data   │  │ → deploy-pages            │     │ plafond 90 min           │
 └──────────┘  └──────────────────────┘  └───────────────────────────┘     └──────────────────────────┘
```

- V1 Robot : `--mode=availability` + `points.json` + tests ; `check-site.mjs`, `carry-ev.sh`,
  `last-pages-site.sh` ; `update-ev.yml` ; carburants nettoyés (étape retirée, report ajouté,
  90 min, verrou au job, rétention 7 j).
- V2 Filtres : normalisation des opérateurs (module sans import, testé par `node --test`),
  « libre maintenant », prises ; i18n 4 langues.
- V3 Mobile : puce ⚡ en tête, pane bornes sous les carburants, épingle « drapeau ».
- V4 Run réel (statique puis disponibilité seule), captures `v2-*` 375/1280, corrections, docs.

Risques v2 : comportements Actions non exécutables en local (artefact d'un autre run, file
`pages`) ; artefact Pages expiré (rétention 7 j) → report impossible, repli miroir en ligne.

## v3 — mode Bornes et épingles (10/12/2026)

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026. Spec : `SPEC.md`, section v3.

```
 lib/mapMode.ts (pur) ── mode, prefs, groupes de filtres ──► EvContext ──► MapScreen / FilterSheet
 lib/evPin.ts  (pur) ── HTML épingle + cluster, contrastes ──► EvLayer (L.divIcon) + EvListItem
 lib/evFreeNow.ts ── isAvailabilityRecent (export) ──────────┘
 MapScreen : mode fuel → StationsCluster + liste stations ; mode ev → EvLayer + liste bornes
```

- W1 Modules purs + tests (`scripts/test/map-mode.test.mjs`, `ev-pin.test.mjs`, nouveaux).
- W2 `EvLayer` (épingles + cluster au design station, pane « drapeau » retiré), couleur fiche.
- W3 Mode exclusif : `MapScreen` (segment, listes, puces, toasts, focus favori), `FilterSheet`,
  i18n 4 langues.
- W4 Lint / tests / build, captures `v3-*` 375/1280 avec assertions (Playwright hors projet,
  données bornes du site en ligne via interception ; horodatages de disponibilité rajeunis pour la
  capture « N libres » si le relevé en ligne a > 3 h), corrections, relecture.

Risques : régression carte carburants (parade : `StationsCluster` inchangé, seulement monté selon
le mode) ; données bornes absentes en local (parade : interception vers le site en ligne).

## v4 — logos de réseaux (10/12/2026)

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026. Spec : `SPEC.md`, section v4.

```
 brands.ts (faviconUrl) ─┬─► BrandAvatar ─┐
                         │                ├─► LogoAvatar (React)       ─► liste, fiche
 evNetworks.ts ─► evBrands.ts ─► EvAvatar ┘
                         └─► evPin.ts ─┐
 pinDisc.ts (disque HTML) ─────────────┴─► épingles bornes + makeBrandPin (carburants)
```

- X1 Mesure des opérateurs réels (19 430 stations en ligne) et vérification des domaines.
- X2 `evBrands.ts`, `pinDisc.ts`, `evPin.ts` sans pastille + tests.
- X3 `LogoAvatar` / `EvAvatar` dans la liste et la fiche ; `makeBrandPin` sur le disque partagé.
- X4 Lint / tests / build, captures `v4-*`, corrections.
- X5 (B14) Couverture FR/ES/PT : mesure par pays, réseaux ES/PT manquants (domaines vérifiés et
  rendus à la taille de l'épingle), tests, planche `v4-reseaux` mise à jour.

Risque : régression de l'épingle carburant (parade : disque testé identique à l'ancien HTML,
capture mode carburants).

## v5 — plus de prix fiables (10/12/2026)

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026 (Kaizen headless, une passe).
> Spec : `SPEC.md`, section v5.

```
 IRVE tarification ─► parseIrveTariff (grammaire B15) ─► { e?, m?, s? } | { reject }
                                                   │
 createFranceBuilder.finish ─► stationPrice (B16 : identiques | paliers par kW | rejet)
                                                   │
                     price {v,u,d} (simple)  ou  tar {d, t[]} (paliers / composantes)
                                                   │
 validateEvCountry + evStats (B17) ─► tuiles ev/FR ─► lib/ev.ts evTariffOf ─► EvStationCard (B18)
```

- Y1 Mesure (fait) : distribution des 155 formulations, familles, opérateurs, signature HT.
- Y2 Parseur + station (paliers) + format `tar` + validation + stats ; corpus de régression réel
  (`fixtures/fr-irve-tarification-2026-12-10.json`) et extrait CSV.
- Y3 App : type `EvTariff`, `evTariffOf` (lit `tar` puis l'ancien `price`), fiche, i18n 4 langues.
- Y4 ES / PT : vérification des sources ouvertes sans compte (URL testées) ; intégration seulement
  si tarifs structurés.
- Y5 Mesure avant/après, échantillon 30/30 relu, run local `process-ev` FR, captures `v5-*`
  375/1280, lint / tests / build.

Risques : prix faux (parade : grammaire fermée, tout le texte doit être consommé, corpus réel
complet en test) ; tuile refusée par la validation après changement de format (parade : tests
validate sur les deux formes, run local complet) ; ancien client PWA avec nouvelles tuiles (parade :
`price` inchangé pour le cas simple, `tar` ignoré par l'ancien code).
