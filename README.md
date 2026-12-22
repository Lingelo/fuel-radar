# FuelRadar — monorepo

Comparateur de prix des carburants (France, Espagne, Portugal) alimenté par les données
ouvertes officielles. Ce dépôt regroupe deux applications qui partagent la **même source de
données** : des fichiers JSON statiques régénérés environ toutes les 2 h et servis par GitHub Pages.

## Structure

| Chemin | Application |
|---|---|
| [`apps/web`](apps/web) | PWA React/TypeScript/Vite déployée sur GitHub Pages — voir [`apps/web/README.md`](apps/web/README.md) |
| `apps/android` | App Android native (Kotlin / Jetpack Compose) — *en cours* |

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

### Clé de déploiement du robot de données

**Pourquoi.** `main` est destinée à être protégée (pull request et CI obligatoires, pas de
force-push). Le robot de données, lui, pousse directement sur `main` le cache des marques et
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
  un dépôt jetable.

**Remplacer la clé sans coupure** (la nouvelle clé est en place avant que l'ancienne disparaisse) :

1. Générer une paire hors du dépôt :
   `ssh-keygen -t ed25519 -N "" -C "fuel-radar data push" -f <fichier>`.
2. Settings → Deploy keys → *Add deploy key* : coller le contenu de `<fichier>.pub` et cocher
   **Allow write access**.
3. Mettre le secret à jour avec la clé privée : `gh secret set DATA_PUSH_KEY < <fichier>`.
4. Lancer le workflow à la main (`gh workflow run update-data.yml`) et vérifier que le step
   « Commit brands cache and country history if changed » est vert. S'il affiche « No brand or
   history changes », rien n'a été poussé : attendre un run qui commit.
5. Supprimer l'ancienne clé dans Settings → Deploy keys.
6. Effacer `<fichier>` et `<fichier>.pub` de la machine locale.
7. Vérifier que l'exemption de la règle de branche de `main` couvre bien la nouvelle clé
   (Settings → Rules ou Settings → Branches, selon le type de règle posé). La façon dont
   l'exemption désigne la clé dépend de ce type : à contrôler, pas à supposer. Le run suivant qui
   commit doit apparaître sur `main`.

Si la clé est révoquée ou invalide, le checkout du job échoue et rien n'est publié tant qu'elle
n'est pas remplacée : d'où l'ordre ci-dessus.
