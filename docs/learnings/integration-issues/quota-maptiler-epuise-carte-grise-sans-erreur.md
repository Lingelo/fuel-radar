---
title: "Quota MapTiler épuisé : carte grise sans erreur visible"
date: 2027-01-01
category: integration-issues
module: fond de carte
problem_type: integration_issue
component: frontend
symptoms:
  - Fond de carte gris alors que les stations et les prix s'affichent
  - Aucun événement d'erreur sur les tuiles
root_cause: wrong_api
resolution_type: documentation_update
severity: medium
tags: [maptiler, quota, tuiles, leaflet, carte-grise, "403"]
files: ["apps/web/src/lib/tiles.ts"]
---

# Quota MapTiler épuisé : carte grise sans erreur visible

## Problem
Quand le quota gratuit de MapTiler est épuisé, le fond de carte devient gris et rien ne le signale. **Ce n'est pas corrigé** : cette leçon évite de refaire l'enquête.

## Symptoms
- Le 24/12/2026 au soir, 51 tuiles sur 51 répondaient 403.

## What didn't work
- Écouter l'erreur de chargement des tuiles. Le 403 contient une vraie image PNG de 512 × 512 : le navigateur la charge et déclenche `load`, pas `error`.
- Basculer aussi sur un délai dépassé : hors réseau, cela retire des rues déjà affichées.

## Solution
Lire le statut avec `fetch` : la réponse autorise la lecture (`access-control-allow-origin: *`), donc le 403 est visible. Mesuré sur le site en ligne le 25/12/2026.

## Why it works
Seul le statut HTTP distingue une tuile refusée d'une vraie tuile.

## Prevention
- Devant une carte grise, regarder d'abord les statuts de `api.maptiler.com`, avant de chercher un bug d'affichage.
- Pour un fond de secours, ne basculer que sur un refus explicite. Un essai non fusionné existe : branche `usine/fond-de-carte-secours`.
