---
title: "Un test cassé bloque la publication des données"
date: 2027-01-01
category: workflow-issues
module: robots de données (GitHub Actions)
problem_type: workflow_issue
component: background_job
severity: high
applies_when:
  - Ajout d'une dépendance npm utilisée par un script de données
  - Test qui dépend de l'environnement (GITHUB_ACTIONS, fuseau, date du jour)
tags: [robot, tests, npm-ci, github-actions, publication]
files: [".github/workflows/update-*.yml", "apps/web/package.json", "apps/web/scripts/test/*.test.mjs"]
---

# Un test cassé bloque la publication des données

## Context
`update-data.yml` et `update-ev.yml` lancent toute la suite `npm test` avant de produire les données. Un seul test rouge, même sans rapport, arrête donc les prix des trois pays ou les bornes.

## Guidance
- Une dépendance ajoutée pour un robot concerne **tous** les robots : chacun doit faire `npm ci` avant `npm test`. Après la fusion, lancer chaque robot une fois, pas seulement celui que la PR touche.
- Un test qui lit la sortie d'un script doit passer en local **et** avec `GITHUB_ACTIONS=true` : `annotate` n'écrit pas le même préfixe dans les deux cas.

## Why it matters
- Le 10/12/2026, le robot des bornes a échoué (`ERR_MODULE_NOT_FOUND`) : la dépendance `xlsx`, ajoutée pour l'Espagne, n'y était pas installée (PR #51).
- Dans la PR #58, un test vert en local aurait été rouge sur GitHub et aurait arrêté les prix. Il a été corrigé avant la fusion.

## When to apply it
- À chaque nouvelle dépendance, et à chaque test d'un script de données.

## Examples
```sh
cd apps/web && npm test && GITHUB_ACTIONS=true npm test
```
