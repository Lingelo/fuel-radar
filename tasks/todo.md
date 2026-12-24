# Todo : une panne n'est plus une zone vide, un faux département ne bloque plus un pays

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

Commandes lancées depuis la racine du dépôt. Pour chaque tâche : test rouge d'abord, puis le code.

## Task 1: Une réponse en erreur n'est plus une absence (D1, D2, D3, R1, R2)

**Description:** Créer `lib/dataFile.ts` : statut lu avant le type ; 404 ou 200 `text/html` = inexistant ; tout le
reste lève. `data.ts` et `deptIndex.ts` l'utilisent ; pour l'index, un 404 est un échec. Ajouter pour les
historiques et la méta des fonctions `readX` typées `DataRead<T>` (`ok`, `absent`, `error` + `cached`), **à
côté** des `fetchX` actuelles, qui les enveloppent et gardent leur type : T2, T4 et T5 les retirent. En échec sans
copie en mémoire, lire `caches.match(url, { ignoreVary: true })`, protégé contre l'absence de `caches` et les
exceptions, avec les mêmes contrôles de type et de forme que le réseau, et ranger la copie dans le cache mémoire avec la génération `-1`. Un index lu depuis cette copie est rendu mais pas mémorisé.
Test avec le vrai module chargé par Vite, `fetch` et `caches` simulés, module neuf par test.

**Acceptance criteria:**
- [x] S1 : 503 → échec, nouvel essai → stations, deux requêtes ; idem 500, 429, 403, JSON illisible, tableau attendu mais objet reçu, réseau coupé
  verify: `node --test apps/web/scripts/test/data-reads.test.mjs`
- [x] S2 : 404 et 200 HTML → absent, une requête ; 503 en HTML → échec
  verify: `node --test apps/web/scripts/test/data-reads.test.mjs`
- [x] S3, S4 : copie de mémoire, copie du navigateur, copie HTML refusée, `caches` absent ou en erreur, index en 404 = échec ; même règle pour historiques, méta et index
  verify: `node --test apps/web/scripts/test/data-reads.test.mjs`

**Verification:**
- [x] `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b)`

**Dependencies:** None

**Files likely touched:**
- `apps/web/src/lib/dataFile.ts`, `apps/web/src/lib/data.ts`, `apps/web/src/lib/deptIndex.ts`
- `apps/web/scripts/test/data-reads.test.mjs`

**Estimated scope:** M

## Task 2: Le rayon et la vue connaissent « échec » et « derniers prix connus » (D5, R3)

**Description:** `loadFiles` rend aussi `stale` (clés servies par une copie). `mapStatus` reçoit l'état du rayon et
connaît `viewportStale`, dans l'ordre de D5. `useViewportStations` : état `stale`, conservé quand la vue garde les
mêmes fichiers, sans nouvelle requête. `useNearbyStations` passe par `loadFiles(readDepartment)` et rend
`failed`, `stale`, `retry` ; un index en échec est un échec, un index lu sans zone proche reste « hors
couverture ».

**Acceptance criteria:**
- [x] S5 : `loadFiles` distingue échec, copie et absence ; ses tests actuels passent sans changement
  verify: `node --test apps/web/scripts/test/viewport-stations.test.mjs`
- [x] S5 : ordre de `mapStatus` testé avec un échec du rayon seul, de la vue seule, et des copies seules
  verify: `node --test apps/web/scripts/test/viewport-stations.test.mjs`
- [x] `fetchDepartments` (qui aplatit les échecs en `[]`) n'existe plus
  verify: `! grep -rn "fetchDepartments" apps/web/src`

**Verification:**
- [x] `npm --prefix apps/web test && (cd apps/web && npx tsc -b)`

**Dependencies:** Task 1

**Files likely touched:**
- `apps/web/src/lib/viewportStations.ts`, `apps/web/src/lib/data.ts`
- `apps/web/src/hooks/useViewportStations.ts`, `apps/web/src/hooks/useNearbyStations.ts`
- `apps/web/scripts/test/viewport-stations.test.mjs`

**Estimated scope:** M

## Task 3: La carte et la liste le disent, et « Réessayer » relance tout (D4, D5, R3, R10)

**Description:** Composant `LoadNotice` (`kind` : `error` ou `stale`, texte, `onRetry`), sans `useI18n` pour être
rendu en test. `MapScreen` : la puce l'utilise pour les deux états ; un seul bouton relance le rayon, la vue et
`meta.json` ; les états vides de la liste (bureau et téléphone) montrent l'échec du rayon. L'état
du rayon ne compte qu'avec `view.fuelPins`. Cadrage selon D5 : prêt si le chargement est fini avec au moins une
station ou sans échec ; en attente après un échec total, abandonné dès que l'utilisateur déplace la carte. Textes
en quatre langues.

