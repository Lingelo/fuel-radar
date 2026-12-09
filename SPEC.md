# Spec : fiabilité des données (pipeline web)

> Portes SPEC et PLAN validées d'avance par Angelo le 30/11/2026.
> Périmètre : `apps/web` (scripts de données, site) et workflows web. L'app Android
> (`apps/android`, `android.yml`) est hors périmètre : rien n'y est modifié ni supprimé.

## Objectif

Le site publie des prix de carburant FR/ES/PT régénérés par GitHub Actions. Aujourd'hui :

- une source **optionnelle** (Overpass, marques) en panne fait du bruit dans les runs (7 échecs / 60) ;
- une source **principale** en panne publie silencieusement des fichiers du dépôt datés de
  mai/juillet 2026 (les `public/data` suivis par git ne sont jamais rafraîchis par le CI), tout en
  affichant « mis à jour à l'instant » parce que `meta.json` est réécrit par le script FR ;
- rien n'est testé ; la promesse « toutes les 2 h » est fausse (cron réel : 7 à 10 h).

Succès = un utilisateur ne voit jamais de données tronquées, vides ou anciennes présentées comme
fraîches ; une panne d'une source n'empêche pas les autres pays d'être mis à jour ; chaque panne
est visible (run rouge, annotation), sans écraser le dernier bon fichier.

## Constats vérifiés (30/11/2026)

- Overpass renvoie **HTTP 406** au `User-Agent: node` envoyé par `fetch` de Node, et **200** avec
  un User-Agent descriptif (reproduit en local avec `curl` et `fetch`).
- `url.parse()` n'apparaît ni dans `scripts/` ni dans `src/` : l'avertissement vient d'une action
  ou d'une dépendance (non attribué).
- `actions/checkout@v5`, `actions/setup-node@v5`, `actions/deploy-pages@v5` tournent sur `node24`
  (lu dans leur `action.yml`).
- Flux FR instantané : 9 829 `<pdv>`, 206 sans aucun prix, 436 `pop="A"`, **aucune** balise
  `<rupture>` ni `<fermeture>`. Flux ES : 11 545 lignes, une vraie adresse
  « POLIGONO INDUSTRIAL LEIZOTZ, PARCELA A-1, N ». Flux PT : `TipoPosto` ∈ {Outro,
  Área comercial (Hipermercados), Auto-estrada}.

## Exigences

