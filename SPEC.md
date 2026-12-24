---
risk: routine
status: approved
date: 2026-12-24
---

# Spec : la source de secours espagnole n'est plus refusée à tort — V1

> Portes SPEC et PLAN validées d'avance par Angelo (mode headless, 24/12/2026). Les choix ont été
> tranchés sans question ; chacun porte son trade-off (§ Décisions).
> Spec précédente archivée (lot #57) :
> [`docs/specs/2026-12-23-heure-exacte-releves-spec.md`](docs/specs/2026-12-23-heure-exacte-releves-spec.md).

## Objectif

Depuis le 21/12/2026, les prix espagnols sont figés. Depuis GitHub, l'API du ministère est injoignable.
Le classeur officiel du Geoportal répond par moments, mais le robot le refuse : « 1482 of 11385 stations
could not be matched to a station id (max 5 %) ». Le contrôle compte les stations que nous ne
connaissons pas, alors qu'il doit compter celles que nous avons perdues.

Pour qui : les conducteurs qui traversent l'Espagne.

Résultat attendu :

1. un classeur qui contient nos stations publiées est accepté, même avec beaucoup de lignes inconnues ;
2. une référence fausse ou vieillie, ou un classeur partiel, reste refusé ;
3. aucun identifiant n'est inventé, aucun ancien prix ne reçoit une nouvelle date ;
4. le résumé du job donne les nombres et, si une validation manuelle est nécessaire, la commande à lancer.

## Constats

Mesures du 24/12/2026 : classeur `Fecha` 24/12/2026 02:00 (HTTP 200 depuis cette machine, 7 902 720
octets, 11 569 lignes), rapproché avec le code de `main` (`e54cf40`).

| Référence | Stations | Retrouvées par position | Part | Seulement par adresse |
|---|---|---|---|---|
| Site en ligne (relevé du 21/12) | 9 920 | 9 904 | 99,84 % | 0 |
| Fichiers du dépôt (14/07, 5 mois) | 11 355 | 11 166 | 98,34 % | 1 |
| Site en ligne, latitudes décalées de 11 m | 9 920 | 0 | 0 % | 9 517 |
| Site en ligne, latitudes décalées de 111 m | 9 920 | 0 | 0 % | 9 519 |

- **C1 — Le bon ensemble est quasi complet.** 9 904 stations publiées sur 9 920 sont dans le classeur.
  Pour les 9 904, le code postal **et** l'adresse concordent.
- **C2 — La demande dit « jamais publiées » : c'est inexact pour la plupart.** Sur les 1 486 lignes sans
  identifiant, 1 371 ont un identifiant officiel dans nos fichiers du 14/07 (même code postal pour
  1 369). Les stations du 14/07 absentes du site sont surtout des enseignes à bas prix : Plenergy 280,
  Ballenoil 153, Petroprix 87. Cela ne change pas le correctif demandé. Voir Hors périmètre, 1.
- **C3 — Une station retirée est perdue jusqu'au retour de l'API.** L'identifiant vient seulement de la
  publication en ligne (`loadSpainReference`). Une station absente du classeur pendant une heure, puis
  retirée, ne peut plus être reconnue l'heure suivante. La référence rétrécit et le contrôle suivant se
  mesure à une référence déjà rétrécie. *C'est une cause possible de C2, non vérifiée : les journaux des
  runs n'ont pas pu être lus.*
- **C4 — Compter les stations retrouvées par adresse masquerait une référence décalée.** Décalée de 11 m,
  elle donne encore 9 517 identifiants par l'adresse (95,9 %).
- **C5 — Une date au jour près peut être « redatée » par l'écran.** `d` est un jour. Quand ce jour est
  celui de `meta.countries.ES.lastUpdate`, l'app affiche l'heure de `lastUpdate` (`priceAge.ts`,
  `spanishInstant`). Une station vue à 03:00, gardée dans une publication de 20:00, serait affichée
  « à 20:00 ».
- **C6 — L'app lit déjà un `d` ISO complet** (`priceAge.ts`, `stationHistory.ts`, `Time.kt` avec suffixe
  `Z`). `generate-history-countries.mjs` ne le lit pas : un `d` ISO du jour passe devant le jour seul, la
  date devient invalide et les points ES et ALL du jour sautent sans message.
