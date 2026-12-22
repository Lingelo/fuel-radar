# Todo : corrections du rapport du 12/12/2026

- [x] T1 Rayon : liste, « moins cher » et libellé sur le même ensemble (R1)
- [x] T2 Cadrage sur la position et les stations proches (R2)
- [x] T3 Fraîcheur unique de la disponibilité + planification (R3)
- [x] T4 Réseaux par nom + nouveaux réseaux + dédoublonnage (R4)
- [x] T5 Bonus : couleurs par carburant, dates sans heure, recherche communes (R5)
- [x] T6 Lint (0 erreur, 15 avertissements comme avant), 225 tests, build ; mesures avant/après
- [ ] Vérification visuelle 375 / 1280 px dans un navigateur (pas de navigateur headless ici)

## Écarts déclarés au SPEC (figé)

- R4 « PDC et compteurs additionnés » : addition seulement dans une même famille d'ids
  eMI3, entre puissances différentes, ids à 1 point ou bornes de noms distincts d'un même
  opérateur ; ailleurs, le plus grand enregistrement. Raison mesurée sur les tuiles FR du
  12-13/12 : Ionity `FRIONE`/`FRIOYP`, Zunder `ESZUNP`/`FRZUNP`, Eranovum (deux entités,
  4 + 4 à 180 kW) publient les mêmes points deux fois. Points FR après fusion : 47 805
  (somme naïve) → 45 834 avec la règle retenue ; 1 210 enregistrements fusionnés en 931 sites.
- R4 conditions ajoutées : itinéraire inversé (« Toulouse-Bayonne » / « Bayonne-Toulouse »)
  et aire poids lourds ≠ aire voitures (Vianeo, Milence, TotalEnergies) : jamais fusionnés.
- Audit manuel : ~90 groupes relus (Ionity, Carrefour, Le Plein Tarnais, Eranovum, Tohmo,
  Bump, Milence, Sowatt, Soregies, Zunder, Monta, groupes ≥ 8, groupes à plus de 20 m).
- R4 périmètre : dédoublonnage limité aux ids eMI3 de la source FR. ES (registre, une
  entrée par borne) et PT (objets OSM) n'ont pas de famille d'ids : 242 et 16 fusions
  auraient sous-compté des bornes distinctes (Endesa X Way, Powerdot).
- R2 : cadrage une fois par position ET par mode (carburant / bornes), pas seulement par position.
- Cas ambigus : Tohmo (2 UUID à 300 kW, 3 points chacun, même point → additionnés, 6),
  Eranovum Tarnos (deux fiches France SAS de noms différents → 4, probablement 2).
