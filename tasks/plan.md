# Plan : l'âge réel et la source de chaque prix

Source spec : [`SPEC.md`](../SPEC.md) (portes SPEC et PLAN validées d'avance, 23/12/2026).
Plan précédent archivé (lot #54, fusionné) :
[`docs/plans/2026-12-23-010-prix-espagnols-figes-plan.md`](../docs/plans/2026-12-23-010-prix-espagnols-figes-plan.md).
Sa seule case non cochée, le contrôle visuel du bandeau, y reste. Elle est reprise ici dans la
revue visuelle finale (T8).

## Vue d'ensemble

Le chantier ne touche que le site (`apps/web/src/`). Aucune donnée, aucun pipeline et aucun workflow
ne change (R8).

Les décisions sont prises dans trois modules purs, testés par `node --test` :

- `freshness.ts` (A1) : quand un pays est « non rafraîchi » ;
- `priceAge.ts` (A2 à A4) : l'âge de chaque prix, son libellé et son alerte ;
- `source.ts` (A5) : la source à afficher.

Les composants se contentent d'afficher ce que ces modules renvoient. Deux petits composants
nouveaux (`PriceAgeText`, `PriceSourceLine`) sont rendus en SSR par Vite dans un test.

## Dépendances

```
 T1 isCountryLate (A1)          T3 sourceOf (A5)
        │                              │
        ▼                              │
 T2 priceAge + libellés (A2-A4) ──┐    │
        │                         ▼    ▼
        │                 T4 PriceAgeText + PriceSourceLine
        │                    + harnais SSR (A7)   ◄── risque principal, tôt
        │                         │
        ├──────────────┬──────────┴──────────┐
        ▼              ▼                     ▼
 T7 bandeau +    T5 liste (MapScreen    T6 popover, carte, fiche
    StaleReading    + StationListItem)      (âge toujours + source)
        └──────────────┴──────────┬──────────┘
                                  ▼
                      T8 vérification finale S1-S11
```

T1 et T3 sont indépendants l'un de l'autre. T5, T6 et T7 sont indépendants entre eux, mais tous
touchent `messages.ts`. Ils sont donc à faire en séquence dans une même session pour éviter les
conflits.

## Choix d'implémentation

- **`priceAge` reçoit `now` et `meta` en paramètres**, et ne lit jamais `Date.now()` en rendu. Les
  composants passent le `at` de `useMeta()`, comme le font déjà `StaleReading` et le bandeau.
- **Jour de Madrid** (garde ES d'A2) : on l'obtient par
  `Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' })`, qui donne `YYYY-MM-DD`. Cette API
  est disponible dans Node 26 (ICU complet) et dans les navigateurs ciblés. Aucune dépendance.
- **`formatPriceAge` prend un dictionnaire** (`MESSAGES[locale]`) et une fonction d'interpolation
  minimale. Le test l'appelle avec `MESSAGES.fr`, et le site avec le `t` actif, via un petit
  adaptateur dans le composant.
- **`timeAgo`** garde sa signature. Pour un instant, il délègue à `formatInstantAge(ms, translate)`.
  Le seuil des heures passe de 24 h à 48 h (A3).
- **Harnais SSR** : `createServer({ configFile: false, root: apps/web, server: { middlewareMode:
  true }, appType: 'custom', esbuild: { jsx: 'automatic' } })`, puis `ssrLoadModule`.
  - Le serveur est fermé dans `after()`.
  - Les composants testés n'utilisent ni Leaflet ni `fetch`. `StationListItem` utilise `useI18n`,
    donc le test l'enveloppe dans le provider i18n.
  - S'il faut un contournement qui demande une dépendance : arrêt, signalement, repli d'A7.

## Risques et parades

| Risque | Impact | Parade |
|---|---|---|
| En SSR sous Node, `detectLocale` (`i18n/index.tsx`) lit `localStorage` et `navigator` : la locale devient `en`, ou un avertissement apparaît | Moyen : chaînes inattendues dans le test de rendu | R5 bis : `PriceAgeText` et `PriceSourceLine` reçoivent des chaînes déjà traduites, sans `useI18n` ; pour `StationListItem`, le test n'asserte que l'âge, venu des props |
| Le harnais SSR Vite ne charge pas un composant (CSS importé, `import.meta.env`, plugin PWA) | Moyen : S7 n'est pas prouvé par un test | T4 passe tôt ; `configFile: false` écarte les plugins ; les composants testés sont choisis sans CSS ni Leaflet ; sinon repli d'A7 (contrôle visuel), signalé |
| Fuseau du runner CI (UTC) ≠ Paris : « aujourd'hui » et « hier » changent | Moyen : test instable | `NOW = 2026-12-22T20:00:00Z`, hors minuit dans les deux fuseaux ; l'absolu est formaté avec `timeZone` explicite dans le test |
| `meta.json` et fichiers de département de dates différentes (cache du service worker) | Faible : heure fausse affichée | Garde « jour de Madrid = `d` » (A2), testée |
| Le libellé plus long (« 14 déc. · il y a 8 j ») est tronqué dans la liste à 390 px | Faible : lecture | La ligne est déjà en `truncate` ; le `title` porte l'absolu ; contrôle visuel en T8 |
| La source affichée est fausse pour un `feed.id` futur | Faible | Un id inconnu affiche l'hôte brut, jamais un organisme deviné (A5) |
| Changer le texte de `stale.*` casse un test existant | Faible | Les tests existants ne vérifient que l'existence des clés (`freshness.test.mjs`) ; aucun test n'est modifié pour passer |

## Questions ouvertes

Aucune qui bloque. En revue : le seuil de 6 h et le libellé de l'organisme FR (voir la spec).
