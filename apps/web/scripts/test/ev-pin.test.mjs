import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// TS module (imports evFreeNow.ts with its extension), loaded through Node's type stripping.
import {
  EV_OTHER_COLOR,
  EV_PILL_COLORS,
  EV_TESLA_COLOR,
  contrastRatio,
  evClusterHtml,
  evNetworkColor,
  evPinBadge,
  evPinHtml,
  evPinTitle,
  isActivationKey,
} from '../../src/lib/evPin.ts';

test('clavier : Entrée et Espace activent une épingle focalisée, pas les autres touches', () => {
  assert.equal(isActivationKey({ key: 'Enter' }), true);
  assert.equal(isActivationKey({ key: ' ' }), true);
  for (const key of ['Tab', 'a', 'Escape', 'ArrowDown', undefined]) assert.equal(isActivationKey({ key }), false, String(key));
  assert.equal(isActivationKey(undefined), false);
});

const NOW = Date.parse('2026-12-10T12:00:00Z');
const ago = (min) => new Date(NOW - min * 60_000).toISOString();
const labels = { free: (n) => (n > 1 ? `${n} libres` : `${n} libre`), full: 'complet' };
const st = (extra = {}) => ({ id: 'FR:X', lat: 48.8, lng: 2.3, kw: 250, n: 4, ...extra });
const av = (f, o, x, min, u = 0) => ({ f, o, x, u, t: ago(min) });
const html = (s, selected = false) => evPinHtml(s, { selected, now: NOW, labels });
const pill = (h) => /class="ev-pin-pill" data-kind="(\w+)"[^>]*>([^<]*)</.exec(h);

