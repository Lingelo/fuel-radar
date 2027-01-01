---
title: "Un garde-fou trop strict fige de bons prix"
date: 2027-01-01
category: logic-errors
module: robot de données carburants
problem_type: logic_error
component: background_job
symptoms:
  - Un pays garde ses anciens prix alors que sa source répond
  - Le robot refuse un fichier officiel pourtant complet
root_cause: logic_error
resolution_type: code_fix
severity: high
tags: [garde-fou, espagne, geoportal, prix-figes, validation, source]
files: ["apps/web/scripts/lib/validate.mjs", "apps/web/scripts/lib/geoportal-xls.mjs", "apps/web/scripts/lib/spain-sources.mjs"]
---

# Un garde-fou trop strict fige de bons prix

## Problem
Un contrôle fait pour refuser de mauvaises données peut aussi refuser les bonnes. Le pays garde alors ses anciens prix.

## Symptoms
- Les prix espagnols sont restés figés à partir du 21/12/2026 : le classeur de secours était refusé à chaque passage.

## What didn't work
- Juger le classeur sur la part de ses lignes reconnues. Les lignes inconnues étaient surtout des stations que nous n'avions jamais publiées, pas des pertes.

## Solution
- PR #58 : compter les stations **déjà publiées** retrouvées dans le classeur (`MIN_COVERAGE`).
- PR #59, même famille : une clé née d'un champ mal saisi (`PT-outros`) n'est plus obligatoire, sa disparition ne peut plus bloquer le pays.

## Why it works
Le risque à éviter est de perdre ce que le site montre déjà. C'est donc cela qu'il faut mesurer, pas la ressemblance du fichier avec nos données.

## Prevention
Avant d'ajouter ou de durcir un contrôle :
1. le lancer sur le vrai fichier du jour, pas seulement sur un fichier fabriqué (`node apps/web/scripts/test/tools/probe-es-geoportal.mjs` pour l'Espagne) ;
2. écrire ce qui le débloque quand le changement est réel, et le dire dans le message de refus (`acceptCountChangeHint`).
