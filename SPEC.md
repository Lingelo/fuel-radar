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
