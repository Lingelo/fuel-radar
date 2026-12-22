# Spec : corrections après le rapport d'évaluation du 12/12/2026

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, une passe, 13/12/2026).
> Périmètre : `apps/web` (site et scripts de données) et `.github/workflows/update-ev.yml`.
> `apps/android` hors périmètre. Spec précédente archivée :
> [`docs/specs/2026-12-09-bornes-recharge-spec.md`](docs/specs/2026-12-09-bornes-recharge-spec.md)
> (ses exigences B1-B16 restent en vigueur sauf ce qui est modifié ici).

## Objectif

Corriger quatre défauts vus par un utilisateur, plus trois défauts mineurs, sans régression des
carburants ni des bornes. Succès : ce que l'appli annonce (« moins cher », « 10 km », « N
libres », logo du réseau) correspond à ce qu'elle a réellement calculé.

## Constats mesurés (13/12/2026, données en ligne)

- **C1 Antony** : la liste et le badge « Moins cher » portent sur `stations du rayon ∩ zone
  visible` (`MapScreen` › `visible`, `cheapestId`), alors que les épingles, les couleurs et la
  puce « 10 km » portent sur le rayon entier.
- **C2 Melgaço** : Photon place « Melgaço » au bourg (42,1130 ; -8,2593). La DGEG ne publie plus
  aucune station à moins de 5 km (4 carburants, recherche par coordonnées ; Cepsa Roussas et Beq,
  présentes dans l'instantané git de juillet, ont disparu de la source). Les prix frais les plus
  proches sont espagnols (Arbo 3,4 km, Valeixe 6,0 km, Pontebarxas 6,6 km, datés du 12/12) ; le
  plus proche au Portugal est Freitas Alcobaça (8,8 km, prix du 08/12 = « il y a 5 j »). À
  zoom 13 sur un mobile (≈ 14 m/px à 42° N, ~375 px utiles), la carte couvre ±2,6 km : aucune
  station dans la vue, et la liste suit la vue. Le chargement des fichiers (dept-bbox, ES-32,
  ES-36, PT-viana-do-castelo) est correct.
- **C3 Disponibilité** : à la publication, l'âge du relevé par station (`availabilityAt − av.t`)
  vaut p50 90 min, p95 172 min, max 180 min (coupure du robot à 3 h) sur 6 487 stations. Le
  filtre exige < 3 h au moment de l'affichage : il devient vide quelques minutes après chaque
  publication. La fiche affiche les compteurs quel que soit l'âge (alerte seulement après 6 h).
  Le workflow ne relance la disponibilité que si la publication a ≥ 100 min, aux minutes 13 et
  43 : ~2 h nominal, 3-4 h observé.
- **C4 Réseaux** : 3 347 stations FR sur 11 753 (28,5 %) sans réseau connu ; 41 sur 122 dans les
  10 km d'Antony. Le réseau n'est lu que dans `op` (= enseigne) : « IZIVIA FAST - McDonald's - X »
  a `op` = « 735 » ou « McDonald's - X ». Doublons : Ionity publié deux fois (ids `FRIONE…`, 1
  PDC, sans disponibilité, et `FRIOYP…`) ; « Carrefour Energies » (prix, sans disponibilité) et
  « Carrefour Energies by Allego » (disponibilité, sans prix) à 3-136 m, ce dernier classé Allego.

## Exigences

### R1 — Un seul ensemble pour la liste, le « moins cher » et le libellé de rayon
- Liste carburants, badge « Moins cher », couleurs et puce « N km » portent sur **les stations
  du rayon autour de la position recherchée** (cercle dessiné sur la carte), filtres appliqués.
  Déplacer la carte ne change plus la liste. Même règle en mode Bornes.
- « Moins cher » = prix minimal du rayon ; égalité → la plus proche.
- Logique dans un module pur testé (cas du rapport : 1,823 € hors vue doit gagner sur 1,872 €).

### R2 — Une position recherchée montre ses stations
- Après une recherche ou une géolocalisation, la carte se cadre sur la position et les stations
  les plus proches (3 au plus, du carburant choisi, dans le rayon), zoom 15 maximum, en tenant
  compte des surcouches mobiles. Une seule fois par nouvelle position (l'utilisateur garde la main).
- Rien n'est inventé pour le Portugal : la source ne publie pas de station dans le bourg.

### R3 — Une seule règle de fraîcheur de la disponibilité
- Constante unique `EV_AVAILABILITY_FRESH_MS` (4 h) utilisée par le filtre, l'état du filtre et
  la fiche, avec le même instant de référence. Invariant : coupure du robot (3 h) + intervalle
  nominal entre deux relevés (1 h).
- Au-delà : la fiche dit « Disponibilité d'il y a N h, peut avoir changé » et ne présente pas
  les compteurs comme actuels ; le filtre ignore la station.
- Workflow : quatre déclenchements par heure à des minutes creuses, run sauté si la
  disponibilité publiée a moins de 45 min → un relevé par heure nominal. Coût chiffré dans le plan.

### R4 — Réseaux identifiés et stations dédoublonnées
- Réseau d'une station = réseau connu dans `op`, sinon réseau connu dans `name`, sinon nom
  générique de `op`. Une seule fonction, utilisée par l'épingle, la liste, la fiche et le filtre.
- « Carrefour Energies (by Allego) » = Carrefour.
- Réseaux ajoutés : les plus fréquents parmi les stations FR sans réseau, domaine vérifié
  (page d'accueil qui nomme le réseau + favicon regardé), sinon monogramme sans domaine.
- Dédoublonnage côté app, après chargement des tuiles : même réseau, ≤ 150 m, pas de sens
  contradictoire (Nord/Sud/Est/Ouest) ; à ≤ 20 m le nom n'est pas exigé (Ionity `FRIONE` mal
  nommés), au-delà les noms doivent être compatibles. Fusion : survivant le plus riche
  (disponibilité, puis PDC), prix de celui qui en a un (deux prix différents → pas de fusion),
  puissance max, prises unies, PDC et compteurs additionnés, relevé le plus ancien.
- Mesure avant/après sur les tuiles FR publiées.

### R5 — Bonus
- Fiche station : couleur de chaque carburant par rapport au **même carburant** des stations
  voisines (≥ 2 références), sinon couleur neutre ; jamais entre carburants d'une station.
- Date sans heure (`YYYY-MM-DD`) : « aujourd'hui », « hier » ou la date, jamais « il y a N h ».
- Recherche : les communes dont le nom correspond exactement passent en tête, par population.

## Hors périmètre / non corrigé

- Stations portugaises absentes de la DGEG (bourg de Melgaço) : lacune de la source.
- Fraîcheur des prix PT : la DGEG ne republie un prix que lorsqu'il change (1 416 lignes sur
  2 774 datées du lundi 07/12) ; affiché tel quel.
- Dédoublonnage dans le pipeline (`points.json`, tuiles) : non, l'app suffit et le contrat des
  tuiles reste inchangé.

## Vérification

`npm run lint` (0 erreur), `npm test`, `npm run build` verts ; tests unitaires pour R1, R2
(cadrage), R3, R4 (paires réelles), R5.
