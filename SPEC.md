# Spec : bornes de recharge rapide (FR, ES, PT)

> Portes SPEC et PLAN validées d'avance par Angelo le 09/12/2026 (« On fait les 4 », mode
> headless, une passe). Périmètre : `apps/web` (scripts de données, site) et workflows web.
> `apps/android` est hors périmètre : rien n'y est modifié. Spec précédente archivée :
> [`docs/specs/2026-11-30-fiabilite-donnees-spec.md`](docs/specs/2026-11-30-fiabilite-donnees-spec.md).

## Objectif

Ajouter à la carte une couche « Bornes » (recharge publique **≥ 50 kW**), désactivée par défaut,
pour la France, l'Espagne et le Portugal, avec la disponibilité quand elle est publiée et le prix
**seulement s'il est fiable**. Même architecture que les carburants : le robot GitHub Actions
génère des JSON statiques découpés, l'app les charge au runtime. Aucun service ni jeton nouveau.

Succès = un utilisateur voit les bornes rapides autour de lui, sait ce qui est libre (et depuis
quand), ne voit jamais un prix deviné, et la carte carburants ne régresse pas ; une source bornes
en panne n'empêche jamais la publication des carburants.

## Sources (vérifiées le 09/12/2026)

| Pays | Source retenue | Licence | Fréquence | Prix | Disponibilité |
|---|---|---|---|---|---|
| FR statique | Base nationale consolidée IRVE, PAN transport.data.gouv.fr, version **dédoublonnée** : `https://proxy.transport.data.gouv.fr/resource/consolidation-transport-irve-statique` (CSV 130 Mo, schéma IRVE statique 2.3.1) | Licence Ouverte 2.0 | quotidienne | champ `tarification` (texte libre) | — |
| FR dynamique | Base nationale consolidée IRVE dynamique : `https://proxy.transport.data.gouv.fr/resource/consolidation-nationale-irve-dynamique` (CSV 10 Mo) | Licence Ouverte 2.0 | continue | — | `etat_pdc`, `occupation_pdc`, `horodatage` |
| ES | DGT / MITERD, Punto de Acceso Nacional, DATEX II v3 : `https://nap.dgt.es/datex2/v3/miterd/EnergyInfrastructureTablePublication/electrolineras.xml` (XML 84 Mo) | CC BY 4.0 | 24 h | **absent du flux** | absente |
| PT | OpenStreetMap `amenity=charging_station` via Overpass (zone `ISO3166-1=PT`) | ODbL 1.0 | ≤ 1 fois / 20 h | non utilisé | absente |

Constats qui fondent ces choix :

- **Statique FR** : le fichier data.gouv (`eb76d20a…`, 116 Mo) contient 2 074 PDC rapides en double
  et 34 747 PDC rapides ; la version dédoublonnée du PAN en contient 47 647 (2 doublons) sur
  11 637 stations, dont Tesla et Ionity, et se joint à 89 % avec le dynamique (42 384 PDC). Même
  base nationale, même licence → version PAN retenue (écart assumé avec « data.gouv.fr » de la demande).
- **Dynamique FR** : 124 826 PDC distincts, 15 904 ids en double (on garde le relevé le plus
  récent). ~36 000 horodatages **sans fuseau** sont en heure de Paris (le plus récent, 20:00:28,
  serait dans le futur en UTC à 19:51 UTC) → interprétés en Europe/Paris.
- **Mobi.E** : aucun flux ouvert. `docs.mobie.pt` décrit un hub OCPI 2.2.1 réservé aux entités
  inscrites (jeton `CREDENTIALS_TOKEN_A`), le portail Mobi.Data se demande par contact. Le PAN
  portugais (IMT, Portaria 31/2026/1) n'expose pas d'URL publique trouvée. → **Portugal via OSM**,
  donc sans prix ni disponibilité. Écart documenté, à revoir quand le PAN PT ouvrira.
- **Espagne** : le flux DGT (12 182 sites, 5 342 ≥ 50 kW, dont 80 Tesla) ne porte ni tarif ni
  état ; il est préféré à OSM (officiel, complet, CC BY). `infocar.dgt.es` renvoie 502, l'URL
  `nap.dgt.es` répond.
- **Overpass** a répondu 502 (« at capacity ») plusieurs fois ce soir et se dit destiné à un usage
  humain : une requête PT au plus toutes les ~20 h, sinon on réutilise la publication en ligne.

## Exigences

### B1 — Modèle de données (commun aux trois pays)
- Station = regroupement des points de charge (PDC) rapides d'un même lieu :
  FR par `id_station_itinerance` normalisé (majuscules, sans espaces ni `*`), à défaut
  (`Non concerné`, vide) par opérateur + coordonnées arrondies à 1e-4° ; ES par site DATEX ; PT par
  objet OSM.
- Seuls les PDC **≥ 50 kW** sont gardés. Puissance ≥ 50 000 = des W → ÷ 1000. Puissance retenue
  dans [50 ; 1000] kW ; au-delà (ex. 1 242 kW, 1 500 kW déclarés) le PDC est écarté et compté.
- Champs publiés (clés courtes, taille mobile) :
  `id` (`FR:…`, `ES:…`, `PT:n123`), `lat`, `lng`, `name`, `op` (enseigne ou opérateur), `addr`,
  `city`, `kw` (max), `n` (nb de PDC ≥ 50 kW), `c` (prises parmi `ccs`, `t2`, `chademo`),
  `h` (horaires, `24/7` normalisé), `acc` (`free`/`restricted`, absent si inconnu), `tesla` (true si
  réseau Tesla), `price?`, `av?`.
- Coordonnées hors de l'emprise du pays (métropole + Corse pour FR ; péninsule + Baléares +
  Canaries pour ES ; continent + Açores + Madère pour PT) : station écartée et comptée. Les DOM
  français (66 PDC rapides) sont écartés : l'app ne couvre pas les DOM côté carburants.

### B2 — Découpage et contrat d'URLs (ajouts seulement)
- Tuiles de 1° × 1° **par pays** : `data/ev/{FR|ES|PT}/{lat}_{lng}.json` (planchers entiers,
  ex. `48_2`, `43_-2`). Mesuré : 104 tuiles FR, la plus chargée (Paris) ≈ 640 stations.
