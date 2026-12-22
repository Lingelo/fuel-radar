---
risk: routine
status: approved
date: 2026-12-22
---

# Spec : le robot de données pousse sur `main` avec sa propre clé — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 22/12/2026). Les choix
> ci-dessous ont été tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée :
> [`docs/specs/2026-12-13-corrections-rapport-spec.md`](docs/specs/2026-12-13-corrections-rapport-spec.md).

## Objectif

Permettre de protéger `main` (PR obligatoire, CI verte obligatoire, pas de force-push) sans
casser les mises à jour de données. Le seul job qui pousse sur `main` le fera avec la clé de
déploiement `DATA_PUSH_KEY` (secret Actions créé par Hermes : clé SSH ed25519, deploy key du dépôt
en écriture) au lieu du jeton `GITHUB_TOKEN`, que GitHub ne permet pas d'exempter d'une règle sur
un compte personnel. Après la fusion, Hermes posera la règle avec la clé en exemption.

Pour qui : Angelo (mainteneur) et les visiteurs, qui doivent continuer à voir des données à jour.

Succès : même comportement qu'aujourd'hui (déclencheurs, commits, relances, déploiement), le
`git push` passe par SSH, aucun workflow supplémentaire n'est déclenché par le commit du robot, et
la clé est documentée (pourquoi, où, comment la remplacer).

## Constats (mesurés le 22/12/2026 sur `main` = `abc8ca2`)

- **Un seul job pousse.** `grep -rn 'git push' .github/workflows/` → une seule ligne :
  `update-data.yml:229`, step « Commit brands cache and country history if changed » du job
  `update-and-deploy`. `update-ev.yml` est en `contents: read` et ne pousse rien ; `deploy.yml`,
  `ci.yml` et `android.yml` ne poussent rien.
- **Usages du jeton par défaut à conserver** : 4 lignes `GH_TOKEN: ${{ github.token }}`
  (`deploy.yml:70`, `update-data.yml:176`, `update-ev.yml:114` et `:177`), toutes en lecture
  (dernier artefact Pages via `scripts/ci/carry-ev.sh` et `last-pages-site.sh`).
- **Le commit du robot** : auteur `github-actions[bot]`, message
  `chore: update brands cache & country history <date UTC>`, fichiers
  `apps/web/brands-cache.json` et `apps/web/public/data/history-countries.json`, environ 1 à
  2 par jour (`git log -- apps/web/brands-cache.json`). Le step est après le déploiement, en
  `continue-on-error: true`, avec 3 tentatives et `git pull --rebase --autostash` entre deux.