- **C7 — Retour de l'API.** Le classeur du 24/12 contient 11 390 stations publiables (9 904 + 1 486 ; les
  autres n'ont pas de prix pour nos carburants) : la hausse attendue est d'environ ×1,15. Au pire, avec les
  11 567 stations citées par la demande, ×1,17. Les deux passent (limite 1,2). La hausse serait refusée si la
  publication passait sous 9 492 stations (9 640 au pire). Le message actuel donne les nombres, pas la
  commande.
- **C8 — Les 16 stations perdues** n'ont aucune ligne à moins de 110 m : aucune n'est présente sans prix.
- Suite de départ : 421 tests, tous verts.

## Décisions (tranchées en headless, avec leur trade-off)

- **A1 — Ce qu'on mesure.** Couverture = stations publiées retrouvées **par position** (≤ 2 m) et
  publiables, divisées par le nombre de stations de la référence. Les lignes inconnues n'entrent pas dans
  le calcul.
  - Une station retrouvée par l'adresse seule garde son identifiant, mais ne prouve pas que la référence
    est bonne (C4).
  - Une référence vide est refusée.
- **A2 — Seuil : 99 %.** Le site en ligne perd 0,16 % en trois jours : marge de 6. Les fichiers du dépôt,
  vieux de cinq mois, perdent 1,66 % : refusés. 98 % les accepterait.
  - *Trade-off :* si l'API reste coupée plusieurs mois, l'usure naturelle finit par faire refuser le
    classeur. A5 donne la sortie.
  - *Changement assumé :* la référence du dépôt, acceptée hier (2 % de lignes inconnues), est refusée
    aujourd'hui. Elle ne sert que si le site en ligne est injoignable.
- **A3 — Contradiction : pas d'identifiant.** Une ligne trouvée par position dont le code postal **et**
  l'adresse contredisent la référence n'a pas d'identifiant et ne compte pas comme retrouvée. Cela détecte
  une référence dont les coordonnées ont glissé d'une ligne. Mesure : 0 cas sur 9 904. Une référence sans
  code postal (CSV tiers) n'est pas concernée.
- **A4 — Station publiée absente : gardée sept jours au plus, avec sa vraie date.** Raison : C3. La retirer
  la ferait disparaître jusqu'au retour de l'API pour une seule heure d'absence. Règles :
  - seulement si la source utilisée est le classeur et si la référence vient du site en ligne. Si l'API
    répond, une station absente l'est vraiment ;
  - son `d` devient l'instant réel de son relevé, en ISO `…Z` : déjà ISO, il est recopié ; jour seul, il
    est converti si le `lastUpdate` précédent tombe ce jour-là à Madrid. **Instant inconnu : retirée**, car
    un jour seul pourrait être redaté (C5) ;
  - plus de sept jours avant le nouveau relevé : retirée. L'app alerte déjà au-delà de 72 h ; sept jours
    couvrent une absence passagère sans garder longtemps une station fermée ;
  - présente dans le classeur (même position, même code postal et même adresse) mais sans prix ou en vente
    restreinte : retirée, le ministère ne publie plus son prix ;
  - province sans aucune station fraîche : rien n'y est gardé. Sinon les anciennes stations masqueraient
    la province perdue au contrôle « départements manquants » ;
  - l'ajout se fait **après** les contrôles (plancher, âge, couverture), qui portent sur le neuf.
  - *Trade-off :* une station fermée reste visible jusqu'à sept jours, avec sa date.
