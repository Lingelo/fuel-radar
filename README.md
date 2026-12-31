# FuelRadar — monorepo

Comparateur de prix des carburants (France, Espagne, Portugal) alimenté par les données
ouvertes officielles. Seule l'application web est développée et publiée ; le code d'une application
Android est conservé dans le dépôt. Les deux partagent la **même source de
données** : des fichiers JSON statiques régénérés environ toutes les 2 h et servis par GitHub Pages.

## Structure

| Chemin | Application |
|---|---|
| [`apps/web`](apps/web) | PWA React/TypeScript/Vite déployée sur GitHub Pages — voir [`apps/web/README.md`](apps/web/README.md) |
| `apps/android` | App Android native (Kotlin / Jetpack Compose), *conservée, plus développée* (dernière modification : août 2026) |

Le web ne modifie pas la data : il la récupère au runtime via `fetch()` sur
`https://lingelo.github.io/fuel-radar/data/*.json`. L'app Android consomme **les mêmes URLs**
(aucune data embarquée). Ces URLs sont un contrat stable — voir le plan
[`docs/plans/2026-07-22-004-feat-monorepo-android-native-app-plan.md`](docs/plans/2026-07-22-004-feat-monorepo-android-native-app-plan.md).
La couche bornes de recharge ajoute des URLs sous `data/ev/` (tuiles par pays + `data/ev/meta.json`)
sans modifier les fichiers carburants existants — détail dans [`apps/web/README.md`](apps/web/README.md).

## Développement

```sh
# Web
cd apps/web && npm install && npm run dev

# Android (nécessite le SDK Android + JDK 17)
# cd apps/android && ./gradlew assembleDebug
```

## Déploiement

`apps/web` est déployé sur GitHub Pages via GitHub Actions
([`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)) ; la data est rafraîchie environ
toutes les 2 h ([`.github/workflows/update-data.yml`](.github/workflows/update-data.yml),
uniquement par GitHub : planification deux fois par heure à des minutes creuses, et
un job `freshness` saute le run si la publication en ligne a moins de 100 min). L'heure affichée dans l'app vient de `meta.json`. La CI
([`.github/workflows/ci.yml`](.github/workflows/ci.yml)) lance lint, tests et build sur chaque PR. Le
sous-chemin publié reste `https://lingelo.github.io/fuel-radar/`.

### Quand une source est en panne

**Chaque pays est publié seul** (`runCountry`, [`apps/web/scripts/lib/publish.mjs`](apps/web/scripts/lib/publish.mjs)).
Si sa source tombe ou si son jeu est refusé, le pays garde les fichiers **du site en ligne**, à
l'identique, et passe en `stale` dans `meta.json`. Les autres pays sont mis à jour et déployés
dans le même run. En Espagne et au Portugal, un plantage inattendu d'un pays (un bug, pas une
panne) n'empêche plus l'autre de tourner ; le script sort quand même en 1 et le déploiement est
refusé.

**Jamais de jeu vide ou partiel.** Un jeu est refusé :

- sous le plancher (FR 5 000, ES 5 000, PT 1 500 stations) ;
- hors de 0,8–1,2 fois le nombre de stations publié ;
- avec trop de prix ou une médiane non plausibles ;
- s'il **perd un département, une province ou un district officiel** de la publication précédente
  (clés de `dept-bbox.json` en ligne), même avec plus de 80 % des stations.

Si le site en ligne ne donne pas ses clés, ce dernier contrôle est sauté avec un avertissement.

**Clés officielles et autres clés.** Le nom de chaque fichier de stations est une clé. Seules les
clés officielles sont obligatoires d'une publication à l'autre : 101 départements français, 52
provinces espagnoles, 18 districts portugais (`OFFICIAL_KEYS`,
[`apps/web/scripts/lib/config.mjs`](apps/web/scripts/lib/config.mjs)). Une clé non officielle vient
d'un champ mal saisi dans la source : `00` (code postal illisible, ou d'outre-mer pour une station
de métropole), `ES-00` (province illisible), `PT-outros` (district absent). Elle peut disparaître
sans bloquer le pays.

Ses stations ne sont jamais perdues en silence :

- tant qu'elle existe, elles sont publiées et visibles sur la carte, à leur vraie position ;
- quand elle disparaît, la section « Clés non officielles » du résumé du job dit où chaque station
  est rangée, ou donne les identifiants des stations absentes des données publiées. Si l'ancien
  fichier en ligne ne peut pas être relu, elle dit « devenir inconnu ». Le run reste vert.