- Manifeste par pays `data/ev/{CC}/index.json` : `{ country, status, lastUpdate, availabilityAt,
  source, stats, tiles: { "48_2": [minLat, maxLat, minLng, maxLng] } }`.
- Index global `data/ev/meta.json` (assemblé à la fin du script bornes) : `{ version: 1,
  generatedAt, countries: { FR|ES|PT: manifeste sans les tuiles + tiles } }`.
- **Rien** dans `departments/`, `dept-bbox.json` ni `meta.json` : les contrôles carburants
  (`checkPublication`, `runBlockers`) ne voient jamais les bornes.
- Un pays par répertoire : publication et repli indépendants, pas de mélange ODbL / LO / CC BY
  dans un même fichier.

### B3 — Disponibilité (FR uniquement)
- Par PDC, relevé le plus récent. Horodatage sans fuseau = Europe/Paris ; > 5 min dans le futur
  = invalide ; plus vieux que **3 h** au moment de la génération = ignoré.
- Statut d'un PDC : `hors_service` → hors service ; sinon `occupe`/`reserve` → occupé ;
  `libre` → libre ; sinon inconnu.
- `av = { f, o, x, u, t }` (libre, occupé, hors service, inconnu, `t` = relevé **le plus ancien**
  retenu, ISO UTC) seulement si au moins un PDC de la station a un relevé retenu ; sinon pas
  d'`av` → l'app affiche « disponibilité non publiée ».
- Fréquence = celle du robot (~2 h). L'app affiche l'âge du relevé ; au-delà de 6 h elle le
  signale comme ancien. Aucun appel temps réel côté client.

### B4 — Prix (FR uniquement ; jamais estimé)
Liste blanche, tout le reste = « prix non publié par l'opérateur » :
- texte avec **un seul nombre**, une devise explicite (`€`, `eur`, `euro(s)`, `cts`, `c€`,
  `centimes`) et une unité `/kWh` ou `/min`, éventuellement précédé d'un libellé court
  (`HPC`, `Charge rapide :`) ou suivi de `TTC` / `pour les non-abonnés` ;
- JSON structuré `{"fixedPrice":0,"energyPrice":x,"matrix":[],"hasDynamicTarif":false,…}` :
  **rejeté** (HT/TTC non précisé) ;
- rejetés : `HT`, URL, `Payant`, `TRUE`, nombre sans devise (`0.39`, `0,38 /kWh`), plusieurs
  montants (`2€ + 0.72€/kWh`, grilles horaires), texte générique.
- Bornes : 0,10–1,20 €/kWh ; 0,02–1,50 €/min.
- Tous les PDC rapides tarifés d'une station doivent donner le même prix, sinon rejet.
- Date = `date_maj` la plus récente des PDC concernés ; prix ignoré si `date_maj` a plus de
  **365 jours**. Source affichée : « déclaré par l'opérateur — base nationale IRVE ».
- Tesla (FR et ES) : jamais de prix, « prix dans l'appli Tesla ».
- ES et PT : « prix non publié par l'opérateur » (rien dans les flux ouverts retenus).
- `gratuit=true` n'est pas affiché comme prix (champ peu fiable, non vérifié).

### B5 — Robot : ne jamais bloquer les carburants
- Script `scripts/process-ev.mjs`, après les étapes carburants, `continue-on-error: true`, dans
  `update-data.yml` **et** `deploy.yml` (sinon un push publierait un site sans bornes).
- Par pays : produire → valider → remplacer le répertoire atomiquement ; en cas d'échec,
  récupérer la publication en ligne du pays (`ev/{CC}/index.json` + tuiles) ; si elle n'existe
  pas, le pays est absent (statut `missing`). Toujours exit 0, annotation `::warning::`.
- Garde-fous par pays : plancher (FR 6 000, ES 3 000, PT 600 stations), ±40 % du précédent
  publié, ids uniques, tuile ≤ 600 Ko (sinon avertissement).
- Échéance par pays : FR 12 min, ES 8 min, PT 6 min. PT réutilise la publication en ligne si elle
  a < 20 h.
- `--check-sources` signale les pays bornes en échec en avertissement seulement.

### B6 — App
- Couche désactivée par défaut ; état et filtres persistés (`localStorage`) comme les autres
  filtres. Aucun téléchargement bornes tant que la couche est éteinte ; le code de la couche est
  chargé à la demande (`React.lazy`).
- Bornes dans le rayon de recherche courant (comme les carburants), cluster **séparé** du cluster
  carburants.
- Filtres : réseau Tous / Tesla / Autres ; puissance ≥ 50, ≥ 150, ≥ 250 kW.
- Fiche borne : nom, opérateur, adresse, distance, puissance max, nb de points, prises,
  horaires, accès, disponibilité (ou « non publiée »), prix (ou message B4), source + licence,
  itinéraire.
- Attributions : sur la carte quand la couche est active, et dans Réglages › Sources.
- Tous les textes via `src/i18n/messages.ts` (4 locales).

## Commandes

```
cd apps/web
npm test && npm run lint && npm run build
FUEL_DATA_DIR=/tmp/x FUEL_LIVE_BASE_URL= node scripts/process-ev.mjs   # local, sans repli en ligne
```
Variables : celles du pipeline (`FUEL_DATA_DIR`, `FUEL_PIPELINE_DIR`, `FUEL_LIVE_BASE_URL`) +
`EV_COUNTRIES` (ex. `FR,ES`, défaut les trois).

## Limites
- Toujours : tests verts avant commit, aucune donnée générée commitée (`public/data/ev/` ignoré).
- Jamais : toucher `apps/android`, pousser, appeler l'API GitHub, nouvelle dépendance.

## Critères de succès
1. `npm test`, `npm run lint`, `npm run build` verts.
2. Tests : parseur CSV (guillemets, retours ligne), tarifs (positifs et négatifs réels), fuseau
   Paris, regroupement / doublons, W→kW, DATEX ES, OSM PT, repli « dernier publié », panne
   d'une source sans exception.
