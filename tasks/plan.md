# Plan : une panne n'est plus une zone vide, un faux département ne bloque plus un pays

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 24/12/2026).
Plan précédent archivé (lot #58, fusionné ; la case S11 de sa vérification finale y est restée décochée) :
[`docs/plans/2026-12-24-014-secours-espagnol-refuse-a-tort-plan.md`](../docs/plans/2026-12-24-014-secours-espagnol-refuse-a-tort-plan.md).

## Vue d'ensemble

Deux volets indépendants : l'application lit mieux les réponses de l'hébergeur (T1 à T6), le robot ne rend
obligatoires que les vrais départements (T7 à T9).

```
Application
  réponse HTTP ──> readDataFile (T1) ──> data.ts, deptIndex.ts (T1)
                        │                     ├──> rayon + vue ──> puce, liste (T2, T3)
                        │                     ├──> fiche + historique (T4)
                        │                     └──> favoris, tendances, méta (T5)
                        └──> ev.ts ──> bornes (T6)

Robot
  champ brut ──> clé sûre (T8) ──> validateCountry : clés officielles seules obligatoires (T7)
                                        └──> publication ──> clés non officielles : statut ──> résumé (T9)
```

## Décisions d'architecture

- **Le module de lecture ne connaît que HTTP.** `dataFile.ts` dit « trouvé », « inexistant », ou lève. Le cache
  et la dernière bonne copie restent dans `data.ts`.
- **La copie du navigateur entre dans le cache mémoire avec une génération impossible (`-1`).** Elle est donc
  visible par la fiche (`loadedDepartments`), mais toujours relue sur le réseau.
- **T1 ajoute les lectures avec statut à côté des anciennes** (`readX` à côté de `fetchX`, comme
  `readDepartment` et `fetchDepartment` aujourd'hui). T2, T4 et T5 retirent celles qu'elles remplacent : le
  projet compile à chaque étape.
- **`stale` s'ajoute à `failed`, sans le remplacer.** Les tests actuels de `loadFiles` restent valables.
- **Listes officielles dans `config.mjs`**, module sans dépendance interne. Importer `ES_PROVINCE_CODES` dans
  `validate.mjs` créerait un cycle (`geoportal-xls` → `iberia` → `validate`). Un test garantit l'égalité.
- **Le filtre porte sur les clés précédentes seulement.** Le jeu neuf n'est ni trié ni amputé.

## Ordre des tâches

| Tâche | Contenu | Dépend de |
|---|---|---|
| T1 | Lecture : absent, échec, dernière bonne copie | — |
| T2 | Rayon et vue : états « échec » et « derniers prix connus » | T1 |
| T3 | Carte et liste : puce, « Réessayer », cadrage | T2 |
| | *Point de contrôle : la carte ne ment plus* | T1 à T3 |
| T4 | Fiche station et historique | T1, T3 |
| T5 | Favoris, tendances, méta | T3 |
| T6 | Bornes | T1, T3 |
| | *Point de contrôle : application* | T4 à T6 |
| T7 | Seules les clés officielles sont obligatoires | — |
| T8 | Clés sûres pour les champs abîmés | T7 |
| T9 | Devenir des stations, dans le résumé du job | T7, T8 |
| | *Point de contrôle : robot* | T7 à T9 |
| T10 | Parcours de bout en bout et documentation | toutes |
| T11 | Vérification finale | toutes |

T1 vient d'abord : tout le volet application en dépend. Le volet robot (T7 à T9) peut se faire en parallèle ;
les deux volets n'ont aucun fichier en commun.

Entre T1 et T3, un échec du rayon reste invisible dans la liste, comme aujourd'hui. Aucun état intermédiaire
n'est pire que l'actuel.

## Risques

| Risque | Impact | Parade |
|---|---|---|
| Une vraie absence devient une erreur (ES et PT n'ont pas d'historique par station) | Fort | 404 = absent, testé pour stations et historiques (T1, T4) |
| Anciens prix pris pour des prix du jour | Fort | Puce « derniers prix connus » ; chaque prix garde sa date ; copie jamais marquée fraîche (T1, T3) |
| Rafale de requêtes vers un hébergeur en panne | Moyen | Avec copies, un déplacement dans les mêmes fichiers ne relance rien (T2) |
| Cadrage perdu après « Réessayer », ou carte qui saute en arrière | Moyen | Règle de D5 dans une fonction pure testée (T3), vérifiée en bout en bout (T10) |
| Un vrai département disparu passe inaperçu | Fort | Tests de refus pour les trois pays, parasite et vrai disparus ensemble (T7) |
| Faute de frappe vers une clé d'outre-mer | Moyen | Règle de latitude (T8) ; sortie manuelle par `accept_count_change=FR` |
| `MapScreen.tsx` (1 457 lignes) touché par T3 et T6 | Faible | Tâches séquentielles, logique dans les modules purs |
| Chromium impossible à installer ici | Moyen | Logique testée par `node --test` ; la CI lance le bout en bout ; case laissée décochée |

## Preuve en conditions réelles

Une vraie erreur 503 de l'hébergeur ne se provoque pas : la preuve est le parcours dans Chromium avec une
réponse 503 simulée (T10). Côté robot, le premier run après la fusion doit publier les trois pays, sans
section « clés non officielles » (aucune en ligne le 24/12/2026).

## Questions ouvertes

Voir la spec : ajout des bornes (D6), règle de latitude (D11).