**Acceptance criteria:**
- [ ] S6 : `LoadNotice` rendu dans les quatre langues : `role="alert"` pour l'échec, bouton présent dans les deux cas
  verify: `node --test apps/web/scripts/test/render-load.test.mjs`
- [ ] Une liste vide après un échec ne dit jamais « aucune station » : le choix du message est une fonction pure de `viewportStations.ts`, commune au bureau et au téléphone (parcours réel en T10)
  verify: `node --test apps/web/scripts/test/viewport-stations.test.mjs`
- [ ] S5 : cadrage (complet, partiel, échec total puis « Réessayer », échec total puis déplacement) et rayon ignoré en mode Bornes, en fonctions pures
  verify: `node --test apps/web/scripts/test/viewport-stations.test.mjs`
- [ ] Tests existants de la carte inchangés et verts
  verify: `npm --prefix apps/web test`

**Verification:**
- [ ] `npm --prefix apps/web test && npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Dependencies:** Task 2

**Files likely touched:**
- `apps/web/src/components/LoadNotice.tsx`, `apps/web/src/screens/MapScreen.tsx`
- `apps/web/src/lib/viewportStations.ts`, `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/render-load.test.mjs`, `apps/web/scripts/test/viewport-stations.test.mjs`

**Estimated scope:** M

## Checkpoint: la carte ne ment plus (après T1-T3)
- [ ] Suite, lint et types : `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b)`

## Task 4: Fiche station et historique (D4, R4)

**Description:** La fiche lit par `readDepartment` et suit les échecs. Station non trouvée alors qu'une lecture ou
l'index a échoué : `LoadNotice` d'échec avec « Réessayer », et non « Station introuvable ». Copie affichée :
notice `stale`. Historique : lecture avec statut ; en échec sans copie, `historyChartView` rend un état vide
« historique indisponible pour le moment », jamais « Un seul relevé », et aucune variation n'est affichée.
Historique absent (404) : inchangé.

**Acceptance criteria:**
- [ ] S6 : historique en échec → message dédié dans les quatre langues, ni « Un seul relevé » ni cercle
  verify: `node --test apps/web/scripts/test/render-load.test.mjs apps/web/scripts/test/station-history.test.mjs`
- [ ] Historique 404 (ES, PT) : rendu actuel conservé, tests inchangés
  verify: `node --test apps/web/scripts/test/render-history.test.mjs`
- [ ] `fetchDeptHistory` (qui rend `{}` en échec) n'existe plus
  verify: `! grep -rn "fetchDeptHistory" apps/web/src`

**Verification:**
- [ ] `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b)`

**Dependencies:** Task 1, Task 3

**Files likely touched:**
- `apps/web/src/screens/StationDetailScreen.tsx`, `apps/web/src/lib/stationHistory.ts`
- `apps/web/src/lib/data.ts`, `apps/web/src/i18n/messages.ts`
- `apps/web/scripts/test/render-load.test.mjs`, `apps/web/scripts/test/station-history.test.mjs`

**Estimated scope:** M

## Task 5: Favoris, tendances et méta (D4, R4, R5)

**Description:** Favoris : un échec du rayon ou d'un fichier affiche `LoadNotice` à la place de « Chargement… », et
au-dessus de la liste si des favoris manquent. Tendances : en échec, `LoadNotice` au lieu de « historique jeune » ;
la France garde la série courte de secours si elle est lue. `useMeta` : un échec ne marque pas la version comme
lue ; la relance de la carte redemande `meta.json`.

**Acceptance criteria:**
- [ ] S4 : `meta.json` en 503 puis 200 → deux requêtes et une valeur, sans attendre le rafraîchissement
  verify: `node --test apps/web/scripts/test/data-reads.test.mjs`
- [ ] Échec : ni « Chargement des favoris… » ni « historique jeune » ; choix du message dans une fonction pure testée
  verify: `node --test apps/web/scripts/test/render-load.test.mjs`
- [ ] Les dernières fonctions qui aplatissent un échec n'existent plus
  verify: `! grep -rnE "\b(fetchDepartment|fetchMeta|fetchNationalHistory|fetchCountriesHistory)\b" apps/web/src`

**Verification:**
- [ ] `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b)`

**Dependencies:** Task 3

**Files likely touched:**
- `apps/web/src/screens/FavoritesScreen.tsx`, `apps/web/src/screens/TrendsScreen.tsx`
- `apps/web/src/hooks/useMeta.ts`, `apps/web/src/lib/data.ts`
- `apps/web/scripts/test/data-reads.test.mjs`, `apps/web/scripts/test/render-load.test.mjs`

**Estimated scope:** M

## Task 6: Les bornes suivent la même règle (D6, R6)

**Description:** `ev.ts` utilise `readDataFile`. Une tuile en échec n'est pas mise en cache ; `fetchEvAround` rend
`failed` si une tuile manque sans copie, `stale` si une copie la remplace (« dernières données connues »). `useNearbyEvStations` expose `retry`. La puce « Bornes indisponibles pour
le moment » s'affiche aussi en cas d'échec partiel, avec « Réessayer » ; la liste du téléphone montre le même
message que celle du bureau.

**Acceptance criteria:**
- [ ] S4 : tuile en 503 puis 200 → `failed`, puis bornes lues, deux requêtes ; tuile en 404 → vide, sans échec
  verify: `node --test apps/web/scripts/test/data-reads.test.mjs`
- [ ] Tests existants des bornes inchangés et verts
  verify: `npm --prefix apps/web test`

**Verification:**
- [ ] `npm --prefix apps/web run lint && npm --prefix apps/web run build`

**Dependencies:** Task 1, Task 3

**Files likely touched:**
- `apps/web/src/lib/ev.ts`, `apps/web/src/hooks/useNearbyEvStations.ts`, `apps/web/src/screens/MapScreen.tsx`
- `apps/web/scripts/test/data-reads.test.mjs`

**Estimated scope:** M

## Checkpoint: application (après T4-T6)
- [ ] Suite et build : `npm --prefix apps/web test && npm --prefix apps/web run build`

## Task 7: Seules les clés officielles sont obligatoires (D7, D8, R7)

**Description:** `config.mjs` : listes officielles et `isOfficialKey(key)`. `validateCountry` n'exige que les clés
précédentes officielles. Texte du refus, option `accept_count_change` et commande proposée inchangés. Tests par
`validateCountry` et par `runCountry` avec un faux site en ligne.

**Acceptance criteria:**
- [ ] S7 : parasite disparu (`00` ou `98`, `ES-00`, `PT-outros`) → pays publié, fichier et entrée d'index retirés
  verify: `node --test apps/web/scripts/test/official-keys.test.mjs`
- [ ] S8 : vrai département disparu (`75`, `ES-52`, `PT-porto`) → refusé ; avec un parasite disparu aussi, seul le vrai est cité ; tests actuels inchangés
  verify: `node --test apps/web/scripts/test/official-keys.test.mjs apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/spain-coverage.test.mjs`
- [ ] S9 : 101 FR, 52 ES égales à `ES_PROVINCE_CODES`, 18 PT ; clés du dépôt toutes officielles
  verify: `node --test apps/web/scripts/test/official-keys.test.mjs`

**Verification:**
- [ ] `npm --prefix apps/web test`

**Dependencies:** None

**Files likely touched:**
- `apps/web/scripts/lib/config.mjs`, `apps/web/scripts/lib/validate.mjs`
- `apps/web/scripts/test/official-keys.test.mjs`

**Estimated scope:** S

## Task 8: Un champ abîmé donne une clé sûre (D10, D11, R8)

**Description:** `getDepartment` : espaces retirés, cinq chiffres exigés, sinon `00`. `groupByDepartment` : clé
d'outre-mer et latitude au-dessus de 40° → `00`. Espagne : province de un ou deux chiffres, sinon `ES-00`.
Portugal : nom de district réduit à rien → `PT-outros`.

**Acceptance criteria:**
- [ ] S10 : les champs de C7 donnent une clé sans « / », le nombre de stations publiées ne change pas, `runCountry` publie
  verify: `node --test apps/web/scripts/test/official-keys.test.mjs`
- [ ] `97400` : `974` à La Réunion, `00` en métropole ; tests actuels de `getDepartment` inchangés
  verify: `node --test apps/web/scripts/test/official-keys.test.mjs apps/web/scripts/test/france.test.mjs apps/web/scripts/test/iberia.test.mjs`

**Verification:**
- [ ] `npm --prefix apps/web test`

**Dependencies:** Task 7

**Files likely touched:**
- `apps/web/scripts/lib/france.mjs`, `apps/web/scripts/lib/iberia.mjs`
- `apps/web/scripts/test/official-keys.test.mjs`

**Estimated scope:** S

## Task 9: Le résumé dit ce que deviennent ces stations (D9, D12, R9)

**Description:** Après une publication, `runCountry` relève les clés non officielles présentes (avec leur nombre) et
disparues. Pour chaque clé disparue, il relit son fichier en ligne **avant** la publication et compare les
identifiants au jeu neuf : rangées ailleurs, ou absentes de la source. Relecture en échec : « devenir inconnu »,
publication maintenue. Résultat dans le fichier de statut ; `notice` et section du résumé par une fonction pure
de `meta.mjs`.

**Acceptance criteria:**
- [ ] S11 : une station passée de `PT-outros` à `PT-lisboa` est annoncée comme rangée sous `PT-lisboa` ; une station absente est citée avec son identifiant ; relecture en échec → « devenir inconnu », statut `ok`
  verify: `node --test apps/web/scripts/test/official-keys.test.mjs`
- [ ] S11 : section absente quand tout est officiel ; texte distant échappé ; `meta.json` sans nouveau champ
  verify: `node --test apps/web/scripts/test/meta.test.mjs`

**Verification:**
- [ ] `npm --prefix apps/web test && npm --prefix apps/web run lint`

**Dependencies:** Task 7, Task 8

**Files likely touched:**
- `apps/web/scripts/lib/publish.mjs`, `apps/web/scripts/lib/meta.mjs`, `apps/web/scripts/finalize-meta.mjs`
- `apps/web/scripts/test/official-keys.test.mjs`, `apps/web/scripts/test/meta.test.mjs`

**Estimated scope:** M

## Checkpoint: robot (après T7-T9)
- [ ] Suite : `npm --prefix apps/web test`
- [ ] Périmètre : `git diff --quiet $(git merge-base origin/main HEAD) -- apps/android apps/web/public/data .github`

## Task 10: Parcours de bout en bout et documentation (S12, R11)

**Description:** `load-failure.spec.ts`, sur bureau et téléphone, avec des réponses 503 simulées : zone espagnole ;
fichier `64.json` (rayon) ; `dept-bbox.json` ; fiche ouverte par son adresse. Dans chaque cas : message, puis
« Réessayer » affiche les stations. Pour la fiche, prendre une station d'Île-de-France : sans position, la page ne
cherche que dans ces huit fichiers. Dernière bonne copie : charger, passer les fichiers en 503, émettre
l'événement `online` de `window` (il déclenche le rafraîchissement) ; les épingles restent, « derniers prix
connus » s'affiche, « Réessayer » l'efface. Cas 404 : aucun message d'échec. README racine : clés officielles, devenir des
autres stations. `apps/web/README.md` : règle de lecture des fichiers.

**Acceptance criteria:**
- [ ] S12 : les parcours passent sur bureau et téléphone ; après « Réessayer » sur le rayon, la carte se cadre sur les stations
  verify: `npm --prefix apps/web run test:e2e`
- [ ] README à jour
  verify: `grep -n "clé non officielle" README.md && grep -n "derniers prix connus" apps/web/README.md`

**Verification:**
- [ ] Si Chromium ne s'installe pas (`npm --prefix apps/web run test:e2e:install`), noter l'erreur exacte et laisser S12 décochée : la CI lance ces tests

**Dependencies:** Task 3, Task 4, Task 5, Task 6, Task 9

**Files likely touched:**
- `apps/web/e2e/load-failure.spec.ts`, `apps/web/e2e/stubs.ts`
- `README.md`, `apps/web/README.md`

**Estimated scope:** M

## Task 11: Vérification finale

**Description:** Tout relancer, relire le diff face à la spec, compléter les notes de construction de `SPEC.md`.

**Acceptance criteria:**
- [ ] S14 : suite, lint, types, build et tests du push
  verify: `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b) && npm --prefix apps/web run build && node --test .github/checks/`
- [ ] S13 : périmètre intact
  verify: `git diff --quiet $(git merge-base origin/main HEAD) -- apps/android apps/web/public/data apps/web/vite.config.ts .github`

**Verification:**
- [ ] Aucun test existant retiré ni affaibli : relire `git diff $(git merge-base origin/main HEAD) -- apps/web/scripts/test apps/web/e2e`

**Dependencies:** Task 10

**Files likely touched:**
- `SPEC.md`, `tasks/todo.md`

**Estimated scope:** XS