3. Run local réel des trois pays : volumes et parts (disponibilité, prix) lus dans
   `ev/meta.json`.
4. Captures 375 et 1280 : carte avec bornes, fiche Tesla, fiche avec prix, fiche sans prix.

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
  Le XLS du Geoportal n'est **pas** intégré (voir H6). *Remplacé par le lot 3 : XLS intégré en 3e position.*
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
- H6 ~~XLS Geoportal non intégré~~ — **caduque** : le run CI 48428812940 a relevé `d0cf11e0` (BIFF),
  Angelo a validé la dépendance ; voir lot 3.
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

- H1 Version dédoublonnée du PAN plutôt que le fichier data.gouv (même base, meilleure qualité).
- H2 Horodatage sans fuseau = heure de Paris (preuve : valeurs « futures » sinon).
- H3 Seuil de fraîcheur 3 h à la génération, 6 h d'affichage « ancien » côté app.
- H4 Prix sans mention de taxe = TTC (affichage consommateur obligatoire en France) ; prix « HT »
  rejeté plutôt que converti.
- H5 Bornes limitées au rayon de recherche, comme les carburants (pas de chargement au
  déplacement de la carte).
- H6 Téléchargement complet du statique FR à chaque run (~130 Mo, CDN) : simple, dette notée.

## v2 — retouches PR #47 (portes SPEC et PLAN validées d'avance par Angelo)

Remplace B5 (robot) et complète B6 (app). Le reste de la spec est inchangé.

### B7 — Robot bornes séparé des carburants
- Workflow dédié `update-ev.yml` ; les workflows carburants ne lancent plus `process-ev.mjs`
  (plafond du job carburants revenu à 90 min).
- Liste statique (FR IRVE statique + dynamique, ES DATEX II, PT OSM) **une fois par jour** à
  heure creuse, et à la demande (`workflow_dispatch`, input `mode`).
- Disponibilité FR **toutes les ~2 h** (`--mode=availability`) : ne télécharge que l'IRVE dynamique
  (~10 Mo), recalcule `av` de toutes les stations FR à partir des fichiers publiés et de
  `ev/FR/points.json` (station → points de charge, non lu par l'app). Une station sans relevé
  récent perd son `av`. `lastUpdate` reste la date du statique.
- Auto-réparation : correspondance absente ou statique de plus de 26 h → statique complet.
- Pages publie un site complet : le job `deploy` du workflow bornes repart du **dernier artefact
  Pages** (site tel que publié, carburants compris), remplace `data/ev`, contrôle la publication
  carburants (`checkPublication`) puis déploie. Pas de base trouvée → pas de déploiement.
- Les workflows carburants reportent `data/ev` depuis ce même artefact (repli : miroir du site en
  ligne), sinon un déploiement carburants effacerait la couche.
- Concurrence : verrou `pages` au niveau des jobs qui déploient (les runs sautés par la fraîcheur
  n'entrent plus dans la file) ; verrou `ev-data` sur le workflow bornes (jamais deux productions
  bornes en même temps). Aucune donnée bornes commitée (tuiles FR réécrites toutes les 2 h).
- Échec d'une source ou du dynamique : rien n'est déployé ou les anciens fichiers du pays sont
  gardés ; jamais d'effet sur les carburants.

### B8 — Filtres v2 (section Bornes des Filtres)
- Opérateur : liste des enseignes présentes dans le rayon, triée par nombre de stations, choix
  multiple ; noms normalisés (casse, accents, variantes connues : Tesla, Ionity, Electra, Fastned,
  TotalEnergies, Allego, Izivia, Engie Vianeo, Power Dot, Lidl, Leclerc, Iberdrola, Endesa,
  Zunder, Wenea, Repsol, Galp, EDP, Prio…). Une enseigne choisie mais absente du rayon reste
  affichée pour pouvoir la retirer.
- « Libre maintenant » : au moins un point libre dans un relevé de moins de 3 h au moment de
  l'affichage ; les stations sans disponibilité publiée sont masquées (texte d'aide). Désactivé et
  expliqué quand aucune station du rayon ne publie sa disponibilité, ou quand tous les relevés du
  rayon ont plus de 3 h (robot en retard ou en échec : message distinct).
- Prises : CCS, CHAdeMO, Type 2 ; une station passe si elle a au moins une prise choisie.

### B9 — Mobile et superposition
- La bascule « ⚡ » est la première puce de la rangée mobile (visible sans défiler à 375 px).
- Priorité claire : épingles carburants au-dessus ; épingles bornes dans un pane Leaflet inférieur,
  en « drapeau » décalé en haut à droite du point réel (point visible), pour rester lisibles à côté
  d'une station carburant au même endroit.

---

# Lot 3 (10/12/2026) : Espagne, fichier officiel Excel du Géoportail en 3e source

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026 (mode headless, Kaizen en une
> passe, commits autorisés ; push, `gh` et merge réservés à Hermes). Remplace H6 et R7.7.

## Constat

- Run CI 48428812940 (09/12/2026) : `energia.serviciosmin.gob.es` `000` (45 s), `sedeaplicaciones`
  `503`, `geoportalgasolineras.es/resources/files/preciosEESS_es.xls` **200, 7 885 312 octets,
  `d0cf11e0a1b11ae1`** (XLS BIFF8 dans un conteneur OLE2), CSV tiers 200 (activé par Angelo via
  `vars.FUEL_ES_THIRD_PARTY=1`). Publication en ligne ES du 10/12 : `preciosgasolina.es`, 11 359 stations.
- Le Géoportail répond `503` depuis le NAS (site entier). Structure étudiée sur la copie Wayback
  du 02/09/2026 (`web.archive.org/web/20260902033930id_/…`, 7 813 632 octets, même signature) et
  comparée au JSON REST archivé du 03/09/2026 13:06 (11 475 stations, `IDEESS`).

## Structure du fichier (vérifiée)

