import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// TS modules (runtime imports carry their .ts extension), loaded through Node's type stripping.
import { EV_OTHER_COLOR, contrastRatio, evClusterHtml, evPinHtml, evPinTitle, isActivationKey } from '../../src/lib/evPin.ts';
import { logoDiscHtml } from '../../src/lib/pinDisc.ts';

const NOW = Date.now();
const st = (extra = {}) => ({ id: 'FR:X', lat: 48.8, lng: 2.3, kw: 250, n: 4, ...extra });
const html = (s, selected = false) => evPinHtml(s, { selected });
const logoSrc = (h) => /<img src="([^"]+)"/.exec(h)?.[1] ?? null;
const mono = (h) => /class="pin-mono" style="color:(#[0-9a-f]{6})">([^<]*)</i.exec(h);

test('épingle : même silhouette que l\'épingle station (classes, disque 38 px, badge ⚡ kW)', () => {
  const h = html(st({ kw: 249.6, op: 'IONITY GMBH' }));
  assert.match(h, /class="fuel-pin ev-pin"/);
  assert.match(h, /class="fuel-pin-body" style="position:relative;width:38px;height:38px;border-radius:50%/);
  assert.match(h, /class="ev-pin-kw"[^>]*>.*bolt<\/span>250 kW</, 'puissance max arrondie, éclair dans le badge');
  assert.doesNotMatch(h, /€/, 'jamais de prix dans l\'épingle');
  const sel = html(st({ op: 'Ionity' }), true);
  assert.match(sel, /fuel-pin-selected/);
  assert.match(sel, /fuel-pin-pulse/);
  assert.match(sel, /border:2px solid var\(--color-primary\)/);
});

test('épingle : aucune disponibilité, même avec un relevé récent (elle est dans la fiche seulement)', () => {
  const av = { f: 3, o: 1, x: 0, u: 0, t: new Date(NOW - 5 * 60_000).toISOString() };
  const h = html(st({ op: 'Electra', av }));
  assert.doesNotMatch(h, /libre|complet|ev-pin-pill|#15803d/i);
  assert.equal(evPinTitle(st({ name: 'Electra Paris 10', op: 'Electra', av }), 'Borne'), 'Electra Paris 10 · 250 kW');
});

test('logo : réseau connu → favicon du domaine officiel par-dessus un monogramme couleur', () => {
  const h = html(st({ op: 'IONITY GmbH Sucursal en España' }));
  assert.equal(logoSrc(h), 'https://www.google.com/s2/favicons?sz=128&amp;domain=ionity.eu');
  assert.match(h, /onerror="this.parentElement.remove\(\)"/, 'repli sur le monogramme si le logo ne charge pas');
  assert.deepEqual(mono(h).slice(2), ['I']);
  assert.match(h, /data-network="ionity"/);
});

test('logo : réseau connu sans domaine vérifié → monogramme seul ; inconnu → ⚡ sur teal, jamais une lettre', () => {
  const avia = html(st({ op: 'AVIA VOLT' }));
  assert.equal(logoSrc(avia), null);
  assert.equal(mono(avia)[2], 'A');
  for (const op of [undefined, 'Punto Recargas SL', 'SARL DUPONT ENERGIE', '1165']) {
    const h = html(st({ op }));
    assert.equal(logoSrc(h), null, String(op));
    assert.equal(mono(h), null, `${op} : pas de lettre trompeuse`);
    assert.match(h, new RegExp(`background:${EV_OTHER_COLOR}`));
    assert.match(h, /font-variation-settings:'FILL' 1;">bolt</);
  }
});

test('Tesla : logo tesla.com quel que soit le champ opérateur, et nommée dans le texte', () => {
  const h = html(st({ tesla: true, op: 'Non concerné' }));
  assert.equal(logoSrc(h), 'https://www.google.com/s2/favicons?sz=128&amp;domain=tesla.com');
  assert.equal(mono(h)[2], 'T', 'repli : monogramme T (forme, pas seulement couleur)');
  assert.match(h, /data-tesla="1"/);
  assert.equal(evPinTitle(st({ tesla: true, name: 'Rungis, France' }), 'Borne'), 'Tesla · Rungis, France · 250 kW');
  assert.equal(evPinTitle(st({ tesla: true, name: 'Tesla Supercharger Rungis' }), 'Borne'), 'Tesla Supercharger Rungis · 250 kW');
});

test('nom accessible : réseau ajouté s\'il manque au nom, repli sur l\'opérateur puis le libellé générique', () => {
  assert.equal(evPinTitle(st({ name: 'Burger King Villejuif', op: 'Allego - Burger King Villejuif' }), 'Borne'), 'Allego · Burger King Villejuif · 250 kW');
  assert.equal(evPinTitle(st({ op: 'Fastned' }), 'Borne'), 'Fastned · 250 kW');
  assert.equal(evPinTitle(st(), 'Borne'), 'Borne · 250 kW');
});

test('disque partagé : rendu identique à l\'ancienne épingle carburant (lettre blanche, pompe, logo 20 px)', () => {
  const fuel = logoDiscHtml({ logoUrl: 'https://x/y?a=1&b=2', color: '#E3001B', letter: 'T', icon: 'local_gas_station', selected: false });
  assert.match(fuel, /background:#E3001B/);
  assert.match(fuel, /color:#fff">T</);
  assert.match(fuel, /src="https:\/\/x\/y\?a=1&amp;b=2"/, 'URL échappée');
  assert.match(fuel, /width:20px;height:20px/);
  const pump = logoDiscHtml({ logoUrl: null, color: '#006A60', letter: '', icon: 'local_gas_station', selected: false });
  assert.match(pump, /font-size:18px;color:#fff;">local_gas_station</);
  assert.doesNotMatch(pump, /<img/);
  assert.match(logoDiscHtml({ logoUrl: null, color: '#000000', letter: '<', icon: 'x', selected: false }), />&lt;</);
});

test('cluster : nombre de bornes et meilleure puissance du groupe', () => {
  const h = evClusterHtml(12, 349.7);
  assert.match(h, />12</);
  assert.match(h, />bolt<\/span>350 kW</);
  assert.match(h, /width:40px;height:40px;border-radius:50%/, 'même disque que le cluster carburants');
});

test('clavier : Entrée et Espace activent une épingle focalisée, pas les autres touches', () => {
  assert.equal(isActivationKey({ key: 'Enter' }), true);
  assert.equal(isActivationKey({ key: ' ' }), true);
  for (const key of ['Tab', 'a', 'Escape', 'ArrowDown', undefined]) assert.equal(isActivationKey({ key }), false, String(key));
  assert.equal(isActivationKey(undefined), false);
});

test('contrastes WCAG : ⚡ blanc sur teal, badge kW, éclair turquoise', () => {
  assert.ok(contrastRatio('#ffffff', EV_OTHER_COLOR) >= 4.5);
  const css = readFileSync(new URL('../../src/index.css', import.meta.url), 'utf8');
  const v = (name) => new RegExp(`--color-${name}:\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1];
  const bg = v('surface-container');
  const fg = v('on-surface');
  assert.ok(bg && fg, 'variables de thème trouvées');
  assert.ok(contrastRatio(fg, bg) >= 4.5, `badge kW : ${contrastRatio(fg, bg).toFixed(2)}`);
  assert.ok(contrastRatio('#2dd4bf', bg) >= 3, 'éclair du badge');
});