**Quand le changement est réel**, par exemple une province vraiment supprimée par la source, un run
manuel le valide. Le message de refus donne la commande, après vérification de la source :

```sh
gh workflow run update-data.yml -f accept_count_change=ES
```

L'option vaut pour ce run et ce pays. Elle lève le ratio et le contrôle des provinces, pas les
autres. Le message ne la propose que si elle suffit à débloquer le pays.

**Espagne : 5 sources, dans l'ordre** ([`apps/web/scripts/lib/spain-sources.mjs`](apps/web/scripts/lib/spain-sources.mjs)).
Chaque source a ses reprises et son budget ; l'Espagne entière a 17 min.

| # | Source | Budget |
|---|---|---|
| 1 | API officielle, `energia.serviciosmin.gob.es` | 5 min |
| 2 | Même API, hôte historique `sedeaplicaciones.minetur.gob.es` | 3 min |
| 3 | XLS officiel horaire, `geoportalgasolineras.es` | 3 min |
| 4 | API officielle province par province (`FiltroProvincia/01…52`) : 52 sur 52 ou rien ; la date retenue est celle de la province la plus en retard | 3 min |
| 5 | CSV tiers `preciosgasolina.es`, désactivé sauf `FUEL_ES_THIRD_PARTY=1` | 2 min |

La source 4 est sur le **même hôte** que la source 1. Elle n'aide que si c'est la réponse
complète, volumineuse, qui échoue, pas si l'hôte est injoignable. Son format est supposé
identique à celui de la réponse complète (`ListaEESSPrecio`, `Fecha`), sans vérification
depuis GitHub. S'il diffère, la source est refusée proprement.

**Le classeur (source 3) n'a pas d'identifiant de station**
([`apps/web/scripts/lib/geoportal-xls.mjs`](apps/web/scripts/lib/geoportal-xls.mjs)). Chaque ligne
reçoit celui de la station publiée au même endroit.

- **Accepté** si 99 % au moins des stations publiées y sont, à la même position. Une référence
  fausse ou vieillie, ou un classeur partiel, est refusé. Avec `accept_count_change=ES`, le seuil
  descend à 95 %, sauf si le site en ligne est injoignable.
- **Ligne inconnue** : comptée, pas publiée. Aucun identifiant n'est inventé.
- **Station publiée absente du classeur** : gardée sept jours au plus, avec son ancien prix et
  l'heure réelle de son relevé, jamais celle du nouveau. Elle est retirée si cette heure est
  inconnue, si le classeur la liste sans prix public, ou avec `accept_count_change=ES`.

Le résumé du job donne ces nombres. Pour savoir si le classeur passerait maintenant, sans rien écrire :
`node apps/web/scripts/test/tools/probe-es-geoportal.mjs`.

**Ce que dit le run.** La dernière étape, `Report failed sources` (`finalize-meta.mjs
--check-sources`), tourne après le déploiement :

- un pays non mis à jour dont les données publiées ont **48 h au plus** produit un
  avertissement et une section « Pays non mis à jour » dans le résumé du job (raison par
  source, date des données gardées, âge). Le run reste vert ;
- au-delà de 48 h, ou pour un pays sans statut, le run est **rouge**.

**Reprise.** Le job `freshness` lit `meta.json` › `lastUpdate`, qui est la date du pays le plus
ancien. Tant qu'un pays est en retard, chaque créneau planifié (minutes 17 et 47) relance donc
tout le run, soit environ toutes les 30 min.

**Ce que voit l'utilisateur.** Dès que le relevé d'un pays (`meta.countries[pays].lastUpdate`)
dépasse 48 h :

- un bandeau sur la carte et la liste affiche « Prix Espagne : relevé du … », seulement si ce
  pays est dans la zone visible et jamais sur le calque Bornes ; il se masque pour la session ;
- les cartes, popovers et fiches des stations de ce pays affichent « Relevé Espagne du … » ;
- Réglages › Données liste toujours les trois pays avec la date de leur relevé.

Cet indicateur ne dépend d'aucun réglage. L'icône « > 72 h » par station, réglable, est un autre
signal : elle porte sur la date de saisie par la station.

**Diagnostic.** Un run manuel avec l'entrée `diagnose_es` mesure chaque URL espagnole candidate
(statut HTTP, durée, taille, premiers octets) et l'ajoute au résumé du run. La liste inclut
`FiltroProvincia/28`.