```
 ligne 1   Fecha:        | 02/09/2026 05:00          (heure de Madrid, fusion B1:AN1)
 ligne 2   Descripción:  | « généré une fois par heure, écrase le précédent »
 ligne 3   Siglas:       | Margen D/I/N, Tipo venta P, Rem. OM/dm, Tipo servicio P/A/D
 ligne 4   en-tête : Provincia, Municipio, Localidad, Código postal, Dirección, Margen,
           Longitud, Latitud, Toma de datos, 26 colonnes « Precio … » (+ % bioalcohol,
           % éster metílico), Rótulo, Tipo venta, Rem., Horario, Tipo servicio
 ligne 5+  une station par ligne ; 11 459 lignes, toutes « P » ; cellules TEXTE uniquement
           (« 1,649 », « -1,539167 », « 02250 ») ; en-têtes avec tabulations finales et
           doubles espaces (« Precio  amoniaco\t »)
```

- **Aucun identifiant de station** (pas d'`IDEESS`), pas d'`IDProvincia` (nom de province seul).
- `Fecha` = heure de Madrid : fichier archivé à 03:39:30 UTC (05:39 Madrid) daté 05:00 ; lu en UTC
  il serait dans le futur.
- Coordonnées identiques au REST à 6 décimales (mêmes chaînes) ; adresses, rótulo, horaires identiques.

## Exigences

- R8.1 Chaîne ES : `energia` → `sedeaplicaciones` → **XLS Géoportail (officiel)** → CSV tiers
  (désactivable, inchangé). `feed = { id: "geoportalgasolineras.es", official: true }`.
- R8.2 Conversion vers la forme MINETUR puis **le même `buildSpainGroups`** : mêmes filtres (vente
  restreinte, fenêtre de coordonnées, prix plausibles), autoroutes, 24 h, marques, six carburants.
  Province : table nom → code INE (52/52 vérifiés contre le REST), repli sur les 2 premiers chiffres
  du code postal (0 écart sur 11 475 lignes REST), sinon ligne écartée et comptée.
- R8.3 Identifiants : rapprochés de la **dernière publication ES** (site en ligne, repli sur les
  fichiers ES du checkout avec avertissement, sinon refus de la source) :
  1. position : la seule station de référence à ≤ 2 m (l'arrondi à 5 décimales du CSV ≈ 0,6 m) ;
     plusieurs (deux stations sur un site) → même code postal + adresse, sinon même marque ;
  2. sinon code postal + adresse, uniques des deux côtés, à ≤ 500 m ;
  3. injectif : un id revendiqué par plusieurs lignes va à la seule de même adresse/marque, sinon à
     aucune. Seules les lignes publiables (vente publique, ≥ 1 des six prix) sont rapprochées.
  Une ligne non identifiée est écartée (`badId`), **jamais d'id inventé**.
- R8.4 Garde-fous : ceux de la chaîne (≥ 5 000 stations, `Fecha` ≤ 6 h et pas > 15 min dans le
  futur, `Fecha` absente = refus explicite) + **≤ 5 % de stations publiables sans id**, sinon refus.
  Contrôle de signature OLE2 avant toute lecture (une page HTML servie en 200 serait sinon lue
  comme un tableur par SheetJS) ; xlsx refusé (format non observé : mise en page à revérifier).
- R8.5 Budgets : 5 + 3 + 3 + 2 = 13 min dans une échéance ES portée à 14 min (pire cas du job
  ≈ 78 min < 90). La référence n'est chargée qu'après un fichier lu avec succès.
- R8.6 Dépendance : SheetJS Community Edition `xlsx` 0.20.3 (dernière version listée par
  `cdn.sheetjs.com/xlsx.lst` le 10/12/2026, distribution officielle, **Apache-2.0** d'après son
  `package.json` et la page du CDN, aucune dépendance transitive). La 0.18.5 publiée sur npm est
  vulnérable : GitHub Advisories donne CVE-2023-30533 `< 0.19.3` et CVE-2024-22363 `< 0.20.2`
  (tous deux « high ») ; la 0.20.3 est hors de ces plages. `devDependency`, chargée par
  `import()` dans le seul chemin XLS ; règle ESLint `no-restricted-imports` sur `src/` ; `dist/`
  vérifié sans SheetJS.
- R8.7 Diagnostic : l'étape reste, derrière l'entrée manuelle `diagnose_es` (défaut `false`).

## Mesures (XLS du 02/09/2026, local)

| Référence d'ids | Stations publiables identifiées | Sans id | Écart |
|---|---|---|---|
| REST du 03/09 (32 h plus tard) | 11 268 | 18 (0,16 %) | même modèle : 0 écart d'autoroute ou de province, 304 jeux de carburants différents (32 h d'écart) |
| Publication en ligne (CSV tiers du 09/12, 3 mois) | 11 131 | 155 (1,37 %) | garde-fous de publication OK |

Sur les 11 121 stations identifiées par les deux références : **11 121 ids identiques, 0 désaccord**.
Lecture + rapprochement : ~2,5 s.

## Hypothèses et décisions (headless)

- H10 Tarball SheetJS **vendorisé** (`apps/web/vendor/xlsx-0.20.3.tgz`, 2,4 Mo, sha512 identique au
  CDN) plutôt que l'URL du CDN : `npm ci` tourne dans 4 workflows ; une panne de `cdn.sheetjs.com`
  bloquerait aussi FR, PT et le déploiement. Coût : 2,4 Mo dans l'historique git ; une mise à jour
  = remplacer le fichier. Réversible : `npm i -D https://cdn.sheetjs.com/xlsx-<v>/xlsx-<v>.tgz`.
- H11 « Toma de datos » (date de relevé par station) n'est pas utilisée : le flux REST ne la porte
  pas, même modèle = prix datés par `Fecha`.
- H12 SheetJS : avis de sécurité publiés sur son CDN ; date de la 0.20.3 et rythme des versions
  **non vérifiés**. Alternatives BIFF8 en JS non évaluées (hypothèse non vérifiée : `exceljs` ne lit
  que le `.xlsx`).

## Dette signalée (non traitée)

- **Auto-référence** : tant que l'API REST est en panne, chaque publication XLS sert de référence
  à la suivante. Une station ouverte depuis la dernière publication REST/CSV n'apparaît pas ;
  une station qui disparaît une fois (sans prix ce jour-là) ne revient pas. Érosion lente
  (0,16 % de stations sans id entre deux instantanés à 32 h d'écart), invisible pour le garde-fou ±20 % ; le garde-fou
  5 % ne voit que l'écart d'un run. Parade possible : table d'ids persistante (union des
  publications), à décider si la panne REST dure.
- Le CSV tiers, s'il est activé, n'est plus atteint que si le XLS échoue aussi.

## Vérifier en CI (Hermes)

1. `gh workflow run update-data.yml` (`es_third_party=false`, `diagnose_es=true` une fois).
2. Log « Generate fuel data (Spain & Portugal) » : ligne `geoportalgasolineras.es: … bytes, Fecha …,
   ids from the live publication {…}` — `matched`, `unmatched`, `conflicts`.
3. `meta.json` : `countries.ES.feed = { id: "geoportalgasolineras.es", official: true }`, `status: ok`,
   `lastUpdate` = `Fecha` convertie en UTC.
4. Si le XLS passe : repasser `vars.FUEL_ES_THIRD_PARTY` à vide (le tiers redevient inutile).

## v3 — mode Bornes et vraies épingles (10/12/2026)

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026 (mode headless, une passe, sans
> question). Périmètre : `apps/web/src` uniquement, plus de nouveaux fichiers de test dans
> `scripts/test/`. Aucun fichier existant de `scripts/` n'est modifié (une autre session y travaille).

Retour d'Angelo (10/12, mot pour mot) : « Quand j'affiche les bornes, les pins des stations avec
leur prix restent. D'ailleurs pourquoi ce ne sont pas des pins comme les stations, les bornes ? »

Remplace B9 (superposition en « drapeau ») ; B6/B8 inchangés sur le fond.

### B10 — Mode exclusif « Carburants | Bornes »
- La carte a un **mode** : `fuel` (défaut) ou `ev`. En mode Bornes, aucune épingle ni cluster
  carburant (donc aucun prix) ; en mode Carburants, aucune épingle borne. Jamais les deux.
- Bascule visible : segment « ⛽ Carburants | ⚡ Bornes » (icônes Material `local_gas_station` /
  `bolt`) en tête de la rangée de puces mobile (visible sans défiler à 375 px), en tête des
  contrôles de la barre latérale desktop, et en tête des Filtres.
- Mémorisé dans la préférence existante `fuelradar-ev-v1` : le champ `enabled` devient le mode
  (`true` = Bornes). Pas de migration : un utilisateur qui avait la couche allumée rouvre en mode
  Bornes (cohérent avec son dernier choix ; la bascule est en tête de carte).
- Liste et compteurs suivent le mode : barre latérale, feuille mobile et pilule « Voir N bornes »
  listent les bornes de la zone visible, **triées par distance** (pas de tri prix en mode Bornes).
  Clic sur une ligne → fiche borne + carte centrée.
- Filtres : en mode Bornes, sections carburant, tri, 24/7 et enseignes masquées ; en mode
  Carburants, section bornes masquée. Le rayon est commun. « Réinitialiser » remet les filtres à
  zéro **sans changer de mode**.
- Puces mobiles en mode Bornes : puissance (≥ 50/150/250 kW) à la place des carburants, rayon ;
  « Partager la zone » (lien carburant) n'est proposé qu'en mode Carburants.
- Arrivée depuis Favoris / détail d'une station (focus station carburant) → mode Carburants forcé,
  sinon la station demandée serait invisible.
- Toasts : « chargement des stations » et « aucune station pour ce carburant » en mode Carburants
  seulement ; « chargement des bornes » / « aucune borne… » en mode Bornes.

### B11 — Épingles bornes au design des épingles stations
- Même silhouette que l'épingle station : disque 38 px bordé de blanc 2 px, ombre identique,
  badge sous le disque, ancre au centre du disque (icône 64 × 64, ancre 32/19), mêmes classes
  `fuel-pin` / `fuel-pin-selected` (agrandissement + pulsation à la sélection), même cluster
  (rayon 50 px, plus de regroupement à partir du zoom 15), focus clavier Leaflet (Tab, Entrée
  ouvre la fiche) avec un nom accessible (nom, puissance, disponibilité).
- Disque : icône ⚡ blanche sur la couleur du réseau — Tesla `#e31937`, autres `#0f766e` (teal
  déjà utilisé pour la couche). Badge : « 250 kW » (puissance max arrondie).
- Pastille de disponibilité, seulement si un relevé est publié **et récent** (< 3 h, même règle
  que « libre maintenant ») : « N libres » (vert) si au moins un point libre, « complet » (gris)
  si aucun libre et au moins un occupé. Tous les points hors service ou inconnus → pas de
  pastille (la fiche détaille) : « complet » serait faux.
- Contrastes (WCAG, vérifiés par test) : texte des badges ≥ 4,5:1, icône sur disque ≥ 3:1.
- Cluster : disque 40 px avec le **nombre de bornes**, badge « ⚡ max kW » du groupe (pendant du
  prix mini des clusters carburants).
- La fiche (`EvStationCard`) prend la même couleur réseau que l'épingle.

### Critères v3
1. Tests `node --test` : bascule et persistance du mode, groupes de filtres par mode, HTML des
   épingles (kW, pastilles, récence, Tesla vs autres, échappement), cluster, contrastes.
2. `npm run lint && npm test && npm run build` verts.
3. Captures 375 et 1280 `v3-*` (mode carburants, mode bornes, épingle Tesla, épingle « N libres »,
   cluster), avec assertions Playwright : 0 épingle carburant en mode Bornes et inversement,
   Tab + Entrée sur une épingle ouvre la fiche.

## v4 — retouches PR #49 : logos de réseaux, disponibilité hors épingle (10/12/2026)

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026 (headless, une passe). Périmètre :
> `apps/web/src` et nouveaux tests dans `scripts/test/`. Remplace dans B11 la pastille et la
> couleur Tesla/autres ; le reste de v3 (mode exclusif) est inchangé.

### B12 — Disponibilité dans la fiche seulement
- Plus de pastille « N libres » / « complet » sur l'épingle ni dans la liste, quel que soit l'âge du
  relevé. La disponibilité reste dans la fiche borne (clic), inchangée. L'épingle garde la puissance
  (badge « ⚡ 250 kW » ; l'éclair dit « borne » quel que soit le logo).

### B13 — Logos de réseaux, comme les stations carburant
- Même disque que l'épingle carburant, désormais **partagé** (`lib/pinDisc.ts`) : couche blanche
  avec le favicon du domaine officiel (service favicon déjà utilisé, `faviconUrl`), monogramme sur
  la couleur de marque dessous, révélé si le logo ne charge pas.
- Table réseau → domaine + couleur (`lib/evBrands.ts`, clé = réseau normalisé de `evNetworks.ts`),
  couvrant tous les réseaux connus du filtre + Bump. Domaine retenu seulement si la page d'accueil
  nomme le réseau et si le favicon renvoyé est une vraie icône (≥ 32 px ou JPEG), vérifié le
  10/12/2026. Écartés (monogramme seul) : Avia Volt, SDEC Énergie, Sowatt (`sowatt.com` à vendre),
  bp pulse et Eranovum (pages parking), Plenoil, Iberdrola et Intermarché (icône 16 px). Piège :
  `vianeo.com` n'est pas Engie Vianeo (`engie-vianeo.com`). *Révisé par B14 pour Iberdrola.*
- Lettre du monogramme blanche ou noire selon la couleur (≥ 4,5:1, testé). Couleurs de marque
  approximatives (non vérifiées auprès des chartes).
- Opérateur inconnu (absent de la table, vide, numéro, adresse) → ⚡ blanc sur teal, jamais une
  lettre. Tesla = Tesla quel que soit le champ opérateur.
- Tesla lisible sans la couleur : logo (forme « T »), monogramme « T » en repli, « Tesla » dans le
  nom accessible de l'épingle, la liste et la fiche.
- Même logo dans la liste (`EvListItem`) et l'en-tête de la fiche (`EvStationCard`) via
  `LogoAvatar` (commun avec `BrandAvatar`).

### B14 — Couverture des 3 pays (précision d'Angelo, 10/12/2026)
- Les logos couvrent FR, ES et PT. Mesure sur les fichiers publiés `data/ev` (part des stations dont
  le réseau a un logo), avant → après :

  | Pays | Stations | Avec logo (avant) | Avec logo (après) |
  |------|---------:|------------------:|------------------:|
  | FR   | 11 682   | 7 878 (67,4 %)    | 7 878 (67,4 %)    |
  | ES   |  5 342   | 3 063 (57,3 %)    | 4 640 (86,9 %)    |
  | PT   |  2 406   | 1 895 (78,8 %)    | 2 140 (88,9 %)    |
  | Tous | 19 430   | 12 836 (66,1 %)   | 14 658 (75,4 %)   |

- Ajouts avec logo : Iberdrola (`iberdrola.es`), Iberdrola | bp pulse (coentreprise, « CHARGING
  TOGETHER SL », `iberdrola-bppulse.es`, réseau distinct de ses deux parents), Helexia, BSM
  (Barcelona de Serveis Municipals), Bonpreu, Continente, Moon (`moon-power.com` ; `moon.pt` est un
  primeur), Nissan. Mobiletric en monogramme (icône = trait pâle illisible à 20 px). Variantes
  normalisées (« IBERDROLA CLIENTES S.A.U », « Helexia II »…) ; « Nissan-lez-Enserune » (commune)
  n'est pas Nissan.
- Règle de domaine affinée : icône **lisible à la taille de l'épingle** (rendue et regardée) ; une
  icône 16 px peut passer (Iberdrola), une icône 128 px peut être un piège (`eranovum.es` : domaine
  à vendre, icône du revendeur).
- Réseaux cités par Angelo, constat dans les données publiées : Ewiva absent ; Electra absent en
  ES/PT (« CHARG-ELECTRA SPAIN SL » est une autre société) ; Gestión Inteligente de Cargas présent
  (21 stations ES), sans domaine officiel trouvé → ⚡ ; Mobi.E n'apparaît jamais comme opérateur
  (reste dans la table). Sans domaine trouvé non plus : Punto Recargas, Remo, e-flow → ⚡.
- Limite du repli : le service favicon répond à un domaine sans icône par un globe générique
  (statut 404 mais image affichée, `onerror` ne se déclenche pas). Le monogramme couvre l'échec de
  chargement, pas l'absence d'icône : d'où des domaines vérifiés un par un (risque de dérive dans
  le temps).

### Critères v4
1. Tests : table complète et sans clé orpheline, domaines et pièges, variantes d'opérateur, Tesla,
   inconnu → ⚡, contrastes des monogrammes, absence de disponibilité sur l'épingle, disque partagé
   identique à l'ancien disque carburant ; réseaux ES/PT cités → logo, coentreprise distincte.
2. Lint, tests, build verts ; captures `v4-*` 375/1280 (mode bornes, zoom logos, cluster, fiche),
   regardées ; planche `v4-reseaux` avec les réseaux ES/PT.

## v5 — Plus de prix fiables sur les bornes (10/12/2026)

> Portes SPEC et PLAN validées d'avance par Angelo le 10/12/2026 (Kaizen headless, une passe, pas
> de question). Périmètre : `apps/web` (scripts bornes, fiche borne, i18n). Pas de compte ni de jeton
> nouveau (Mobi.E avec inscription exclu par Angelo). Remplace B4 là où il diffère.