test('épingle : même silhouette que l\'épingle station (classes, disque 38 px, badge kW, icône ⚡)', () => {
  const h = html(st({ kw: 249.6 }));
  assert.match(h, /class="fuel-pin ev-pin"/);
  assert.match(h, /class="fuel-pin-body" style="position:relative;width:38px;height:38px;border-radius:50%/);
  assert.match(h, />bolt</);
  assert.match(h, /class="ev-pin-kw"[^>]*>250 kW</, 'puissance max arrondie');
  assert.doesNotMatch(h, /€/, 'jamais de prix dans l\'épingle');
  const sel = html(st(), true);
  assert.match(sel, /fuel-pin-selected/);
  assert.match(sel, /fuel-pin-pulse/);
  assert.match(sel, /border:2px solid var\(--color-primary\)/);
});

test('épingle : Tesla et autres réseaux ont des couleurs distinctes', () => {
  assert.notEqual(EV_TESLA_COLOR, EV_OTHER_COLOR);
  assert.equal(evNetworkColor({ tesla: true }), EV_TESLA_COLOR);
  assert.equal(evNetworkColor({}), EV_OTHER_COLOR);
  assert.match(html(st({ tesla: true })), new RegExp(`background:${EV_TESLA_COLOR}`));
  assert.match(html(st({ tesla: true })), /data-tesla="1"/);
  assert.match(html(st()), new RegExp(`background:${EV_OTHER_COLOR}`));
});

test('pastille « N libres » : relevé publié et récent seulement', () => {
  const m = pill(html(st({ av: av(3, 1, 0, 20) })));
  assert.deepEqual([m[1], m[2]], ['free', '3 libres']);
  assert.equal(pill(html(st({ av: av(1, 0, 0, 20) })))[2], '1 libre', 'singulier');
  assert.equal(pill(html(st({ av: av(3, 0, 0, 4 * 60) }))), null, 'relevé de 4 h : pas de pastille');
  assert.equal(pill(html(st({ av: av(3, 0, 0, -60) }))), null, 'relevé daté du futur : pas de pastille');
  assert.equal(pill(html(st({ av: { f: 2, o: 0, x: 0, u: 0, t: 'n/a' } }))), null, 'date illisible');
  assert.equal(pill(html(st())), null, 'disponibilité non publiée (ES, PT)');
});

test('pastille « complet » : aucun libre et au moins un occupé ; rien si tout est hors service ou inconnu', () => {
  const m = pill(html(st({ av: av(0, 2, 1, 30) })));
  assert.deepEqual([m[1], m[2]], ['full', 'complet']);
  assert.equal(evPinBadge(st({ av: av(0, 0, 3, 30) }), NOW), null, 'tout hors service');
  assert.equal(evPinBadge(st({ av: av(0, 0, 0, 30, 4) }), NOW), null, 'états inconnus');
  assert.equal(evPinBadge(st({ av: av(0, 2, 0, 5 * 60) }), NOW), null, 'complet mais relevé ancien');
});

test('nom accessible : nom, puissance et disponibilité ; repli sur l\'opérateur puis le libellé générique', () => {
  assert.equal(evPinTitle(st({ name: 'Ionity A6', av: av(2, 0, 0, 10) }), NOW, labels, 'Borne'), 'Ionity A6 · 250 kW · 2 libres');
  assert.equal(evPinTitle(st({ op: 'Tesla' }), NOW, labels, 'Borne'), 'Tesla · 250 kW');
  assert.equal(evPinTitle(st(), NOW, labels, 'Borne'), 'Borne · 250 kW');
});

test('nom accessible : Tesla dit en toutes lettres (la couleur seule ne suffit pas), sans doublon', () => {
  assert.equal(evPinTitle(st({ tesla: true, name: 'Rungis, France', av: av(3, 0, 0, 10) }), NOW, labels, 'Borne'), 'Tesla · Rungis, France · 250 kW · 3 libres');
  assert.equal(evPinTitle(st({ tesla: true, name: 'Tesla Supercharger Rungis' }), NOW, labels, 'Borne'), 'Tesla Supercharger Rungis · 250 kW');
  assert.equal(evPinTitle(st({ tesla: true, op: 'TESLA' }), NOW, labels, 'Borne'), 'TESLA · 250 kW');
});

test('libellés échappés dans le HTML de l\'épingle', () => {
  const h = evPinHtml(st({ av: av(2, 0, 0, 10) }), { selected: false, now: NOW, labels: { free: () => '<img src=x onerror=alert(1)>', full: '' } });
  assert.doesNotMatch(h, /<img/);
  assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

test('cluster : nombre de bornes et meilleure puissance du groupe', () => {
  const h = evClusterHtml(12, 349.7);
  assert.match(h, />12</);
  assert.match(h, />bolt<\/span>350 kW</);
  assert.match(h, /width:40px;height:40px;border-radius:50%/, 'même disque que le cluster carburants');
});

test('contrastes WCAG : texte des pastilles et badges ≥ 4,5:1, icône sur disque ≥ 4,5:1', () => {
  for (const [kind, c] of Object.entries(EV_PILL_COLORS)) {
    assert.ok(contrastRatio(c.fg, c.bg) >= 4.5, `pastille ${kind} : ${contrastRatio(c.fg, c.bg).toFixed(2)}`);
  }
  for (const disc of [EV_TESLA_COLOR, EV_OTHER_COLOR]) {
    // Graphic object needs 3:1; the disc also has to stay legible at a glance, so 4.5.
    assert.ok(contrastRatio('#ffffff', disc) >= 4.5, `⚡ blanc sur ${disc} : ${contrastRatio('#ffffff', disc).toFixed(2)}`);
  }
  // Badge kW : couleurs du thème lues dans index.css (pas de copie qui dériverait).
  const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8');
  const v = (name) => new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1];
  const bg = v('surface-container');
  const fg = v('on-surface');
  assert.ok(bg && fg, 'variables de thème trouvées');
  assert.ok(contrastRatio(fg, bg) >= 4.5, `badge kW : ${contrastRatio(fg, bg).toFixed(2)}`);
  assert.ok(contrastRatio('#2dd4bf', bg) >= 3, 'éclair du cluster');
  // Les anciennes teintes de puissance ne passaient pas en texte blanc.
  assert.ok(contrastRatio('#ffffff', '#14b8a6') < 4.5);
});