### Clé de déploiement du robot de données

**Pourquoi.** `main` est protégée (pull request et CI obligatoires, ni force-push ni suppression) ;
seules les clés de déploiement en sont exemptées. Le robot de données, lui, pousse directement sur `main` le cache des marques et
l'historique par pays. Le jeton par défaut de GitHub Actions ne peut pas être exempté d'une règle
de branche sur un compte personnel ; une clé de déploiement, si. Le robot pousse donc avec sa
propre clé SSH, et le jeton du workflow n'a plus que la lecture (`contents: read`).

**Où.**

- Clé privée : secret Actions `DATA_PUSH_KEY` (Settings → Secrets and variables → Actions).
  Ne jamais l'afficher ni la copier dans un fichier du dépôt.
- Clé publique : Settings → Deploy keys, avec l'écriture autorisée.
- Seul le job `update-and-deploy` de
  [`.github/workflows/update-data.yml`](.github/workflows/update-data.yml) l'utilise, au step
  `Checkout` (`ssh-key`, `persist-credentials: true`) ; son step de commit pousse ensuite par SSH.
  Les autres workflows gardent le jeton par défaut.
- Le commit du robot porte `[skip ci]` dans son corps : un push fait avec le jeton par défaut ne
  déclenche aucun workflow, mais un push par clé de déploiement relance les workflows `on: push`
  (comportement attendu, à confirmer sur le premier commit du robot). Sans ce marqueur, chaque
  commit de données relancerait `deploy.yml` et `ci.yml`.
- Garde-fou : `node --test .github/checks/` vérifie ces points et exécute le step de commit dans
  un dépôt jetable. Il n'est lancé ni par la CI ni par `kaizen verify` : à lancer à la main après
  toute modification de `update-data.yml`.
- Exposition : comme tout secret Actions de dépôt, `DATA_PUSH_KEY` est lisible par un workflow
  lancé depuis n'importe quelle branche du dépôt. Qui peut pousser une branche peut donc
  l'exfiltrer et contourner la règle de `main`. Parade prévue, non faite : un secret
  d'environnement limité à `main`.

**Remplacer la clé sans coupure** (la nouvelle clé est en place avant que l'ancienne disparaisse) :

1. Générer une paire hors du dépôt :
   `ssh-keygen -t ed25519 -N "" -C "fuel-radar data push" -f <fichier>`.
2. Settings → Deploy keys → *Add deploy key* : coller le contenu de `<fichier>.pub` et cocher
   **Allow write access**.
3. Mettre le secret à jour avec la clé privée : `gh secret set DATA_PUSH_KEY < <fichier>`.
4. Lancer le workflow à la main (`gh workflow run update-data.yml`) et vérifier que le push a eu
   lieu. La couleur du run ne le prouve pas : le step de commit est en `continue-on-error`, un
   push refusé laisse le run vert. Preuve : un nouveau commit `github-actions[bot]` sur `main`
   (`git fetch && git log origin/main -1 --author=github-actions --format='%h %cI %s'`, daté du
   run), et aucune annotation `Could not push the brands cache / country history`. Si le step
   affiche « No brand or history changes », rien n'a été poussé : attendre un run qui commit
   avant l'étape 5.
5. Supprimer l'ancienne clé dans Settings → Deploy keys.
6. Effacer `<fichier>` et `<fichier>.pub` de la machine locale.
7. Vérifier que l'exemption de la règle de `main` est toujours là (Settings → Rules → Rulesets, liste
   des exemptions : « Deploy keys »). Elle vise toutes les clés de déploiement du dépôt, pas une clé
   précise. Le run suivant qui commit doit apparaître sur `main`.

**Pannes à reconnaître.**

- Clé révoquée ou invalide : le checkout du job échoue, le run est rouge et rien n'est publié tant
  qu'elle n'est pas remplacée. D'où l'ordre ci-dessus.
- Secret vide (supprimé, renommé) ou clé posée sans « Allow write access » : **panne
  silencieuse**. Le checkout retombe sur le jeton (en lecture seule) ou réussit en lecture, la
  publication a lieu, mais les 3 tentatives de push sont refusées et le run reste vert. Le seul
  signal est l'annotation `Could not push the brands cache / country history`. Tant que la panne
  dure, les moyennes quotidiennes Espagne/Portugal des jours écoulés ne sont pas conservées
  (chaque run repart de l'historique committé) : à corriger vite.
