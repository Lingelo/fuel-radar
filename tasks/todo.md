# Todo : le robot de données pousse sur `main` avec sa propre clé

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Task 1: Test permanent du push par clé, rouge

**Description:** Écrire `.github/checks/data-push.test.mjs` (invariants statiques 1-5, dont 3a et
3b, et simulation 1-4 décrits dans `tasks/plan.md`), et l'ajouter à la commande `test` de Kaizen :
`verify.test` = `npm --prefix apps/web test && node --test .github/checks/`. Le test lit
`DATA_PUSH_WORKFLOW` s'il est défini.

**Acceptance criteria:**
- [x] Sur le workflow actuel, échouent : `ssh-key`, `persist-credentials`, secret 3a, `contents`, `[skip ci]` (statique et simulation cas 1), chacun avec un message qui nomme l'exigence
- [x] Passent déjà : S1 (un seul push), secret 3b, simulation cas 2 (course + autostash), 3 (conflit), 4 (rien à committer)
- [x] Le dossier jetable est supprimé même en échec ; aucune config git globale lue (`GIT_CONFIG_GLOBAL=/dev/null`)
- Ajout à `verify.test` refusé par le hook `contract-gate` (faux positif, SPEC D8) : config inchangée.

**Verification:**
- [x] Tests rouges attendus : `node --test .github/checks/` (11 tests, 6 échecs attendus)
- [x] Suite existante intacte : `npm --prefix apps/web test`

**Dependencies:** None

**Files likely touched:**
- `.github/checks/data-push.test.mjs`
- `.kaizen/config.json`

**Estimated scope:** S

## Task 2: Workflow — clé SSH au checkout, `[skip ci]`, `contents: read`

**Description:** Dans `.github/workflows/update-data.yml` : `permissions.contents: read` ; `with:`
du step `Checkout` de `update-and-deploy` avec `ssh-key: ${{ secrets.DATA_PUSH_KEY }}` et
`persist-credentials: true`, commentés (anglais) ; `-m "[skip ci]"` ajouté à la ligne `git commit`.
Relire d'abord la doc d'`actions/checkout@v5` (`ssh-key`, `persist-credentials`). Si le
commentaire « After the deploy on purpose » est retouché, ne pas y écrire le texte littéral
`git push` (S1 compte les lignes par `grep`) : écrire « the push below ».

**Acceptance criteria:**
- [x] `node --test .github/checks/` entièrement vert
- [x] S9 reste rouge pour les bonnes raisons (la base `abc8ca2` échoue sur les tests nommés)
- [x] S1, S3 et S10 vérifiés par leur `grep`

**Verification:**
- [x] Tests verts : `node --test .github/checks/`
- [x] Rouge sur la base : `base=$(mktemp) && git show abc8ca2:.github/workflows/update-data.yml > "$base" && DATA_PUSH_WORKFLOW="$base" node --test .github/checks/`
- [x] Un seul push : `grep -rn 'git push' .github/workflows/`
- [x] Une seule référence au secret : `grep -rn 'DATA_PUSH_KEY' .github/workflows/`

**Dependencies:** 1

**Files likely touched:**
- `.github/workflows/update-data.yml`

**Estimated scope:** XS

## Checkpoint: Après les tâches 1-2
- [x] `node /opt/data/projects/dojo/plugins/kaizen/scripts/kaizen.mjs verify` vert (test, lint, typecheck)
- [x] S1, S2, S3, S6, S7, S8, S9, S10 vérifiés par leur commande

## Task 3: Preuve ponctuelle « rien d'autre ne change »

**Description:** `tasks/check-unchanged.mjs` parse `git show abc8ca2:.github/workflows/update-data.yml`
et la version courante (`js-yaml` via `createRequire` depuis `apps/web`), retire
`permissions.contents` et le `with` du step `Checkout` de `update-and-deploy`, compare le `run` du
step de commit ligne à ligne (seule la ligne `git commit` diffère et vaut l'ancienne +
` -m "[skip ci]"`), puis `assert.deepStrictEqual` sur tout le reste, et affiche `OK`.

**Acceptance criteria:**
- [ ] `OK` sur la branche
- [ ] Échec si l'on modifie un cron à la main (essai local, annulé, non commité)
- [ ] Les quatre autres workflows identiques à la base (S4)

**Verification:**
- [ ] Preuve R3 : `node tasks/check-unchanged.mjs`
- [ ] Autres workflows : `git diff abc8ca2 --stat -- .github/workflows/ ':!.github/workflows/update-data.yml'`

**Dependencies:** 2

**Files likely touched:**
- `tasks/check-unchanged.mjs`

**Estimated scope:** XS

## Task 4: README — section « Clé de déploiement du robot de données »

**Description:** Sous « Déploiement » du README racine. Pourquoi : protection de `main`, jeton
par défaut non exemptable sur un compte personnel. Où : secret Actions `DATA_PUSH_KEY`,
Settings → Deploy keys, seul `update-and-deploy` l'utilise, `[skip ci]` et sa raison. Remplacement
sans coupure, dans cet ordre :
1. `ssh-keygen -t ed25519 -N "" -C "fuel-radar data push" -f <fichier>`.
2. Ajouter la `.pub` en deploy key **avec** « Allow write access », par l'interface. Ne citer
   `gh repo deploy-key add` que si `gh repo deploy-key add --help` confirme l'option d'écriture.
3. Mettre le secret à jour : `gh secret set DATA_PUSH_KEY < <fichier>`.
4. Lancer `update-data.yml` à la main et vérifier le step de commit.
5. Supprimer l'ancienne deploy key.
6. Effacer les fichiers locaux.
7. Vérifier que l'exemption de la règle de branche couvre la nouvelle clé.

Ne pas réécrire la phrase existante sur la CI « sur chaque PR » : c'est hors périmètre.

**Acceptance criteria:**
- [ ] Les trois éléments (pourquoi, où, remplacement sans coupure) sont présents (S11)
- [ ] Aucune valeur de clé ; aucune affirmation non vérifiée sur la façon dont GitHub cible l'exemption

**Verification:**
- [ ] Mentions du secret : `grep -n 'DATA_PUSH_KEY' README.md`
- [ ] Aucune clé committée : `git grep -nE 'BEGIN OPENSSH PRIVATE KEY|ssh-ed25519 AAAA'`

**Dependencies:** 2

**Files likely touched:**
- `README.md`

**Estimated scope:** XS

## Checkpoint: Final
- [ ] S1-S12 de la spec vérifiés, sortie de chaque commande notée dans le compte rendu
- [ ] `/kaizen:review` enregistrée avant tout push de la branche
- [ ] Description de PR : critères post-fusion P1-P3, Différé n° 1 (secret d'environnement)