Règle intangible (inchangée) : jamais de prix estimé ou deviné. Un prix n'est affiché que s'il est
non ambigu, avec sa source et sa date ; sinon « prix non publié ». Tesla : « prix dans l'appli Tesla ».

### Mesure (fichier IRVE dédoublonné du PAN téléchargé le 10/12/2026, 130 Mo)

11 682 stations rapides FR, 47 564 PDC rapides, **155 formulations distinctes** de `tarification`.

| Famille (PDC rapides) | PDC | Part | Verdict |
|---|---:|---:|---|
| vide | 38 845 | 81,7 % | rien à lire |
| texte générique (« Les tarifs de recharge peuvent varier… », « Grille tarifaire en ligne », « Au kWh »…) | 2 794 | 5,9 % | rejet |
| grille machine « par défaut : 0.4667€ par kwh de charge, 6.6667€ par heure… » (EASYCHARGE, Citeos) | ~1 500 | ~3,2 % | **rejet : HT non dit** |
| un montant + devise + unité (« HPC 49cts/Kwh », « 0,39€ / kWh »…) | ~1 830 | ~3,8 % | accepté (déjà) |
| URL, « Inconnu », « - », « Payant », `true`/`null` | ~1 700 | ~3,6 % | rejet |
| nombre nu (« 0.4916 », « 0.5333 », DRIVECO) | ~360 | 0,8 % | rejet |
| autres (JSON, plusieurs montants, grilles horaires, HT explicite, encodage cassé…) | ~500 | ~1 % | voir règles |

