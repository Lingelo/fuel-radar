# Todo : le robot de données pousse sur `main` avec sa propre clé

Spec : [`SPEC.md`](../SPEC.md) · Plan : [`plan.md`](plan.md)

## Phase 1 : test rouge puis workflow

- [ ] **T1 Test permanent, rouge** (S)
  - Faire : `.github/checks/data-push.test.mjs` (invariants statiques 1-5 + simulation 1-4, cf.
    plan) ; `.kaizen/config.json` → `verify.test` =
    `npm --prefix apps/web test && node --test .github/checks/`.
  - Acceptation : sur le workflow actuel, les tests `ssh-key`, `persist-credentials`,
    secret 3a, `contents`, `[skip ci]` (statique et simulation cas 1) échouent ; S1, secret 3b
    et les cas de simulation 2-4 passent déjà (comportement existant conservé).
  - Vérifier : `node --test .github/checks/` → échecs attendus, nommés.
  - Fichiers : `.github/checks/data-push.test.mjs`, `.kaizen/config.json`.
- [ ] **T2 Workflow : clé SSH, `[skip ci]`, `contents: read`** (XS)
  - Faire : dans `update-data.yml`, `permissions.contents: read` ; `with:` du checkout de
    `update-and-deploy` (`ssh-key`, `persist-credentials: true`, commentaires) ; `-m "[skip ci]"`
    sur la ligne `git commit` ; mettre à jour le commentaire « After the deploy on purpose » si
    besoin pour mentionner la clé, sans écrire le texte littéral `git push` dans un commentaire
    (S1 compte les lignes par `grep` : écrire « the push below »). Relire la doc de `actions/checkout@v5` (`ssh-key`,
    `persist-credentials`) avant d'écrire.
  - Acceptation : `node --test .github/checks/` vert ; S9 (base `abc8ca2` rouge) toujours rouge.
  - Vérifier : `node --test .github/checks/` ; commande S9 de la spec.
  - Fichiers : `.github/workflows/update-data.yml`.

### Checkpoint 1
- [ ] `node /opt/data/projects/dojo/plugins/kaizen/scripts/kaizen.mjs verify` vert
- [ ] S1, S2, S3, S6, S7, S8, S9, S10 vérifiés par leur commande

## Phase 2 : preuve « rien d'autre ne change » et documentation

- [ ] **T3 `tasks/check-unchanged.mjs`** (XS)
  - Faire : parse `git show abc8ca2:.github/workflows/update-data.yml` et la version courante ;
    retire `permissions.contents`, le `with` du step `Checkout` de `update-and-deploy`, et compare
    le `run` du step de commit ligne à ligne (seule la ligne `git commit` diffère, et elle vaut
    l'ancienne + ` -m "[skip ci]"`) ; `assert.deepStrictEqual` sur le reste ; affiche `OK`.
  - Acceptation : `OK` sur la branche ; échec si l'on change un cron à la main (essai local
    annulé ensuite, non commité).
  - Vérifier : `node tasks/check-unchanged.mjs` ; S4 (`git diff abc8ca2 --stat …` vide).
  - Fichiers : `tasks/check-unchanged.mjs`.
- [ ] **T4 README : section « Clé de déploiement du robot de données »** (XS)
  - Faire : sous « Déploiement » : pourquoi (jeton par défaut non exemptable sur un compte
    personnel ; protection de `main`) ; où (secret Actions `DATA_PUSH_KEY`, Settings → Deploy
    keys, seul le job `update-and-deploy` l'utilise, `[skip ci]` et pourquoi) ; remplacement sans
    coupure : `ssh-keygen -t ed25519 -N "" -C "fuel-radar data push" -f <fichier>` → ajouter la
    `.pub` en deploy key **avec** « Allow write access » (UI ; commande `gh repo deploy-key add`
    seulement si `gh repo deploy-key add --help` confirme l'option d'écriture) → mettre le secret
    à jour (`gh secret set DATA_PUSH_KEY < <fichier>`) → lancer `update-data.yml` à la main et
    vérifier le step de commit → supprimer l'ancienne deploy key → effacer les fichiers locaux →
    vérifier que l'exemption de la règle de branche couvre la nouvelle clé. Ne pas réécrire la
    phrase existante sur la CI « sur chaque PR » (la règle est posée par Hermes, hors périmètre).
  - Acceptation : S11 ; aucune valeur de clé, aucune affirmation non vérifiée sur la cible de
    l'exemption.
  - Vérifier : `grep -n 'DATA_PUSH_KEY' README.md` ; relecture.
  - Fichiers : `README.md`.

### Checkpoint final
- [ ] S1-S12 de la spec vérifiés, sortie de chaque commande notée dans le compte rendu
- [ ] `/kaizen:review` (relecture enregistrée) avant tout push de la branche
- [ ] Description de PR : critères post-fusion P1-P3 et Différé n° 1 (secret d'environnement)