- **Cascade `on: push`.** Doc GitHub (concepts › `GITHUB_TOKEN`) : « events triggered by the
  `GITHUB_TOKEN` will not create a new workflow run ». La doc ne dit rien des deploy keys ; on
  part du principe (standard, et c'est la raison même de ce mécanisme) qu'**un push par clé de
  déploiement déclenche `on: push`**. Sans parade, chaque commit du robot lancerait `deploy.yml`
  (rebuild complet depuis les sources, verrou `pages`) et `ci.yml`. Or le groupe `pages` ne garde
  qu'un run en attente : un déploiement de bornes (`update-ev.yml` › `deploy`) en attente serait
  remplacé. C'est un changement de comportement, donc à empêcher.
- **`actions/checkout`** (code source, branche `main` ; le dépôt épingle `@v5`, à revérifier au
  build) : avec `ssh-key` non vide, l'URL de fetch devient `git@github.com:<owner>/<repo>.git`
  (`url-helper.ts`) et `core.sshCommand` est écrit dans la config git locale **seulement si
  `persist-credentials` est vrai** (`git-auth-helper.ts`) ; le post-job supprime la clé. Avec
  `ssh-key` vide, la partie SSH est sautée et le jeton est configuré comme aujourd'hui.
- **`[skip ci]`** (doc « Skipping workflow runs ») : `[skip ci]`, `[ci skip]`, `[no ci]`,
  `[skip actions]`, `[actions skip]` « in the commit message » empêchent les runs `push` et
  `pull_request` ; sans effet sur `schedule` et `workflow_dispatch`. La doc ne distingue pas
  sujet et corps du message (voir D1).

## Exigences

- **R1 Clé SSH au checkout.** Dans `update-data.yml` › `update-and-deploy`, le step `Checkout`
  passe `ssh-key: ${{ secrets.DATA_PUSH_KEY }}` et `persist-credentials: true` (écrit
  explicitement, avec un commentaire : sans lui, le `git push` final n'a plus la clé). Le
  `git push` existant passe alors par SSH sans autre modification.
- **R2 Pas de cascade.** Le message du commit du robot porte `[skip ci]` dans son **corps**
  (deuxième `-m`) ; le sujet reste octet pour octet
  `chore: update brands cache & country history $(date -u +%Y-%m-%dT%H:%M:%SZ)`.
- **R3 Rien d'autre ne change.** Déclencheurs, inputs, concurrence, job `freshness`, tous les
  autres steps de `update-and-deploy`, identité du commit, fichiers ajoutés, boucle de 3
  tentatives, `pull --rebase --autostash`, `continue-on-error`, message d'avertissement : à
  l'identique. Les quatre autres workflows ne changent pas d'un octet.
- **R4 Moindre privilège.** `permissions.contents` de `update-data.yml` passe de `write` à `read`
  (plus aucun jeton n'a l'écriture ; `pages`, `id-token`, `actions` inchangés). Voir D3.
- **R5 Secret jamais exposé.** `DATA_PUSH_KEY` n'apparaît qu'une fois dans `.github/`, comme
  valeur de `with.ssh-key` ; jamais dans un `run:`, un `env:` ou un log. Aucune clé (privée ou
  publique) n'est committée.
- **R6 Documentation.** Une section « Clé de déploiement du robot de données » dans le README
  racine, sous « Déploiement » : pourquoi elle existe, où elle est (secret `DATA_PUSH_KEY`,
  Settings → Deploy keys, un seul job l'utilise), comment la remplacer **sans coupure** (nouvelle
  clé posée et vérifiée avant de supprimer l'ancienne), et le lien avec l'exemption de la règle
  de branche (à vérifier, sans affirmer comment GitHub la cible).
- **R7 Tests.** Un test `node:test` dans `.github/checks/data-push.test.mjs` prouve les
  invariants durables R1, R2, R4, R5 sur le YAML (lu avec `js-yaml`) et **exécute** le script du
  step de commit dans un dépôt git jetable (remote `file://`) : push direct, push rejeté puis
  rebase et relance (avec un fichier suivi modifié non commité, pour `--autostash`), conflit de
  rebase (avertissement, sortie 1, rebase annulé), rien à committer. La variable
  `DATA_PUSH_WORKFLOW` lui fait lire un autre fichier : sur la version de la base `abc8ca2`, il
  doit échouer (rouge avant vert). R3 (« rien d'autre ne change ») est prouvé une fois, par
  `tasks/check-unchanged.mjs` contre `abc8ca2` : ce n'est pas un invariant durable (un futur
  changement de cron est légitime), il n'entre donc pas dans le test permanent.

## Critères de réussite

Commandes lancées depuis la racine du worktree.

| # | Critère | Vérification |
|---|---|---|
| S1 | Un seul `git push` dans les workflows, toujours dans `update-and-deploy` | `grep -rn 'git push' .github/workflows/` → 1 ligne, `update-data.yml` |
| S2 | Checkout du job qui pousse : `ssh-key` = `${{ secrets.DATA_PUSH_KEY }}`, `persist-credentials: true` | `node --test .github/checks/` (test « checkout SSH ») |
| S3 | `DATA_PUSH_KEY` référencé exactement une fois, sous `with.ssh-key` (3a), et jamais dans un `run` ni un `env` (3b) | `grep -rn 'DATA_PUSH_KEY' .github/workflows/` → 1 ligne ; tests « secret 3a » et « secret 3b » |
| S4 | Autres workflows inchangés | `git diff abc8ca2 --stat -- .github/workflows/ ':!.github/workflows/update-data.yml'` → vide |
| S5 | Dans `update-data.yml`, seuls changent : `permissions.contents`, le `with` du step `Checkout`, et dans le step de commit la seule ligne `git commit` (= ancienne ligne + ` -m "[skip ci]"`) ; commentaires YAML libres | `node tasks/check-unchanged.mjs` (comparaison structurelle avec `git show abc8ca2:.github/workflows/update-data.yml`) → `OK` ; `git diff abc8ca2 -- .github/workflows/update-data.yml` relu |
| S6 | Sujet du commit identique, `[skip ci]` dans le corps | test de simulation : `git log -1 --format=%s` sur le remote jetable correspond au motif, `%b` contient `[skip ci]` |
| S7 | Course entre deux push conservée : 1er push rejeté → rebase → 2e push accepté, les deux commits sur le remote | test de simulation « push rejeté » |
| S8 | Rien à committer → sortie 0, « No brand or history changes », aucun commit | test de simulation « rien à committer » |
| S9 | Le test échoue sur la version de base (jeton), pour les bonnes raisons | `base=$(mktemp) && git show abc8ca2:.github/workflows/update-data.yml > "$base" && DATA_PUSH_WORKFLOW="$base" node --test .github/checks/` → code ≠ 0 **et** la sortie nomme les échecs attendus (`ssh-key`, `persist-credentials`, secret sous `with.ssh-key`, `[skip ci]`, `contents`) ; un code ≠ 0 sans ces noms ne compte pas |
| S10 | Aucune clé committée | `git grep -nE 'BEGIN OPENSSH PRIVATE KEY\|ssh-ed25519 AAAA'` → vide |
| S11 | README : section présente avec pourquoi, où, remplacement | `grep -n 'DATA_PUSH_KEY' README.md` ≥ 2 lignes ; relecture de la section |
| S12 | Aucune régression | `node /opt/data/projects/dojo/plugins/kaizen/scripts/kaizen.mjs verify` vert (test, lint, typecheck) et `node --test .github/checks/` vert (voir D8) |

**Après la fusion** (hors de cette branche, à faire par Angelo ou Hermes, consigné dans la PR) :

| # | Critère | Vérification |
|---|---|---|
| P1 | Le push SSH fonctionne | `gh workflow run update-data.yml` puis `gh run view <id> --log` : step « Commit… » vert, ou « No brand or history changes » (dans ce cas attendre le run suivant qui commit) |
| P2 | Pas de cascade | `gh run list --commit <sha du commit du robot>` → aucun run `Deploy to GitHub Pages` ni `CI (web)` |
| P3 | La règle de branche n'arrête pas le robot | après la règle d'Hermes, un commit du robot apparaît sur `main` dans les 24 h (`git log origin/main --author=github-actions`) |

## Décisions tranchées (mode headless)

- **D1 `[skip ci]` dans le corps du message, pas `paths-ignore`.** Garde la modification dans le
  seul job qui pousse (la demande) et ne touche ni `deploy.yml` ni `ci.yml`. Un `paths-ignore`
  sous `pull_request` aurait en plus bloqué indéfiniment une PR ne touchant que ces fichiers une
  fois la CI rendue obligatoire. *Trade-off* : la doc ne dit pas explicitement que le corps du
  message compte (« in the commit message ») ; vérifié seulement après fusion (P2). Repli si P2
  échoue : passer `[skip ci]` en fin de sujet (une ligne).
- **D2 `persist-credentials: true` explicite** (c'est la valeur par défaut) : la ligne documente
  une dépendance du step de push et empêche un futur « durcissement » à `false` qui casserait le
  push en silence (le step est `continue-on-error`).
- **D3 `contents: read`.** Le jeton n'écrit plus rien dans ce workflow ; un push réussi prouve
  qu'il est passé par la clé. *Trade-off* : si le secret est vide, le checkout retombe sur le
  jeton, le push est refusé, l'avertissement s'affiche et la publication a déjà eu lieu ; même
  résultat qu'avec la règle de branche en place.
- **D4 Panne bruyante acceptée si la clé est invalide.** Avec `ssh-key` au checkout, une clé
  révoquée fait échouer le **premier** step : rien n'est publié tant que la clé n'est pas
  réparée (aujourd'hui, un push raté n'empêche pas la publication). Choisi parce que c'est le
  mécanisme demandé et standard, et que la révocation est un acte volontaire couvert par la
  procédure de remplacement sans coupure (R6). Alternative écartée : checkout au jeton et SSH
  limité au step de push (agent SSH écrit à la main, plus de code à maintenir).
- **D5 Test hors `apps/web`.** `.github/checks/` (près des workflows qu'il protège), lancé par
  `node --test .github/checks/` et ajouté à la commande `test` de Kaizen. `js-yaml` 4.1.1 est
  chargé depuis `apps/web/node_modules` (dépendance transitive d'eslint) via `createRequire` ;
  absent → échec avec un message clair. *Dette* : dépendance transitive ; l'ajouter en
  devDependency toucherait `apps/web/package.json` (hors périmètre ici).
- **D6 Le test n'est pas branché dans `ci.yml`.** La demande ne change que le job qui pousse ;
  le brancher est une suite naturelle (Différé).
- **D8 `verify.test` de Kaizen inchangé (constat au build).** Le hook `contract-gate` refuse
  toute modification de `verify.test`, même un ajout (`… && node --test .github/checks/`), qu'il
  classe comme relâchement ; en mode headless il n'y a personne pour confirmer. Faux positif
  signalé à Angelo ; d'ici là, `node --test .github/checks/` se lance à côté de `kaizen verify`
  (S12). Suite naturelle : l'ajouter depuis un terminal, ou le brancher dans `ci.yml` (Différé).
- **D7 Spec et plan du 13/12 archivés** sous `docs/specs/` et `docs/plans/` (numéro 008), comme
  les cycles précédents ; la case non cochée du todo archivé reste telle quelle.

## Commandes

```
Tests du dépôt (Kaizen) : node /opt/data/projects/dojo/plugins/kaizen/scripts/kaizen.mjs verify
Test de ce changement   : node --test .github/checks/
Web                     : npm --prefix apps/web test | run lint | run build
```

## Structure touchée

```
.github/workflows/update-data.yml   permissions + step Checkout + ligne git commit
.github/checks/data-push.test.mjs   nouveau : vérifications YAML + simulation du step de commit
README.md                           section « Clé de déploiement du robot de données »
.kaizen/config.json                 (prévu : verify.test += node --test .github/checks/ ; non fait, D8)
tasks/check-unchanged.mjs           vérification ponctuelle de R3 contre abc8ca2 (archivée avec le plan)
```

## Style

Commentaires de workflow en anglais (convention des fichiers existants), README en français.
Exemple attendu :

```yaml
      - name: Checkout
        uses: actions/checkout@v5
        with:
          # Deploy key (write) so the push below bypasses the branch rule on main.
          ssh-key: ${{ secrets.DATA_PUSH_KEY }}
          # Keeps core.sshCommand in the local git config: the commit step pushes with it.
          persist-credentials: true
```

## Limites

- **Toujours** : `kaizen verify` vert avant chaque commit ; test rouge avant vert ; diffs de
  workflow relus ligne à ligne.
- **Demander d'abord** (ici : différer) : toute modification d'un autre workflow, d'une
  dépendance npm, de la configuration GitHub (règles, environnements, secrets).
- **Jamais** : lire, afficher ou committer la valeur du secret ; pousser sur `main` ; `--force` ;
  rendre la CI non bloquante ; affaiblir un test.

## Hors périmètre

- Site, données, scripts de données (`apps/web/**`) : aucune modification.
- Pose de la règle de branche et de l'exemption : Hermes, après la fusion. Conséquence à
  connaître (déduite de la fréquence des commits du robot, non mesurée) : si la règle exige des
  branches à jour avant fusion, chaque commit du robot (1 à 2 par jour) rendra les PR ouvertes
  obsolètes et relancera leur CI après mise à jour.
- Nouveau service, nouveau jeton, PAT, GitHub App : non.

## Différé (V2)

- **Secret d'environnement restreint à `main`** *(risque principal, recommandé)*. Un secret
  Actions de dépôt est lisible par tout workflow lancé depuis **n'importe quelle branche** du
  dépôt (pas les forks). Quiconque peut pousser une branche (un agent compris) peut écrire un
  workflow qui exfiltre `DATA_PUSH_KEY`, puis pousser sur `main` en contournant la règle. Parade :
  déplacer le secret dans un environnement (`data-push`) dont les branches de déploiement sont
  limitées à `main`, et ajouter `environment: data-push` au job. Différé : configuration GitHub
  côté Hermes + changement du job, à décider par Angelo.
- **Clé exposée au code tiers du job** *(constat de revue, à trancher par Angelo)*. Avec
  `persist-credentials: true`, la clé privée reste sur le disque du runner pendant `npm ci`,
  `npm test`, les scripts de données et `npm run build` : une dépendance npm compromise
  (postinstall) pourrait l'exfiltrer. Avant, le même code voyait un `GITHUB_TOKEN` en écriture,
  mais qui expire avec le job ; la clé, elle, n'expire pas et sera l'exemption de la règle.
  Options : (a) accepter et garder tel quel ; (b) job séparé `needs: update-and-deploy` qui fait
  seul le checkout `ssh-key` et le push, les 2 fichiers transmis par artefact (aucun npm à côté
  de la clé, un job de plus, casse R3). Non fait ici : la demande fixe le mécanisme (checkout
  `ssh-key` dans le job existant).
- Brancher `node --test .github/checks/` dans `ci.yml` (garde permanente contre la perte de
  `ssh-key`).
- `js-yaml` en devDependency explicite de `apps/web`.

## Questions ouvertes

Aucune bloquante. À trancher par Angelo après lecture : le secret d'environnement (Différé n° 1).