Le plafond est bas : 82 % des PDC rapides n'ont rien dans le champ.

**Pourquoi la grille machine est rejetée** : ses montants valent exactement un prix rond divisé
par 1,2 (TVA 20 %) : 0,4667 = 0,56/1,2 ; 0,41667 = 0,50/1,2 ; 0,4583 = 0,55/1,2 ;
0,3917 = 0,47/1,2 ; 6,6667 = 8/1,2 ; « prix de départ 1,66667 » = 2/1,2. Même signature pour les
nombres nus DRIVECO (0,4916 ≈ 0,59/1,2 ; 0,5333 = 0,64/1,2). Ce sont des montants HT qui ne le
disent pas : on ne les affiche pas, et on ne multiplie **jamais** par 1,2 pour « retrouver » un TTC
(0,42 € de la même famille ne suit pas le motif : la règle ne peut pas être appliquée à la famille).

### B15 — Grammaire des tarifs FR (remplace la liste blanche de B4)

Texte normalisé (minuscules, espaces réduits, virgule décimale → point, `â‚¬` → `€` : décodage
déterministe d'un UTF-8 lu en cp1252, pas une correction). Accepté seulement si **tout** le texte
se décompose en :

```
[libellé court] composante ( séparateur composante )* [TTC] [pour les non-abonnés] [.]
composante := montant devise [ttc] ( / | par ) ( kwh | min | minute | mn )     énergie ou temps
            | montant devise [ttc] ( de co[uû]t fixe | de frais )? par session [de recharge]
            | frais de (session|connexion) [:] montant devise                   frais de session
devise     := € | eur | euro(s) | cts | c€ | centime(s) | e (collé au montant ou suivi de /)
séparateur := + | et | ,
libellé    := hpc | charge rapide | recharge rapide | tarif | prix | dc  (suivi de « : » éventuel)
```

- Composantes publiées : `e` €/kWh, `m` €/min, `s` € par session. Au moins `e` ou `m` ; une même
  composante deux fois = rejet.
- Rejets (motif compté) : `ht` / « hors taxe » ; URL ; aucun montant ; montant sans devise ou sans
  unité (« 2€ + 0.72€/kWh » : le 2 € n'est pas qualifié) ; fourchette, « à partir de », « dès »,
  « selon », « abonnement » (hors « pour les non-abonnés »), « voir », « appli/app » ; conditions
  horaires (« entre 08:00 et… », « 6h et 18h ») ; stationnement / occupation / parking / « puis » /
  « après » ; « gratuit » ; groupes d'usagers (« pour les … » autre que non-abonnés) ; JSON ;
  grille machine « par défaut : » ; **montant à 4 décimales ou plus sans « TTC »** (signature d'un
  calcul HT, ex. « 0.5190 EUR ») ; texte non reconnu.
- Garde-fous de plage (au-delà = rejet `out-of-range`) : énergie 0,10–1,20 €/kWh ; temps
  0,02–1,50 €/min ; session 0,10–5,00 €. Bornes hautes : ~2× le plus haut tarif public observé ;
  basses : en dessous, c'est une erreur d'unité (« 0,45cts/KWH » = 0,0045 €).
- « TTC » absent sur un texte rédigé (« 0,39 €/kWh ») : accepté comme avant (prix affiché au
  consommateur, TTC par obligation légale) ; c'est la règle déjà en place.

### B16 — Station : paliers de puissance

- Chaque PDC rapide tarifé est analysé. Un PDC rejeté → toute la station est sans prix (inchangé).
- Tous les PDC tarifés identiques → un tarif pour la station.
- Sinon, regroupement par puissance nominale : si **chaque puissance** n'a qu'un seul tarif, la
  station publie des paliers (ex. Allego : « 150 kW : 0,49 €/kWh · 300 kW : 0,59 €/kWh »). Deux
  tarifs pour une même puissance → rejet `inconsistent`. Pas de fourchette « 0,49–0,59 ».
- Date = `date_maj` la plus récente des PDC tarifés ; > 365 jours → rejet `stale` (inchangé).
- PDC rapides **sans tarif** à une puissance qu'aucun PDC tarifé n'a (5 stations LIDL : 120 kW
  à 0,39 €, 50 kW vide) : le prix déclaré n'est pas étendu à la station → paliers étiquetés par
  puissance + `x` = puissances « prix non publié ». PDC vides à une puissance déjà tarifée (18
  stations) : inchangé (le palier de cette puissance s'affiche).
- Tesla : jamais de prix (inchangé).

### B17 — Format publié (compatibilité ancien app / nouvelles tuiles et inverse)

- Tarif simple (un palier, une seule composante `e` ou `m`) : `price: { v, u, d }` **inchangé**.
- Sinon : `tar: { d, t: [{ kw?: number[], e?, m?, s? }], x?: number[] }`, **sans** `price` → un ancien client
  affiche « prix non publié », jamais un montant partiel ni `NaN`.
- `validateEvCountry` vérifie les deux formes (unités, plages, date, palier non vide) : une tuile
  invalide fait basculer le pays sur son repli comme le reste. `evStats.withPrice` compte les deux.
- `applyAvailability` (rafraîchissement 2 h) conserve `tar` (testé).

### B18 — Fiche borne

- Une ligne par palier : « [150 kW :] 0,49 €/kWh + 0,06 €/min + 1,00 € par session ».
- Sous les montants : « Déclaré par l'opérateur le {date} (base nationale IRVE) » (source + date,
  inchangé) puis « D'autres frais (stationnement, abonnement…) peuvent s'appliquer. » (le texte
  précédent disait « connexion non incluse », faux dès qu'une session est affichée). 4 langues.

### B19 — Espagne et Portugal : aucun prix intégré (sources vérifiées le 10/12/2026)

**Espagne — pas de source ouverte sans compte avec tarifs.**
- Flux DGT/MITERD déjà utilisé (`nap.dgt.es/.../electrolineras.xml`, 200, 84 296 267 octets,
  12 182 sites) : recherche sur le fichier entier des éléments `*price*`, `*rate*`, `*tarif*`,
  `*fee*`, `*cost*`, `*currency*` → 0 (seule occurrence : `com:feedDescription`).
- Catalogue NAP DGT (`nap.dgt.es/dataset`, 37 jeux) : un seul jeu « recarga », ce même XML ;
  `datex2/v3/miterd/` ne contient que `EnergyInfrastructureTablePublication/` (pas de statut ni
  de tarif). datos.gob.es : jeux de localisation (RIPREE MITECO, CC BY 4.0, colonnes sans prix).
- Les tarifs existent dans **Mapa REVE** (MITECO / REE, modèle OCPI, `price` décrit « sin IVA »),
  mais : API externe à clé (`x-api-key` sur formulaire, 403 sans), API interne du site non ouverte,
  avis légal REE interdisant la réutilisation sans autorisation écrite. → exclu (compte + licence).

**Portugal — une source publique existe, mais son montant n'est pas le prix payé.**
- PAN IMT (`nap-portugal.imt-ip.pt`, fiche 149 : « Livre acesso », « Sem licença ») →
  `https://ev-nap.mobie.pt/integration/nap/evActualStatus` (200, `application/xml`, ~38 Mo, sans
  jeton, DATEX II `EnergyInfrastructureStatusPublication`) : par point, `pricingPolicy`
  (`pricePerDeliveryUnit` / `pricePerChargingTime` / `flatRate`) + montant dans
  `minimumDeliveryFee`, `applicableCurrency` EUR, date d'effet. Aucun élément TVA (0 occurrence).
- Ce montant est la **part OPC** (opérateur du point). Au Portugal le conducteur paie OPC + CEME
  (fournisseur) + IEC + TVA (23 % continent) — ERSE, « Tarifas e preços ». L'afficher comme « prix »
  serait faux ; l'unité n'est en plus que déduite du nom de politique, et le montant rangé dans un
  champ « frais minimum ». → **non intégré** (règle intangible), Mobi.E à inscription exclu par Angelo.
- Piste notée, hors périmètre : le flux statique du même PAN (`evChargingInfra`, ~184 Mo, 8 947
  sites) pourrait remplacer OSM pour les stations PT (officiel, ids Mobi.E) ; licence non explicite.

### Résultats mesurés (fichier IRVE du 10/12/2026, `now` = 10/12/2026 12:00 UTC)

| Pays | Stations | Avec prix avant | Avec prix après | Hors Tesla avant → après |
|---|---:|---:|---:|---:|
| FR | 11 682 | 343 (2,94 %) | 431 (3,69 %) | 343 → 431 / 11 392 (3,01 → 3,78 %) |
| ES | 5 342 (publication en ligne) | 0 | 0 | — |
| PT | 2 406 (publication en ligne) | 0 | 0 | — |

- +88 stations FR = paliers Allego (150 kW : 0,49 ; 300 kW : 0,59 €/kWh). Composantes, « e » et
  encodage cassé : grammaire prête mais 0 station aujourd'hui (QoWatt, Milence, EKLEO, MODULO
  déclarés en 2022–2025, > 365 jours).
- Stations FR avec tarif déclaré mais sans prix : 2 660 = 2 414 rejets (texte générique 1 437,
  grille machine HT non dit 667, URL 160, 4 décimales sans TTC 84, non reconnu 36, conditions 17,
  HT 8, JSON 4, plage 1) + 245 périmés + 1 incohérent.
- Échantillon relu à la main (graine 20261210, hors Tesla) : 30 acceptées / 30 rejetées, 0 faux
  positif, 0 rejet contraire aux règles. Limite : les 30 acceptées ne couvrent que 6 formulations
  (LIDL, Allego 49/59, e-motum, SOWATT, Eiffage, MG) ; les 37 formulations acceptées sont toutes
  figées par le test du corpus. 5 stations LIDL passent en `tar` avec `x` (relu après coup : le
  prix 120 kW s'affichait sans libellé sur une station dont les 50 kW ne déclarent rien).
- Captures `v5-fiche-{paliers,paliers-multi,partielle,simple}-{375,1280}` (8, regardées).

### Décisions headless (réversibles)
- H13 Les montants « TTC » absents d'un texte rédigé restent acceptés (règle B4 existante) ; les
  formats machine ne le sont pas (signature HT mesurée).
- H14 La règle 365 jours n'est pas assouplie, bien qu'elle bloque les gains de la grammaire.
- H15 Les tuiles locales v5 et les captures ont été produites avec les fonctions du robot sur le
  fichier téléchargé (lancement de `process-ev.mjs` avec variables d'environnement non autorisé
  dans cette session) : le run CI réel reste à observer (Hermes).

### Critères v5
1. Corpus de régression : les 155 formulations réelles du 10/12/2026 avec leur verdict attendu
   (fixture JSON), + extrait CSV réel (station Allego à paliers, composantes, `E`, encodage cassé,
   rejets machine) ; station synthétique « même puissance, deux prix » rejetée.
2. Part de stations FR avec prix avant/après sur le même fichier ; échantillon de 30 stations
   acceptées et 30 rejetées (graine documentée) relu à la main.
3. Lint, tests, build verts ; captures `v5-*` 375/1280 d'une fiche avec prix (FR), regardées.
