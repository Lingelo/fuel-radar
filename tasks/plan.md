# Plan : le robot de données pousse sur `main` avec sa propre clé

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 22/12/2026).
Plan précédent archivé :
[`docs/plans/2026-12-13-008-corrections-rapport-plan.md`](../docs/plans/2026-12-13-008-corrections-rapport-plan.md).

## Vue d'ensemble

Trois changements dans un seul workflow (`update-data.yml` : `permissions.contents`, `with` du
checkout, ligne `git commit`), un test permanent qui verrouille ces invariants et exécute le step
de commit dans un dépôt jetable, une vérification ponctuelle « rien d'autre ne change » contre la
base `abc8ca2`, une section README. Le push SSH réel n'est testable qu'après la fusion (P1-P3 de la
spec) : aucune clé n'est disponible ici, et il ne faut pas en lire une.

## Dépendances

```
T1 test rouge (.github/checks)  ──►  T2 workflow (vert)  ──►  T3 check-unchanged (R3)
                                                         └──►  T4 README
                                                                  │
                                                                  ▼
                                                     Checkpoint final (S1-S12)
```

## Décisions d'architecture (rappel, détail dans la spec § Décisions)

- `ssh-key` + `persist-credentials: true` au checkout du seul job qui pousse (D2).
- `[skip ci]` dans le **corps** du commit, sujet inchangé (D1) : pas de cascade `deploy.yml` /
  `ci.yml`, aucun autre workflow touché.
- `contents: read` (D3) ; panne bruyante acceptée si la clé est invalide (D4).
- Test sous `.github/checks/`, `js-yaml` résolu depuis `apps/web` via `createRequire` (D5).

## Détail technique du test (T1)

- **Lecture** : `DATA_PUSH_WORKFLOW` ou `.github/workflows/update-data.yml` ; YAML via
  `createRequire(new URL('../../apps/web/package.json', import.meta.url))('js-yaml')`. Absent →
  `assert.fail('js-yaml introuvable : lancer npm ci dans apps/web')`.
- **Invariants statiques** (un `test()` par invariant, message d'échec qui nomme l'exigence) :
  1. un seul step, tous workflows confondus, dont le `run` contient `git push`, et il est dans
     `update-data.yml` › `update-and-deploy` (S1) ;
  2. le step `actions/checkout` de ce job a `with['ssh-key'] === '${{ secrets.DATA_PUSH_KEY }}'`
     et `with['persist-credentials'] === true` (S2) ;
  3. deux tests distincts (S3, R5) : **3a** `DATA_PUSH_KEY` apparaît exactement une fois dans le
     texte de `.github/workflows/**`, comme valeur de `with['ssh-key']` (rouge sur la base : 0
     occurrence) ; **3b** jamais dans un `run` ni un `env` (vert sur la base) ;
  4. `permissions.contents === 'read'`, `pages`/`id-token` `write`, `actions` `read` (R4) ;
  5. la ligne `git commit` du step de commit garde le sujet
     `chore: update brands cache & country history $(date -u +%Y-%m-%dT%H:%M:%SZ)` et ajoute
     `-m "[skip ci]"` (S6, partie statique).
  Le fichier de `DATA_PUSH_WORKFLOW` remplace seulement `update-data.yml` dans le lot lu.
- **Simulation** (S6-S8) : le `run` du step « Commit brands cache and country history if
  changed » est extrait du YAML et lancé par `bash -e <fichier>` (shell par défaut d'un `run:`
  sans `shell:` sur Linux), `cwd` = `apps/web` d'un clone jetable dans `mkdtemp`. Environnement
  isolé : `GIT_CONFIG_GLOBAL=/dev/null`, `GIT_CONFIG_NOSYSTEM=1`, `HOME` jetable,
  `GIT_TERMINAL_PROMPT=0`. Remote = dépôt `--bare` local. Cas :
  1. **push direct** : fichiers de données modifiés → sortie 0, le remote a un commit de plus,
     sujet conforme au motif `^chore: update brands cache & country history \d{4}-…Z$`, corps
     contenant `[skip ci]`, auteur `github-actions[bot]` ;
  2. **course** : un autre clone pousse un commit (autre fichier) après le clone du robot, et un
     fichier suivi est modifié sans être ajouté (`--autostash`) → sortie 0, « Push rejected »
     dans la sortie, les deux commits sur le remote, le fichier non ajouté toujours modifié ;
  3. **conflit** : l'autre clone modifie `public/data/history-countries.json` → sortie 1,
     `::warning::Could not push`, aucun rebase en cours (`.git/rebase-merge` absent), remote
     inchangé ;
  4. **rien à committer** → sortie 0, « No brand or history changes », remote inchangé.
  Nettoyage du dossier jetable en `after()` même en échec.

## Risques et parades

| Risque | Impact | Parade |
|---|---|---|
| Push par deploy key → `deploy.yml` et `ci.yml` relancés à chaque commit du robot | Élevé (verrou `pages`, déploiement de bornes en attente remplacé) | `[skip ci]` (D1), vérifié après fusion (P2) ; repli : en fin de sujet |
| `[skip ci]` ignoré dans le corps du message | Moyen | P2 le détecte au premier commit ; repli d'une ligne |
| Clé révoquée ou invalide → checkout en échec, aucune publication | Élevé mais volontaire | Procédure README « nouvelle clé d'abord » (D4) ; run rouge visible |
| Secret de dépôt lisible depuis toute branche du dépôt → exfiltration puis push sur `main` hors règle | Élevé (sécurité) | Différé n° 1 de la spec (secret d'environnement limité à `main`), signalé à Angelo |
| `actions/checkout@v5` différent du code lu (`main`) | Faible | Relire le `action.yml` / la doc de la v5 au build (T2) |
| `js-yaml` transitif disparaît d'`apps/web/node_modules` | Faible | Échec explicite du test ; Différé n° 3 |
| Simulation dépendante de la version de git (messages « Push rejected » viennent du script, pas de git) | Faible | Assertions sur nos propres `echo` et sur l'état du remote, pas sur la sortie de git |

## Questions ouvertes

Aucune bloquante (headless). Pour Angelo : secret d'environnement (Différé n° 1 de la spec).