### R1 — Résilience des sources
- R1.1 Overpass : User-Agent descriptif (URL du dépôt, pas d'e-mail), `Accept: application/json`,
  POST form-encoded. Relances avec délai exponentiel sur erreur réseau, délai dépassé, 429, 5xx
  (respect de `Retry-After`) ; pas de relance sur les autres 4xx (un 406 n'est pas transitoire).
- R1.2 Overpass en échec : le cache `brands-cache.json` est réutilisé, annotation `::warning::`,
  le run continue et ne devient pas rouge pour ça.
- R1.3 Toutes les requêtes HTTP du pipeline passent par le même client (UA, délai, relances).
- R1.4 Source principale (flux prix d'un pays) en échec ou rejetée par les garde-fous : on garde le
  **dernier fichier publié** de ce pays, récupéré sur le site en ligne
  (`FUEL_LIVE_BASE_URL`, défaut `https://lingelo.github.io/fuel-radar/data/`). Les autres pays
  sont publiés. Si le site est injoignable, les fichiers du checkout restent sur disque mais
  **rien n'est déployé** (révisé après revue : déployer le checkout ferait reculer le site à
  mai 2026) ; en local sans site configuré, le checkout est accepté.
- R1.4 bis Chaque source a une échéance globale (FR 15 min, ES 10, PT 10, archive historique
  20) en plus du délai par requête : une source qui accepte la connexion sans répondre ne peut
  plus consommer le timeout du job et empêcher le déploiement des autres pays.
- R1.5 Un pays en échec rend le run rouge **après** le déploiement des autres (étape finale).
- R1.6 Le flux PT est récupéré carburant par carburant : un carburant manquant = pays en échec
  (pas de JSON tronqué).

### R2 — Garde-fous de publication (par pays)
- R2.1 Par ligne : prix hors [0,2 ; 5] €/L ou non numérique écarté et compté.
- R2.2 Par pays, rejet si : nombre de stations < plancher absolu (FR 5 000, ES 5 000, PT 1 500) ;
  ou hors [80 % ; 120 %] du précédent publié (quand il est connu) ; ou taux de prix écartés > 2 % ;
  ou médiane des prix hors [0,5 ; 4] ; ou id dupliqué ; ou station sans coordonnées ou sans prix.
- R2.3 Écriture atomique par pays : préparation hors de `public/`, validation, puis remplacement ;
  un pays rejeté garde ses entrées dans `dept-bbox.json`.
- R2.4 `meta.json` est écrit par une étape finale qui connaît l'état de chaque pays :
  `lastUpdate` (contrat existant, conservé) = **le plus ancien** `lastUpdate` des pays ;
  ajout de `countries.{FR,ES,PT} = { lastUpdate, stations, status }` et `generatedAt`.
- R2.5 Contrôle de cohérence global avant build (clé bbox ↔ fichier non vide, pas de doublon d'id
  entre pays, `meta.json` lisible et récent) ; échec = pas de déploiement.

### R3 — Historique
- R3.1 Année de l'archive dérivée de la date UTC (plus de `2026` en dur), repli sur l'année
  précédente si l'archive de l'année n'existe pas encore (1er janvier).
- R3.2 L'historique est **fusionné** dans le dernier historique publié (et non remplacé), pour
  survivre au changement d'année ; les nouveaux points remplacent ceux de la même date.
- R3.3 Un échec de l'historique ne bloque pas les prix (annotation, historique précédent gardé).
  Exception (révisée après revue) : si l'historique publié ne peut pas être restauré, on ne
  fusionne pas dans la copie du checkout et on ne déploie pas — sinon cette copie deviendrait le
  « dernier publié » du run suivant (perte définitive au changement d'année).
- R2.6 Un pays sans fichier de statut (script interrompu) bloque le déploiement.

### R4 — Fermetures et ruptures (FR)
- Station sans aucun prix : exclue (comportement réel du flux actuel).
- `<fermeture type="D">` (définitive) déjà commencée, ou `type="T"` en cours : station exclue.
- `<rupture>` en cours (sans `fin`, ou `fin` future) : carburant retiré de la station.
- Ces balises sont absentes du flux au 30/11/2026 ; leur traitement suit le format documenté
  (attributs `debut`/`fin`/`type`) et reste défensif.

### R5 — Tests, CI, Node
- `node --test` sur des fixtures réduites des vrais flux, sans nouvelle dépendance ;
  `npm test` dans `apps/web/package.json`.
- Cas obligatoires : prix manquant, station fermée, autoroute FR `pop="A"`, autoroute PT
  `Auto-estrada`, parcelle espagnole ≠ autoroute, ruptures, 406 Overpass, pays rejeté.
- Nouveau workflow `ci.yml` : lint, test, build (`tsc -b` = typecheck) sur PR et push `main`.
- Workflows web sur Node 24 et actions `node24`.

### R6 — Fraîcheur honnête
- `workflow_dispatch` conservé ; `concurrency.cancel-in-progress: false` sur **les deux**
  workflows du groupe `pages` (c'est le run entrant qui décide d'annuler l'autre).
- Textes « toutes les 2 h » → « environ toutes les 2 h » (4 locales, READMEs, commentaires).
- L'heure affichée vient de `meta.json` ; un pays en retard est signalé dans les Réglages.

## Commandes

```
cd apps/web
npm test          # node --test "scripts/test/*.test.mjs"
npm run lint      # eslint . (inclut désormais scripts/**/*.mjs)
npm run build     # tsc -b && vite build
```

Variables : `FUEL_DATA_DIR` (sortie, défaut `public/data`), `FUEL_PIPELINE_DIR` (état et
préparation, défaut `.pipeline/`), `FUEL_LIVE_BASE_URL` (dernier publié ; vide = désactivé).

## Structure

```
apps/web/scripts/
  process-data.mjs, process-data-iberia.mjs,      CLI minces
  generate-history*.mjs, finalize-meta.mjs
  lib/        fonctions pures + E/S (http, france, iberia, overpass, validate, publish, history, meta, unzip)
  test/       *.test.mjs + fixtures/ (extraits des vrais flux du 30/11/2026)
```

## Limites
- Toujours : tests verts avant commit, aucune donnée générée commitée.
- Demander d'abord : nouvelle dépendance (aucune ajoutée).
- Jamais : toucher `apps/android`, pousser, déclencher un workflow, appeler l'API GitHub.

## Critères de succès
1. `npm test`, `npm run lint`, `npm run build` verts.
2. Test « 406 Overpass » : pas de relance, cache réutilisé, pas d'exception.
3. Test « pays rejeté » : les fichiers précédents du pays restent en place, bbox conservée,
   statut `stale`, `meta.lastUpdate` = date du précédent.
4. Test « PARCELA A-1 » : pas d'autoroute.
5. Les workflows contiennent `workflow_dispatch`, `cancel-in-progress: false`, `node-version: '24'`.

## Hypothèses (mode headless, option la plus réversible)
- H1 Le « dernier bon fichier » est celui **publié en ligne**, pas celui du dépôt (périmé).
- H2 `meta.lastUpdate` = plus ancien des pays (honnête mais pessimiste si un pays reste en panne).
- H3 Un échec d'historique ou de marques = annotation, pas run rouge ; un échec de pays = run rouge.
  Données de repli non vérifiables (checkout, statut manquant) = pas de déploiement.
- H4 Seuils (planchers, ±20 %, 2 %, bornes de prix) choisis d'après les volumes du 30/11/2026.

---

# Lot 2 (09/12/2026) : Espagne, chaîne de sources officielles

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026 (mode headless, Kaizen en une passe,
> commits autorisés ; push, `gh` et merge réservés à Hermes).

## Constat (vérifié par Hermes le 09/12, puis depuis le NAS)

- `update-data.yml` échoue depuis le 01/12 : ES `stale`, `lastUpdate 2026-12-01T23:17:58Z`, cause
  `HTTP 503` sur `sedeaplicaciones.minetur.gob.es` (aussi depuis la France).
- Le même service est servi par `energia.serviciosmin.gob.es` (page d'aide officielle :
  `/ServiciosRestCarburantes/PreciosCarburantes/help`). Depuis le NAS : délai de connexion dépassé
  (filtrage géographique supposé, **non vérifié**) → la preuve doit venir d'un run GitHub Actions.
- `geoportalgasolineras.es/resources/files/preciosEESS_es.xls` (téléchargement officiel horaire) :
  503 depuis le NAS ; format binaire non vérifié.
- `preciosgasolina.es/datos/gasolineras-hoy.csv` (tiers, CC BY 4.0, dérivé du Geoportal) : 200,
  11 535 stations, `id_ministerio` = `IDEESS` officiel (vérifié sur les 13 ids du fixture officiel présents dans le CSV), mis à jour
  ~1 fois par jour (`Actualizado:` en tête).

## Exigences

- R7.1 Chaîne de sources ES, essayées dans l'ordre, la première acceptée gagne :
  1. `energia.serviciosmin.gob.es` (officielle, actuelle) ;
  2. `sedeaplicaciones.minetur.gob.es` (officielle, miroir historique) ;
  3. `preciosgasolina.es` CSV (tiers) — **désactivée par défaut**, activée par
     `FUEL_ES_THIRD_PARTY=1` (variable de dépôt `vars.FUEL_ES_THIRD_PARTY` ou entrée manuelle).
  Le XLS du Geoportal n'est **pas** intégré (voir H6).
- R7.2 Une source est refusée (et la suivante essayée) sur : erreur HTTP/réseau, délai, JSON/CSV
  invalide, liste vide, moins de `MIN_STATIONS.ES` stations, instantané (`Fecha` /
  `Actualizado:`) absent ou trop vieux : 6 h pour les sources officielles (rafraîchies toutes
  les 30 min), 36 h pour le CSV tiers (quotidien). Un miroir figé ne doit pas être publié comme frais.
  Un instantané daté de plus de 15 min dans le futur est aussi refusé.
- R7.2 bis `lastUpdate` d'ES publié = l'instant de l'instantané (`Fecha` converti de l'heure de
  Madrid, ou `Actualizado:` du CSV), jamais l'heure du run : des prix vieux de 20 h ne sont
  pas affichés « à l'instant ».
- R7.2 ter La source tierce est refusée si son instantané est plus ancien que les données ES
  déjà publiées : elle ne remplace jamais des prix officiels plus récents (ES reste `stale`).
- R7.3 Budget de temps par source (5 / 4 / 2 min) à l'intérieur de l'échéance ES (portée à
  12 min) ; l'échéance globale arrête la chaîne.
- R7.4 Échec de toutes les sources : message unique listant chaque source et sa raison ; le
  comportement existant s'applique (fichiers publiés conservés, statut `stale`, run rouge
  **après** le déploiement des autres pays).
- R7.5 `meta.json` : `countries.{FR,ES,PT}.feed = { id, official }` (champ ajouté, contrat
  inchangé). Pays `stale` ou `unknown` : `feed` du meta précédent (les fichiers conservés viennent
  de là), `null` s'il est inconnu. `status.source` (`live`/`checkout`) garde son sens.
- R7.6 Publication depuis une source non officielle : annotation `::warning::` à la génération
  et au rapport final.
- R7.7 Étape de diagnostic **temporaire** dans `update-data.yml` : statut HTTP, durée, taille et
  octets magiques de chaque URL candidate, dans le résumé du run ; `continue-on-error`.

## Hypothèses (headless)

- H5 Casse du chemin : `ServiciosRESTCarburantes` (utilisée par le code existant et des clients
  actifs) ; la page d'aide écrit `ServiciosRestCarburantes`. Le diagnostic teste les deux.
- H6 XLS Geoportal non intégré : injoignable pour vérification, et un vrai `.xls` (BIFF/OLE2)
  exigerait une dépendance (règle « demander d'abord »). Décision à prendre sur la base des
  octets magiques relevés par le diagnostic (`d0cf11e0` = BIFF, `504b` = xlsx, `3c` = HTML/XML).
- H7 `Fecha` est l'heure de Madrid pour tout le flux (Canaries comprises) ; conversion en UTC
  par `Intl` (CET/CEST), sans dépendance.
- H8 La source tierce ne remplit pas `C.P.` ni E85 (absents du CSV) ; marque = colonne `marca`
  (`rotulo` est un nom de station). Si elle est activée, l'attribution CC BY 4.0 devra être
  affichée dans l'app et la mention « données ouvertes officielles » devient inexacte (non
  traité : désactivée par défaut).
- H9 L'app Android lit `meta.json` avec `ignoreUnknownKeys = true` (`NetworkModule.kt`) : le
  champ `feed` ajouté ne casse pas la désérialisation.

## Dette signalée (non traitée)

- Tant qu'ES est `stale`, `meta.lastUpdate` (= pays le plus ancien) reste vieux : le job
  `freshness` relance tout le pipeline à chaque cron (2 fois par heure). Lire `generatedAt`
  dans ce job corrigerait, mais change le comportement : à décider. Même effet si la source
  tierce est activée : son `lastUpdate` (quotidien) dépasse toujours le seuil de 100 min.
- Avec `vars.FUEL_ES_THIRD_PARTY=1`, un lancement manuel avec `es_third_party=false` ne peut
  pas désactiver le tiers (l'entrée ne fait qu'activer).
- Le pas de diagnostic tourne à chaque run tant qu'il est présent (≈ 48 téléchargements par
  jour du XLS et du CSV) : à retirer dès la vérification faite.

## Vérifier en CI (Hermes)

1. `gh workflow run update-data.yml` (option `es_third_party` laissée à `false`).
2. Résumé du run : tableau « Diagnostic sources ES » puis « Données publiées » (colonne source).
3. `curl -s https://lingelo.github.io/fuel-radar/data/meta.json | jq .countries.ES` →
   `status: "ok"`, `feed.id: "energia.serviciosmin.gob.es"` attendu.
4. Si les deux sources officielles échouent : décider entre activer la source tierce
   (`vars.FUEL_ES_THIRD_PARTY=1`, + attribution dans l'app) ou intégrer le XLS (dépendance).
5. Retirer l'étape de diagnostic après deux runs verts consécutifs.
