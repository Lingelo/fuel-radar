# Plan : la source de secours espagnole n'est plus refusée à tort

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 24/12/2026).
Plan précédent archivé (lot #57, fusionné ; la case S10 y est restée décochée) :
[`docs/plans/2026-12-23-013-heure-exacte-releves-plan.md`](../docs/plans/2026-12-23-013-heure-exacte-releves-plan.md).

## Vue d'ensemble

Le contrôle du classeur change d'ensemble : il mesure la part des stations **publiées** retrouvées, plus
la part des lignes inconnues. Autour de lui : garder les absentes avec leur vraie date, dire quoi lancer
quand une validation manuelle est nécessaire, écrire les nombres dans le résumé.

```
classeur ──> matchStationIds ──> buildSpainGroups ──> contrôles sur le neuf ──> + absentes gardées ──> runCountry
   ▲           (T1 : A3)                               plancher, âge,            (T3 : A4)              ratio, provinces
   │                                                   couverture (T1, T4)                              (T5 : commande)
référence = site en ligne <───────────────── publication suivante <───────────────────────────────────────┘
                                                         │
                                                         ├─> generate-history-countries (T2)
                                                         └─> résumé du job (T6)
```

## Décisions d'architecture

- **La couverture se compte par position seulement.** L'adresse rattrape 96 % d'une référence décalée : elle
  donne un identifiant, pas une preuve.
- **Les contrôles passent avant l'ajout des absentes.** Dans l'ordre inverse, les anciennes stations
  masqueraient un classeur partiel et une province perdue.
- **Les absentes restent dans la référence suivante**, donc au dénominateur : une perte lente et cumulée
  finit par être vue. C'est pourquoi `accept_count_change` doit les retirer.
- **`keepMissingStations` est pure et vit dans `geoportal-xls.mjs`** : elle ne concerne que cette source.
  `runCountry`, commun aux trois pays, ne change que son message.
- **T2 passe avant T3** : dès qu'une station gardée porte un `d` ISO, l'historique national perdrait ses
  points du jour.

## Ordre des tâches

| Tâche | Contenu | Dépend de |
|---|---|---|
| T1 | Couverture par position, contradiction, seuil de 99 % | — |
| T2 | L'historique national lit un `d` ISO | — |
| | *Point de contrôle : le classeur du 23/12 serait accepté* | T1, T2 |
| T3 | Absentes gardées sept jours avec leur vraie date | T1, T2 |
| T4 | `accept_count_change=ES` accepte une vraie baisse | T3 |
| | *Point de contrôle : données* | T3, T4 |
| T5 | Le refus donne la commande à lancer | T4 |
| T6 | Les nombres dans le résumé du job | T3 |
| T7 | Documentation et mesure réelle | T4, T5, T6 |
| T8 | Vérification finale | toutes |

T1 vient d'abord : c'est le correctif, et le point le plus risqué. T1 et T2 sont indépendantes. T5 et T6
aussi, une fois T4 faite. Le reste est séquentiel (`spain-sources.mjs` est commun à T1, T3 et T4).

Entre T1 et T3, une station absente est retirée, comme aujourd'hui : aucun état intermédiaire ne publie une
fausse date.

## Risques

| Risque | Impact | Parade |
|---|---|---|
| Ancien prix affiché avec la date du jour | Fort | Instant ISO obligatoire, sinon retirée ; test de deux runs le même jour, lu par `priceAge` (T3) |
| Référence décalée acceptée grâce aux adresses | Fort | Couverture par position ; test avec adresses uniques et intactes (T1) |
| Province perdue masquée par les stations gardées | Fort | Rien n'est gardé dans une province sans station fraîche ; test à travers `runCountry` (T3) |
| Points d'historique perdus sans message | Moyen | T2 avant T3, test sur le script réel |
| Seuil de 99 % trop strict, Espagne de nouveau figée | Moyen | Marge de 6 mesurée ; sortie par `accept_count_change` (T4), écrite dans le message (T5) |
| Message découpé par le résumé (séparateur « ; ») | Faible | Test de `splitSourceReasons` sur le vrai message (T5) |
| Geoportal injoignable depuis GitHub | Moyen | Hors de notre contrôle : « répond par moments ». Le run suivant réessaie |

## Preuve en conditions réelles

La sonde de T7 télécharge le vrai classeur et le compare au site en ligne, sans rien écrire. La preuve
finale est le premier run GitHub après la fusion : résumé avec la section du classeur, et
`countries.ES.status` à `ok` dans `meta.json`. Elle ne peut pas être obtenue avant la fusion.

## Questions ouvertes

Voir la spec : durée de sept jours ; récupération des 1 371 stations officielles (lot séparé).