- **A5 — `accept_count_change=ES` accepte aussi une vraie baisse.** Pour ce run seulement, le seuil passe de
  99 % à 95 % et les stations absentes sont **retirées**, sinon le run suivant serait refusé de nouveau.
  - Sans cela, une fermeture réelle de 1,2 % figerait l'Espagne sans issue : le défaut que l'on corrige.
  - Sous 95 %, rien ne lève le refus : classeur partiel ou référence fausse. 95 % est l'ancien ordre de
    grandeur (5 % d'écart au plus).
  - La position et A3 restent exigées.
  - **Seulement si la référence vient du site en ligne.** Celle du dépôt (98,34 %) reste à 99 %, avec ou sans
    l'option : sinon l'option ferait accepter une référence vieillie.
- **A6 — Le message donne la commande.** Refus pour nombre de stations ou province manquante (tous pays),
  et refus de couverture entre 95 et 99 % : « check the source, then run: gh workflow run update-data.yml
  -f accept_count_change=ES ». Sous 95 %, le message dit que l'option n'aide pas. Avec la référence du dépôt,
  pas de commande : le message dit que le site en ligne est injoignable et que le run suivant réessaiera.
  - La fourchette 0,8–1,2 ne change pas : la hausse attendue passe (C7).
  - Le run reste vert jusqu'à 48 h (décision du lot #54), avec l'avertissement et la section du résumé.
- **A7 — Trois nombres dans le résumé du job**, si le classeur est la source publiée : lignes sans
  identifiant sûr (non publiées), stations gardées (avec la date la plus ancienne), stations retirées.
  S'y ajoute la couverture. Ces nombres ne font échouer aucun job.
- **A8 — Tests existants qui changent.** Ils décrivent la règle à corriger. Aucun n'est retiré sans
  équivalent au moins aussi strict :

  | Test (`geoportal-xls.test.mjs`) | Avant | Après |
  |---|---|---|
  | `checkIdCoverage` | refus au-delà de 5 % de lignes inconnues ; vide accepté | 99 sur 100 accepté, 98 refusé ; vide **refusé** |
  | constante | `MAX_UNIDENTIFIED_RATIO` = 0,05 | `MIN_COVERAGE` = 0,99 ; `MIN_COVERAGE_ACCEPTED` = 0,95 |
  | `chain()` | option `maxUnidentifiedRatio: 0.1` qui desserre le contrôle | option supprimée : seuil de production |
  | « XLS refusé », `lowCoverage` | « 1 of 12 stations could not be matched » (une station nouvelle) | la même entrée est acceptée ; refus prouvé avec une référence dont une station sur douze manque |

## Exigences

- **R1 (`geoportal-xls.mjs`)** : `matchStationIds` applique A3 et compte `contradicted` ;
  `checkIdCoverage(idStats, { acceptCountChange, origin })` applique A1, A2 et A5. Les seuils sont justifiés en
  commentaire avec les mesures ci-dessus. Le pourcentage affiché est arrondi vers le bas : jamais
  « 99,0 % » pour un refus à 99 %.
- **R2 (`geoportal-xls.mjs`)** : fonction pure `keepMissingStations(...)` pour A4. Elle rend les stations
  gardées par province, leur nombre, la date la plus ancienne et le nombre de retirées. Elle ne modifie
  pas la référence. Une station gardée est publiée avec ses champs d'origine, `d` excepté : aucun champ
  interne (clé de province) n'arrive dans les fichiers. Province : la clé du fichier publié si elle est connue, sinon le code postal ; sans
  l'une ni l'autre, retirée.
- **R3 (`spain-sources.mjs`, `process-data-iberia.mjs`)** : `fetchSpain` contrôle puis ajoute les stations
  gardées ; il reçoit `acceptCountChange` ; `maxUnidentifiedRatio` disparaît.
- **R4 (`generate-history-countries.mjs`)** : le jour est les dix premiers caractères de `d`.
- **R5 (`publish.mjs`, `validate.mjs`)** : A6. Les textes de `reasons` ne changent pas (tests exacts) ;
  aucun message ne contient « ; » entouré d'espaces, qui sépare les sources dans le résumé.
- **R6 (`meta.mjs`, `finalize-meta.mjs`)** : A7, par une fonction pure qui rend les lignes markdown.
- **R7 (documentation)** : en-têtes des modules, README racine, `apps/web/README.md`, description de
  l'entrée `accept_count_change` dans `update-data.yml` (texte seul).
- **R8 (inchangé)** : app web (`apps/web/src`), Android, `public/data`, ordre et budgets des sources, âge
  maximal de 6 h, étapes et droits des workflows.

## Commandes

```
Suite                 npm --prefix apps/web test
Un fichier            node --test apps/web/scripts/test/<nom>.test.mjs
Lint                  npm --prefix apps/web run lint
Types                 cd apps/web && npx tsc -b
Build                 npm --prefix apps/web run build
Tests du push         node --test .github/checks/
Mesure réelle         node apps/web/scripts/test/tools/probe-es-geoportal.mjs
```

## Structure touchée

```
apps/web/scripts/lib/geoportal-xls.mjs            A1-A5 : couverture, contradiction, stations gardées
apps/web/scripts/lib/spain-sources.mjs            branchement dans la chaîne
apps/web/scripts/lib/validate.mjs, publish.mjs    A6
apps/web/scripts/lib/meta.mjs, finalize-meta.mjs  A7
apps/web/scripts/process-data-iberia.mjs          passe acceptCountChange
apps/web/scripts/generate-history-countries.mjs   R4
apps/web/scripts/test/spain-coverage.test.mjs     nouveau : cas fabriqués, chaîne complète
apps/web/scripts/test/geoportal-xls.test.mjs      A8
apps/web/scripts/test/publish.test.mjs, meta.test.mjs, history-countries.test.mjs (nouveau)
apps/web/scripts/test/tools/probe-es-geoportal.mjs  nouveau : mesure réelle, sans écriture
README.md, apps/web/README.md, .github/workflows/update-data.yml (texte)
```

## Style de code

Celui du dépôt : modules purs, réseau injecté, commentaires en anglais qui donnent le **pourquoi**, titres
de tests en français.

```js
/**
 * Min share of the published stations the workbook must contain, BY POSITION.
 * Measured 24/12/2026: 99.84 % with the 3-day-old live reference, 98.34 % with
 * the 5-month-old checkout (must be refused), 0 % once shifted by 11 m.
 */
export const MIN_COVERAGE = 0.99;
```

## Stratégie de test

Cas fabriqués : classeurs BIFF8 construits en mémoire, plusieurs centaines de stations avec adresses
uniques, passés à `fetchSpain` avec les seuils de production.

- **Acceptés** : 15 % de lignes nouvelles ; 99 % retrouvées pile ; retour de l'API à ×1,17.
- **Refusés** : 10 % de stations publiées perdues ; 98 % ; référence décalée de 11 m avec adresses intactes ;
  coordonnées glissées d'une ligne ; référence vide.
- **Jamais redatée** : deux runs le même jour, l'instant de la station absente ne bouge pas, et
  `priceAge` rend cet instant et non celui du pays.
- **Retour** : une station absente puis revenue retrouve son identifiant et un prix neuf.
- **Retirées** : plus de sept jours, instant inconnu, présente sans prix, référence du dépôt.
- **Province sans station fraîche** : toujours refusée par `runCountry`.
- **98 % avec `accept_count_change`** : accepté, absentes retirées, et le run normal suivant passe.
- **Historique** : un `d` ISO du jour ne supprime pas le point ES ni le point ALL.

## Critères de réussite (chacun avec sa commande)

| # | Critère | Vérification |
|---|---|---|
| S1 | **Beaucoup de nouvelles** (15 %) : accepté, aucune n'est publiée, aucun identifiant hors de la référence | `node --test apps/web/scripts/test/spain-coverage.test.mjs` |
| S2 | **Beaucoup de perdues** (10 %) et 98 % : refusés ; 99 % : accepté | `node --test apps/web/scripts/test/spain-coverage.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs` |
| S3 | **Référence fausse** : décalée, glissée d'une ligne, vide → refusée | `node --test apps/web/scripts/test/spain-coverage.test.mjs apps/web/scripts/test/geoportal-xls.test.mjs` |
| S4 | **Absente jamais redatée** : instant réel gardé après deux runs du même jour ; retirée dans les cas d'A4 | `node --test apps/web/scripts/test/spain-coverage.test.mjs` |
| S5 | **Province perdue** : toujours refusée malgré les stations gardées | `node --test apps/web/scripts/test/spain-coverage.test.mjs` |
| S6 | **Retour de l'API** : 9 920 → 11 567 publié sans validation ; au-delà de ×1,2, refus avec la commande dans l'annotation et dans le résumé | `node --test apps/web/scripts/test/publish.test.mjs apps/web/scripts/test/meta.test.mjs` |
| S7 | **Vraie baisse** : 98 % refusé avec la commande, accepté avec l'option, run suivant accepté ; 94 % refusé même avec l'option ; référence du dépôt à 98 % refusée même avec l'option, sans commande dans le message | `node --test apps/web/scripts/test/spain-coverage.test.mjs` |
| S8 | **Résumé** : sans identifiant, gardées, retirées, couverture ; absent si la source est l'API ; le job reste vert | `node --test apps/web/scripts/test/meta.test.mjs` |
| S9 | **Historique** : point ES et point ALL présents avec un `d` ISO | `node --test apps/web/scripts/test/history-countries.test.mjs` |
| S10 | **Vrai classeur, vrai site** : accepté, couverture ≥ 99 %, nombres affichés | `node apps/web/scripts/test/tools/probe-es-geoportal.mjs` |
| S11 | **Périmètre** (R8) intact | `git diff --quiet $(git merge-base main HEAD) -- apps/web/src apps/android apps/web/public/data` |
| S12 | Suite, lint, types, build et tests du push verts | `npm --prefix apps/web test && npm --prefix apps/web run lint && (cd apps/web && npx tsc -b) && npm --prefix apps/web run build && node --test .github/checks/` |

S10 dépend du réseau : si le Geoportal ne répond pas, noter l'erreur exacte et ne pas cocher. Ce critère
ne tourne pas dans la CI.

## Limites (Toujours / Demander / Jamais)

- **Toujours :** test rouge avant le code ; un refus dit pourquoi, avec ses nombres ; en cas de doute sur un
  identifiant, ne pas publier la ligne.
- **Demander d'abord :** (en headless : trancher, noter dans la spec) changer la fourchette 0,8–1,2, l'ordre
  des sources ou le format des fichiers publiés.
- **Jamais :** inventer un identifiant ; donner une nouvelle date à un ancien prix ; ajouter une source non
  officielle ; lire ou afficher `DATA_PUSH_KEY` ; affaiblir un test ; pousser sur `main` ; `--force`.

## Hors périmètre (différé)

1. **Récupérer les 1 371 stations officielles** (C2) : compléter la référence avec les fichiers du dépôt.
   Mesuré : 11 272 stations au lieu de 9 904 (×1,14, sans validation manuelle), 3 stations perdues par
   ambiguïté. À décider par Angelo : c'est se fier à des identifiants vieux de cinq mois (code postal
   identique pour 9 827 des 9 828 stations communes). Le retour de l'API règle aussi ce point.
