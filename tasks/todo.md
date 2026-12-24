# Todo : la source de secours espagnole n'est plus refusée à tort

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Task 1: Le contrôle porte sur les stations publiées (A1, A2, A3, R1)

**Description:** `matchStationIds` ne donne pas d'identifiant quand le code postal et l'adresse contredisent
tous deux la référence (compteur `contradicted`). `checkIdCoverage` compare `byPosition` à `reference`, avec
`MIN_COVERAGE` = 0,99 justifié par les mesures. Référence vide : refus. Retirer `MAX_UNIDENTIFIED_RATIO` et
`maxUnidentifiedRatio`. Créer `spain-coverage.test.mjs` : classeurs fabriqués, plusieurs centaines de stations
aux adresses uniques, passés à `fetchSpain`. Tests rouges d'abord.

**Acceptance criteria:**
- [x] S1 : 15 % de lignes nouvelles → accepté ; aucune n'est publiée, tous les identifiants viennent de la référence
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs`
- [x] S2, S3 : 10 % de perdues, 98 %, décalée de 11 m avec adresses intactes, coordonnées glissées d'une ligne, référence vide → refusés avec les nombres ; 99 % → accepté
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs`
- [x] A8 : seuls les tests listés changent ; plus aucune option de test ne desserre le contrôle
  verify: `! grep -rnE "maxUnidentifiedRatio|MAX_UNIDENTIFIED_RATIO" apps/web/scripts`

**Verification:**
- [x] `npm --prefix apps/web test && npm --prefix apps/web run lint`

**Dependencies:** None

**Files likely touched:**
- `apps/web/scripts/lib/geoportal-xls.mjs`, `apps/web/scripts/lib/spain-sources.mjs`
- `apps/web/scripts/test/geoportal-xls.test.mjs`, `apps/web/scripts/test/spain-coverage.test.mjs`

**Estimated scope:** M

## Task 2: L'historique national lit un instant ISO (R4)

**Description:** Dans `generate-history-countries.mjs`, prendre les dix premiers caractères de `d` pour le
jour. Test sur le script réel, lancé avec `FUEL_DATA_DIR` et `FUEL_PIPELINE_DIR` temporaires : un fichier ES
avec des `d` au jour et un `d` ISO du même jour.

**Acceptance criteria:**
- [x] S9 : points ES et ALL du jour présents, à midi UTC du bon jour ; sans `d` ISO, résultat inchangé
  verify: `node --test apps/web/scripts/test/history-countries.test.mjs`

**Verification:**
- [x] `npm --prefix apps/web test`

**Dependencies:** None

**Files likely touched:**
- `apps/web/scripts/generate-history-countries.mjs`
- `apps/web/scripts/test/history-countries.test.mjs`

**Estimated scope:** S

## Checkpoint: le correctif (après T1-T2)
- [x] Suite et lint : `npm --prefix apps/web test && npm --prefix apps/web run lint`

## Task 3: Une station absente garde sa vraie date, sept jours au plus (A4, R2, R3)

**Description:** Fonction pure `keepMissingStations`, appelée par `fetchSpain` après tous les contrôles,
seulement pour le classeur et une référence d'origine `live`. `d` ISO recopié ; jour seul converti en
instant `…Z` si `previousLastUpdate` tombe ce jour-là à Madrid ; sinon retirée. Retirée aussi : plus de sept
jours, présente dans le classeur sans prix ou en vente restreinte, province sans station fraîche.
`loadSpainReference` rend la clé de province de chaque station ; à défaut, le code postal. Compteurs dans
`stats.xls` : `kept`, `keptOldest`, `retired`.

**Acceptance criteria:**
- [x] S4 : deux runs le même jour → instant inchangé, et `priceAge` rend cet instant, pas celui du pays ; revenue → identifiant et prix neufs ; chaque cas de retrait d'A4 testé ; référence non modifiée
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs`
- [x] S5 : province sans station fraîche → refusée par `runCountry` (« missing departments »)
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs`
- [x] API utilisée → aucune station gardée ; aucun identifiant en double ; une station gardée a ses champs d'origine, `d` excepté (pas de clé de province dans le JSON)
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs apps/web/scripts/test/iberia.test.mjs`

**Verification:**
- [x] `npm --prefix apps/web test && npm --prefix apps/web run lint`

**Dependencies:** Tasks 1, 2

**Files likely touched:**
- `apps/web/scripts/lib/geoportal-xls.mjs`, `apps/web/scripts/lib/spain-sources.mjs`
- `apps/web/scripts/test/spain-coverage.test.mjs`

**Estimated scope:** M

## Task 4: Une vraie baisse peut être acceptée à la main (A5)

**Description:** `process-data-iberia.mjs` passe `acceptedCountChanges().has('ES')` à `fetchSpain`. Avec
l'option et une référence `live` : seuil `MIN_COVERAGE_ACCEPTED` = 0,95 et stations absentes retirées au lieu d'être gardées. La
position et la contradiction restent exigées.

**Acceptance criteria:**
- [x] S7 : 98 % refusé sans l'option, accepté avec, absentes retirées, run normal suivant accepté ; 94 % refusé même avec
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs`
- [x] Restent refusées avec l'option : une référence décalée ; la référence du dépôt (`origin: 'checkout'`) à 98 %
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs`

**Verification:**
- [x] `npm --prefix apps/web test`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/scripts/lib/geoportal-xls.mjs`, `apps/web/scripts/lib/spain-sources.mjs`
- `apps/web/scripts/process-data-iberia.mjs`
- `apps/web/scripts/test/spain-coverage.test.mjs`

**Estimated scope:** S

