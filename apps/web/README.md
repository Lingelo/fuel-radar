# FuelRadar

PWA de comparaison des prix carburants en France, en Espagne et au Portugal, alimentée par les données ouvertes de [prix-carburants.gouv.fr](https://prix-carburants.gouv.fr), du [Ministerio para la Transición Ecológica](https://geoportalgasolineras.es) (Espagne) et de la [DGEG](https://precoscombustiveis.dgeg.gov.pt) (Portugal).

Live : <https://lingelo.github.io/fuel-radar/>

## Stack

- **React 19** + **TypeScript** + **Vite 7**
- **Tailwind CSS v4** (tokens Material 3)
- **Leaflet** + Marker Cluster (carte + pins par tier de prix)
- **vite-plugin-pwa** (installable, offline runtime caching)

## Données

Pipeline automatique lancé environ toutes les 2 h via GitHub Actions (planification deux fois par heure à des minutes creuses ; le run est sauté si la publication a moins de 100 min) :

- `npm run data:fr` télécharge l'archive instantanée du gouvernement français, parse le XML, et écrit `public/data/departments/{dept}.json` + `public/data/meta.json`. Les marques (TotalEnergies, Leclerc, etc.) sont enrichies via Overpass / OpenStreetMap.
- `npm run data:iberia` récupère les stations espagnoles (API REST du Ministerio, groupées par province → `ES-{code}.json`) et portugaises (API DGEG, groupées par district → `PT-{slug}.json`), avec des ids décalés (+100M / +200M) pour ne jamais entrer en collision avec les ids français. `npm run data` enchaîne les deux.
- `npm run history:bootstrap` génère l'historique national `public/data/history.json` et l'historique par station `public/data/history/{dept}.json`.
- `npm run history:daily` met à jour incrémentalement l'historique avec les prix du jour.
- `node scripts/finalize-meta.mjs` écrit `meta.json` (`lastUpdate` = pays le moins récent, détail dans `countries`) et vérifie la cohérence de la publication avant le build.

### Lecture des fichiers par l'app

Une seule règle pour tous les fichiers de `data/` (`src/lib/dataFile.ts`) :

| Réponse | Lecture | Ce que voit l'utilisateur |
|---|---|---|
| 200, JSON de la forme attendue | lu, gardé jusqu'au prochain rafraîchissement | les stations |
| 404, ou 200 avec la page HTML de repli | absent | zone sans station |
| tout le reste (5xx, 429, 403, réseau coupé, JSON illisible) | échec, jamais gardé en mémoire | la dernière bonne copie avec « Mise à jour impossible : derniers prix connus. », sinon « Impossible de charger les stations de cette zone. » |

« Réessayer » redemande seulement ce qui a échoué ou vient d'une copie. La copie est celle de la mémoire, sinon celle du cache du navigateur ; ses prix gardent leur date. `dept-bbox.json` et `ev/meta.json` existent toujours : leur 404 est un échec.

### Bornes de recharge rapide (≥ 50 kW)

Couche séparée, produite par son **propre workflow** ([`update-ev.yml`](../../.github/workflows/update-ev.yml)), jamais par les workflows carburants :

| Mode | Contenu | Fréquence | Téléchargé | Durée locale mesurée |
|---|---|---|---|---|
| `npm run data:ev` (`--mode=static`) | listes FR / ES / PT + disponibilité FR | 1×/jour (03:23 UTC) + manuel | ~224 Mo | 95 s |
| `npm run data:ev -- --mode=availability` | disponibilité FR seule, sur les fichiers publiés + `ev/FR/points.json` | ~toutes les heures (4 déclenchements/h aux minutes 07, 22, 37, 52 ; sauté si la disponibilité publiée a moins de 45 min) | ~10 Mo | 2 s |

Le mode disponibilité bascule en statique si l'état publié est inutilisable (pas de `points.json`, correspondance cassée, liste statique de plus de 26 h).

| Pays | Source | Licence | Source mise à jour |
|---|---|---|---|
| FR | [Base nationale des IRVE](https://transport.data.gouv.fr/datasets/base-nationale-des-points-de-recharge-pour-vehicules-electriques-en-france-irve), fichier consolidé statique + dynamique (proxy transport.data.gouv.fr) | Licence Ouverte 2.0 | statique quotidien, dynamique au rythme de chaque opérateur |
| ES | [DGT NAP — DATEX II `electrolineras.xml`](https://nap.dgt.es/datex2/v3/miterd/EnergyInfrastructureTablePublication/electrolineras.xml) (MITERD) | CC BY 4.0 | ~24 h |
| PT | OpenStreetMap via Overpass (`amenity=charging_station`) — Mobi.E n'a pas de flux ouvert | ODbL 1.0 | au plus une requête par ~20 h |

Sortie : `public/data/ev/{FR,ES,PT}/{lat}_{lng}.json` (tuiles de 1°), `public/data/ev/{CC}/index.json` (emprises des tuiles), `public/data/ev/FR/points.json` (station → points de charge, pour le mode disponibilité, jamais lu par l'app) et `public/data/ev/meta.json` (statut, volumes, source et licence par pays). Les points de charge sont regroupés par station ; clés courtes (`kw`, `n`, `c`, `h`, `acc`, `tesla`, `price`, `av`) décrites dans `scripts/lib/ev-model.mjs`.

**Publication** — Pages publie un site complet à chaque déploiement : le job `deploy` d'`update-ev.yml` repart du **dernier artefact Pages** (`scripts/ci/last-pages-site.sh`, carburants compris), remplace `data/ev`, contrôle le site (`scripts/check-site.mjs`) puis déploie. Les workflows carburants reportent `data/ev` depuis ce même artefact (`scripts/ci/carry-ev.sh`, repli : copie du site en ligne). Verrou `pages` partagé au niveau des jobs qui déploient ; artefacts Pages conservés 7 jours. Aucune donnée bornes n'est commitée.

**Dans l'app** — la carte a deux modes exclusifs, « Carburants » (défaut) et « Bornes », choisis par le segment en tête des puces, de la barre latérale et des Filtres (mémorisé). En mode Bornes, aucune épingle ni prix carburant ; liste et « Voir N bornes » triées par distance. Les épingles bornes reprennent le design des épingles stations (`src/lib/evPin.ts`) : disque ⚡ rouge Tesla / teal autres, badge kW (la disponibilité est sur la fiche, pas sur l'épingle) ; le cluster affiche le nombre de bornes et la meilleure puissance.

Règles :
- **Disponibilité** (FR uniquement, seul pays qui la publie) : dernier relevé par point, ignoré par le robot au-delà de 3 h. Dans l'app, **une seule règle** (`src/lib/evFreeNow.ts`, `EV_AVAILABILITY_FRESH_MS` = 4 h = coupure du robot + intervalle nominal d'1 h) pour le filtre « libre maintenant », son état et la fiche : au-delà, la fiche dit « Disponibilité d'il y a N h, peut avoir changé » et ne présente pas les compteurs comme actuels. Sinon « disponibilité non publiée ».
- **Réseau et doublons** (`src/lib/evNetworks.ts`, `src/lib/evDedupe.ts`) : réseau lu dans l'opérateur puis dans le nom (hors enseignes hôtes). Les enregistrements d'un même site (même réseau, ≤ 150 m, pas de sens contraire ni d'itinéraire inversé, pas d'aire poids lourds avec une aire voitures, noms compatibles ou ≤ 20 m, prix compatibles) sont fusionnés dans l'app, ids eMI3 de la source FR seulement (ES : une entrée par borne ; PT : objets OSM). Points additionnés dans une même famille d'ids quand chaque id porte un point, que les puissances diffèrent ou que les bornes d'un même opérateur ont des noms distincts ; sinon le plus grand enregistrement (mêmes points publiés deux fois : Ionity `FRIONE`/`FRIOYP`, Zunder `ESZUNP`/`FRZUNP`). Les tuiles ne sont pas modifiées.
- **Prix** (FR uniquement) : publié seulement s'il est un nombre unique en €/kWh ou €/min, plausible, identique sur toute la station et déclaré depuis moins d'un an ; jamais pour Tesla (« prix dans l'appli Tesla »). Sinon « prix non publié par l'opérateur ». Aucun prix estimé.
- **Fiabilité** : plancher de stations par pays (FR 6000, ES 3000, PT 600), ±40 % par rapport à la publication précédente, coordonnées dans le pays, ids uniques. Une source en panne ou rejetée garde ses derniers fichiers (repli en ligne puis local) ; le script sort toujours en 0 et ne déploie rien si rien de neuf n'est produit. Les carburants ne dépendent jamais de la couche bornes. `meta.json` carburants n'est pas modifié.

La couche est désactivée par défaut et chargée à la demande (chunks `EvLayer` / `EvStationCard`) ; seules les tuiles autour de la position sont téléchargées.

### Fiabilité

Chaque pays est validé puis publié seul (`scripts/lib/publish.mjs`) : plancher et fourchette ±20 % du nombre de stations par rapport à la publication précédente, aucun département, province ou district officiel publié perdu, prix plausibles, pas de doublon d'id. Un pays dont la source est en panne ou rejetée garde **ses derniers fichiers publiés** (récupérés sur le site en ligne) ; les autres pays sont mis à jour. `finalize-meta.mjs --check-sources` le signale en avertissement, et le run ne finit en rouge que si ses données publiées dépassent 48 h. Un refus que `accept_count_change` lèverait donne la commande à lancer. En Espagne, une station absente du classeur de secours garde son ancien prix, avec l'heure réelle de son relevé (`d` en instant ISO au lieu du jour), sept jours au plus (détail : section « Quand une source est en panne » du [README racine](../../README.md)). Les marques OSM sont optionnelles : en cas d'échec, `brands-cache.json` est réutilisé.

Variables utiles en local (pour ne pas écraser les fichiers suivis par git) : `FUEL_DATA_DIR`, `FUEL_PIPELINE_DIR`, `FUEL_BRANDS_CACHE`, `FUEL_LIVE_BASE_URL` (vide = pas de repli en ligne).

## Commandes

```sh
npm install
npm run dev            # dev server
npm run build          # build prod (TS check + vite build + PWA)
npm run data           # rafraîchit les prix (France + Espagne + Portugal)
npm run data:ev        # bornes FR/ES/PT, listes complètes (≈ 224 Mo) ; -- --mode=availability : disponibilité FR seule (≈ 10 Mo)
npm run history:daily  # ajoute les prix du jour à l'historique
npm run lint
npm test               # tests du pipeline de données (node --test, fixtures réelles)
```

## Déploiement

Push sur `main` → GitHub Actions :
1. `process-data.mjs` (prix instantanés France)
2. `process-data-iberia.mjs` (prix Espagne + Portugal)
3. `generate-history.mjs --bootstrap` (historique, fusionné dans l'historique publié)
4. `scripts/ci/carry-ev.sh` (report de la couche bornes depuis le dernier artefact Pages, optionnel)
5. `finalize-meta.mjs` (`meta.json` + contrôle de cohérence)
6. `vite build`
7. `actions/deploy-pages` vers GitHub Pages

Les bornes ont leur propre workflow, `update-ev.yml` (voir « Bornes de recharge rapide »).

`vite.config.ts` configure `base: '/fuel-radar/'` pour le sous-chemin Pages.

## Écrans

- **Carte** — Leaflet + pins colorés par tier de prix (vert→rouge), cluster, panneau latéral desktop / bottom sheet mobile, recherche d'adresse via `api-adresse.data.gouv.fr` (France) + `photon.komoot.io` (Espagne / Portugal). Couche « Bornes » optionnelle (bascule dans la barre latérale ou la puce ⚡, première de la rangée mobile ; filtres dans Filtres : réseau Tesla/autres, puissance 50/150/250 kW, opérateur — noms normalisés par `src/lib/evNetworks.ts` —, type de prise, « libre maintenant » là où la disponibilité est publiée et date de moins de 4 h, règles dans `src/lib/evFreeNow.ts`) : épingles « drapeau » colorées par puissance, sous les épingles carburants, fiche avec prises, horaires, accès, disponibilité et prix datés.
- **Stations** — liste triable par prix/distance, chips de carburant, badge « Le moins cher ».
- **Détail** — header carte, prix par carburant avec tendance 7 j, graphe en barres, deeplink Google Maps.
- **Favoris** — persistés en `localStorage`.
- **Tendances** — moyennes journalières nationales, multi-courbes 30 j / 90 j / 1 an.
- **Réglages** — écran de démarrage, unité, avertissement données anciennes.

Les filtres (carburant, rayon, tri, marques) sont également persistés en `localStorage`.