2. **Cause de la chute de 11 355 à 9 920 stations** : à lire dans les journaux des runs du 9 au 21/12.
3. **Joindre l'API depuis GitHub** : ni nouveau service, ni NAS (demande).
4. **Date du fichier national sur la fiche d'une station gardée** : `detailHeaderView` la masque quand
   l'instant du prix est connu. La ligne principale montre bien l'ancienne date. Pas de changement
   d'interface dans ce lot.

## Limites connues

- Une référence où seuls les identifiants seraient permutés, coordonnées et adresses intactes, n'est pas
  détectable sans une seconde source. La référence est notre propre publication : cas théorique.
- L'app Android lit un instant `…Z` comme une heure locale : écart d'une à deux heures sur l'âge d'une
  station gardée. Défaut existant pour `lastUpdate`.
- La moyenne nationale du jour inclut les stations gardées : environ 1 % des prix, sept jours au plus.

## Notes de construction (24/12/2026)

Choix faits en construisant, sans changer les décisions ci-dessus :

- **La couverture est contrôlée avant le plancher.** Avec une référence fausse, aucune ligne n'a
  d'identifiant : « 0 stations, below the floor » cachait la vraie cause.
- **Prix illisible n'est pas prix retiré (A4).** Une station listée avec un prix non plausible (« 15,99 »)
  est gardée avec son ancien relevé. Seuls une vente restreinte ou des prix tous vides la retirent.
- **Contradiction (A3) :** une voisine contraire au même point n'empêche pas de reconnaître la bonne
  station. La ligne est refusée seulement si toutes les stations du point la contredisent.
- **La commande n'est proposée que si l'option lève toutes les raisons (A6).** Un flux tronqué échoue au
  plancher et au ratio : la commande mènerait à un second refus.
- **Précision sur A2 :** l'usure ne s'accumule que si rien n'est publié. Quand le classeur passe
  régulièrement, les absentes quittent la référence au bout de sept jours.
- **S11 :** le `main` local de cette copie s'arrête au lot #52. La commande écrite compte donc le lot #57
  dans le diff. Le périmètre est vérifié contre `origin/main`.

## Questions ouvertes

Aucune qui bloque. À confirmer en revue : la durée de sept jours (A4) et la récupération des 1 371 stations
(Hors périmètre, 1).