## Checkpoint: données (après T3-T4)
- [x] Suite et lint : `npm --prefix apps/web test && npm --prefix apps/web run lint`
- [ ] App et données du dépôt intactes : `git diff --quiet $(git merge-base main HEAD) -- apps/web/src apps/android apps/web/public/data`
- [x] Même contrôle contre la vraie base (le `main` local est en retard, il compte le lot #57 dans le diff) : `git diff --quiet origin/main...HEAD -- apps/web/src apps/android apps/web/public/data`

## Task 5: Le refus dit quoi lancer (A6, R5)

**Description:** Une seule fonction produit la commande (`gh workflow run update-data.yml -f
accept_count_change=<PAYS>`) pour les deux cas : refus de `runCountry` pour ratio ou province manquante, et
refus de couverture entre 95 et 99 %. `validateCountry` signale ces deux motifs par un champ, sans changer le
texte de `reasons`. Sous 95 %, le message dit que l'option n'aide pas. Avec la référence du dépôt, il dit que le
site en ligne est injoignable et que le run suivant réessaiera, sans commande (testé). Pas de commande non plus pour les autres refus
(plancher, prix, doublons).

**Acceptance criteria:**
- [x] S6 : 9 920 → 11 567 publié sans option ; au-delà de ×1,2 → refus, commande dans l'annotation, dans le statut et dans la section « Pays non mis à jour »
  verify: `node --test apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/meta.test.mjs`
- [x] Le refus de couverture reste une seule ligne du résumé (pas de « ; » séparateur)
  verify: `node --test apps/web/scripts/test/spain-coverage.test.mjs apps/web/scripts/test/meta.test.mjs`

**Verification:**
- [x] `npm --prefix apps/web test && npm --prefix apps/web run lint`

**Dependencies:** Task 4

**Files likely touched:**
- `apps/web/scripts/lib/validate.mjs`, `apps/web/scripts/lib/publish.mjs`, `apps/web/scripts/lib/geoportal-xls.mjs`
- `apps/web/scripts/test/publish.test.mjs`, `apps/web/scripts/test/meta.test.mjs`

**Estimated scope:** M

## Task 6: Les nombres dans le résumé du job (A7, R6)

**Description:** Fonction pure dans `meta.mjs`, à partir de `statuses.ES`, écrite par `finalize()` après le
tableau des données publiées : couverture (« 9 904 sur 9 920, 99,8 % »), lignes sans identifiant sûr (non
publiées), stations gardées avec la date la plus ancienne, stations retirées. Rien si la source n'est pas le
classeur ou si l'Espagne n'a pas été mise à jour.

**Acceptance criteria:**
- [x] S8 : les quatre nombres présents, zéro compris ; section absente pour l'API et pour un statut `stale` ; aucun effet sur `errors` ni sur le code de sortie
  verify: `node --test apps/web/scripts/test/meta.test.mjs`

**Verification:**
- [x] `npm --prefix apps/web test`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/scripts/lib/meta.mjs`, `apps/web/scripts/finalize-meta.mjs`
- `apps/web/scripts/test/meta.test.mjs`

**Estimated scope:** S

## Task 7: Documentation et mesure réelle (R7, S10)

**Description:** Mettre à jour les en-têtes de `geoportal-xls.mjs` et `spain-sources.mjs`, la section « Quand
une source est en panne » du README racine, le paragraphe Fiabilité d'`apps/web/README.md` et la description
de `accept_count_change` dans `update-data.yml` (texte seul). Créer `probe-es-geoportal.mjs` : vrai classeur
et vrai site, `fetchSpain` limité au Geoportal, nombres affichés, aucune écriture, code 1 si refusé.

**Acceptance criteria:**
- [x] S10 : vrai classeur accepté, couverture ≥ 99 % ; noter ici les nombres, ou l'erreur réseau exacte sans cocher
  verify: `node apps/web/scripts/test/tools/probe-es-geoportal.mjs`
- [x] Workflow : seule la description de l'entrée change, tests du push verts
  verify: `node --test .github/checks/ && git diff --stat $(git merge-base main HEAD) -- .github`

**Verification:**
- [x] `npm --prefix apps/web run lint`

**Résultat S10 (24/12/2026, classeur de 03:00, site du 21/12) :** accepté. 9 904 sur 9 920 (99,8 %),
0 contradiction, 1 486 lignes sans identifiant, 16 gardées (relevé du 21/12 02:00 UTC), 0 retirée ;
9 920 stations dans 52 provinces.

**Dependencies:** Tasks 4, 5, 6

**Files likely touched:**
- `README.md`, `apps/web/README.md`, `.github/workflows/update-data.yml`
- `apps/web/scripts/test/tools/probe-es-geoportal.mjs`
- en-têtes de `geoportal-xls.mjs` et `spain-sources.mjs`

**Estimated scope:** M

## Task 8: Vérification finale

**Description:** Passer S1 à S12 et relire le diff des tests existants.

**Acceptance criteria:**
- [x] S1-S9 et S12 : suite, lint, types, build et tests du push verts
  verify: `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b) && npm --prefix apps/web run build && node --test .github/checks/`
- [ ] S11 : périmètre intact
  verify: `git diff --quiet $(git merge-base main HEAD) -- apps/web/src apps/android apps/web/public/data`
- [x] S11 contre la vraie base (le `main` local est en retard, la commande ci-dessus compte le lot #57)
  verify: `git diff --quiet origin/main...HEAD -- apps/web/src apps/android apps/web/public/data`
- [x] Dans les tests existants, seules les attentes d'A8 ont changé (relecture du diff)
  verify: `git diff $(git merge-base main HEAD) -- apps/web/scripts/test/geoportal-xls.test.mjs`

**Dependencies:** Tasks 1-7

**Files likely touched:** aucun (corrections éventuelles dans les fichiers des tâches précédentes)

**Estimated scope:** XS
