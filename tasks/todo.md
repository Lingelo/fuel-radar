# Todo : bornes de recharge rapide

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026.

- [x] T1 `lib/csv.mjs` + `lib/ev-model.mjs` + tests
- [x] T2 `lib/ev-france.mjs` (statique, tarifs, dynamique) + fixtures + tests
- [x] T3 `lib/ev-spain.mjs`, `lib/ev-osm.mjs` + fixtures + tests
- [x] T4 `lib/ev-publish.mjs`, `process-ev.mjs`, workflows, `.gitignore`, cache PWA, run réel
- [x] T5 App : types, `lib/ev.ts`, filtres, couche lazy, fiche, attributions, i18n
- [x] T6 lint / test / build, captures 375 et 1280, relecture (corrections : attribution par pays, « Tesla · Tesla », textes et horaires IRVE nettoyés)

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

# Tâches lot 3 (10/12/2026) : XLS officiel du Géoportail

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026.

- [x] T12 Structure du fichier réel (Wayback 02/09, `d0cf11e0`), pas d'`IDEESS` → rapprochement mesuré
  - Vérif : 11 268 identifiées / 18 sans id (réf. REST 03/09) ; 11 131 / 155 (réf. en ligne) ; 0 désaccord
- [x] T13 SheetJS 0.20.3 vendorisé (Apache-2.0), `fetchBuffer`, `lib/geoportal-xls.mjs`
- [x] T14 Chaîne à 4 sources, référence d'ids, budgets 13 min / échéance 14 min
- [x] T15 Fixture `es-geoportal.xls` (15 lignes réelles) + référence + 21 tests
  - Vérif : `npm test` 154/154
- [x] T16 Workflow `diagnose_es`, ESLint `no-restricted-imports`, docs
  - Vérif : `npm ci`, lint 0 erreur, build OK, `dist/` sans SheetJS, YAML parsé, bout en bout
    sur le fichier réel de 7,8 Mo avec la référence en ligne : 11 131 stations, garde-fous OK, 2,7 s.
    **Reste : run CI (le Géoportail répond 503 depuis le NAS).**

Run réel du 09/12/2026 (local, sans repli en ligne) : FR 11 682 stations (53 % avec disponibilité, ~3 % avec prix fiable), ES 5 342, PT 2 406.

## v2 — retouches PR #47 (portes validées d'avance par Angelo)

- [x] V1 Robot bornes séparé (statique quotidien, disponibilité 2 h, report dans les carburants)
- [x] V2 Filtres opérateur / libre maintenant / prises
- [x] V3 Mobile : puce ⚡ visible, épingles sans masquage
- [x] V4 Run réel, captures v2 375/1280, corrections (aide « Opérateur » sous les puces comme pour les prises), docs, fond de carte vérifié (prod = MapTiler avec clé injectée ; « API KEY REQUIRED » = repli CARTO local sans clé)

## v3 — mode Bornes et épingles (portes validées d'avance par Angelo le 10/12/2026)

- [x] W1 `lib/mapMode.ts`, `lib/evPin.ts`, `isAvailabilityRecent` + tests (`map-mode`, `ev-pin` : 14 tests)
- [x] W2 `EvLayer` épingles/cluster au design station, couleur réseau dans la fiche
- [x] W3 Mode exclusif (carte, listes, puces, Filtres, focus favori), i18n 4 langues
- [x] W4 lint / test / build, captures `v3-*` 375/1280 + 50 assertions Playwright, corrections :
  Entrée/Espace sur une épingle focalisée n’ouvrait rien (Leaflet n’émet que `keypress`, carburants
  compris) → activation clavier ajoutée aux deux familles ; espacement de la section Bornes des Filtres.
  Revue (advisor) : « Tesla » dans le nom accessible (la couleur seule ne suffit pas), fiche fermée
  à tout changement de mode (plus de réapparition après aller-retour), liste mobile et favori →
  mode Carburants vérifiés en Playwright.

## v4 — logos de réseaux (portes validées d'avance par Angelo le 10/12/2026)

- [x] X1 Opérateurs réels mesurés, domaines vérifiés (page + favicon)
- [x] X2 `evBrands.ts`, `pinDisc.ts`, épingle sans pastille + tests
- [x] X3 Logos dans la liste et la fiche, disque partagé avec les carburants
- [x] X4 Captures `v4-*` 375/1280 (14 fichiers, 27/27 vérifications Playwright) : épingles sans
  disponibilité, logos chargés, Tesla en logo + « Tesla » dans la fiche, ⚡ pour les opérateurs
  inconnus, planche des 53 réseaux (45 logos, 8 monogrammes). Aucune correction de code requise ;
  seul le script de capture a été corrigé (choix d'une épingle Tesla dans la vue).
  Limite constatée : les favicons en forme de logotype (TotalEnergies, Acciona, Endesa X, Aldi)
  restent petits à 20 px, comme pour les carburants.
- [x] X5 Couverture 3 pays (B14) : ES 57,3 → 86,9 %, PT 78,8 → 88,9 %, FR 67,4 % inchangé ;
  9 réseaux ajoutés (8 avec logo, Mobiletric en monogramme), Iberdrola | bp pulse séparé.

## v5 — plus de prix fiables (portes validées d'avance par Angelo le 10/12/2026)

- [x] Y1 Mesure de la distribution `tarification` (155 formulations, 47 564 PDC rapides)
- [x] Y2 Parseur, paliers, format `tar`, validation, corpus réel (154 formulations, 13 stations)
- [x] Y3 Fiche borne + i18n (montants alignés en grille après capture 375)
- [x] Y4 ES / PT : sources vérifiées, aucun prix intégrable (SPEC B19)
- [x] Y5 FR 343 → 431 stations avec prix, échantillon 30/30 relu, 6 captures `v5-*`, lint/tests/build
- [ ] Hermes : run CI `update-ev.yml` réel, vérifier `withPrice` FR ≈ 431 dans le résumé
