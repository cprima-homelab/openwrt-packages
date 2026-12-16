// Anonymize: made-up hostname, IPs and MAC from textbook and documentation ranges.
// The values come from the router; none of the real ones may survive.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { Anonymizer, CAST, ANON_HOST } from '../src/anonymize.ts';

const TABULATOR = readFileSync(
	new URL('../../luci-lib-tabulator/files/www/luci-static/resources/vendor/tabulator/tabulator.min.js', import.meta.url), 'utf8');

const bundle = (await build({
	entryPoints: [ new URL('../src/index.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') ],
	bundle: true, format: 'iife', globalName: 'Core', write: false, target: 'es2020'
})).outputFiles[0].text;

const row = (o: Record<string, unknown> = {}) => ({
	hostname: 'de-archam-cpm-fp4', ip: '10.38.127.125', ip6: 'fe80::1234:5678', mac: 'e8:78:29:c6:51:95', macType: 'global', admission: 'known',
	seenVia: [ 'dhcp' ] as string[], segment: 'home', vlan: '127', zone: 'home', dnsProfile: 'moderate', reservation: 'none',
	tags: [ 'phone' ] as string[], ssid: '', signal: null as number | null, connected: null as number | null, expires: 60 as number | null, ...o
}) as any;

const MANY = [
	row({ hostname: 'cpm-phone', ip: '10.38.127.10', mac: 'e8:78:29:c6:51:95', segment: 'home' }),
	row({ hostname: 'cpm-laptop', ip: '10.38.127.11', mac: '88:ae:dd:07:b3:55', segment: 'home' }),
	row({ hostname: 'tasmota-f0af28', ip: '10.38.51.32', mac: '08:3a:8d:f0:af:28', segment: 'iot', ip6: '' }),
	row({ hostname: 'tasmota-f091b1', ip: '10.38.51.33', mac: '08:3a:8d:f0:91:b1', segment: 'iot', ip6: '' }),
	row({ hostname: '', ip: '192.168.16.254', mac: '00:0f:c9:19:c9:0f', segment: 'wan', ip6: '' }),
	row({ hostname: 'devbox', ip: '10.38.81.9', mac: '6a:a9:97:99:a2:f3', macType: 'local', segment: 'dev', ip6: '' }),
	// the same MAC again in another segment: still one device
	row({ hostname: 'cpm-phone', ip: '10.38.51.77', mac: 'e8:78:29:c6:51:95', segment: 'iot', ip6: '' })
];

const ip4 = (s: string) => s.split('.').map(Number);

test('no real hostname, IP or MAC survives; everything else is untouched', () => {
	const out = new Anonymizer(1).apply(MANY);
	const real = JSON.stringify(MANY.map(r => [ r.hostname, r.ip, r.mac ]));
	for (const r of MANY)
		for (const v of [ r.hostname, r.ip, r.mac, r.ip6 ].filter(Boolean))
			assert.ok(!JSON.stringify(out).toLowerCase().includes(String(v).toLowerCase()), `${v} must be gone`);
	assert.ok(real.length > 0);
	out.forEach((o, i) => {
		for (const k of [ 'segment', 'vlan', 'zone', 'dnsProfile', 'reservation', 'tags', 'seenVia', 'admission', 'macType', 'expires', 'signal' ])
			assert.deepEqual(o[k as keyof typeof o], MANY[i][k], k);
	});
});

test('hostnames come from the textbook cast; empty stays empty; the same name maps to the same name', () => {
	const out = new Anonymizer(2).apply(MANY);
	for (const o of out.filter(o => o.hostname))
		assert.ok(CAST.includes(o.hostname.replace(/-\d+$/, '')), o.hostname);
	assert.equal(out[4].hostname, '');
	assert.equal(out[0].hostname, out[6].hostname);          // cpm-phone twice
	const names = out.filter(o => o.hostname).map(o => o.hostname);
	assert.equal(new Set(names).size, new Set(MANY.filter(r => r.hostname).map(r => r.hostname)).size);
});

test('hostnames: when the cast is used up it goes on as alice-2, bob-2 ...', () => {
	const a = new Anonymizer(3);
	const names = new Set<string>();
	for (let i = 0; i < CAST.length + 5; i++)
		names.add(a.hostname(`device-${i}`));
	assert.equal(names.size, CAST.length + 5);
	assert.ok([ ...names ].some(n => /-2$/.test(n)));
});

test('IPv4: only documentation / benchmark networks; one made-up network per segment', () => {
	const out = new Anonymizer(4).apply(MANY);
	const allowed = [ '192.0.2.', '198.51.100.', '203.0.113.', '198.18.', '198.19.' ];
	for (const o of out)
		assert.ok(allowed.some(p => o.ip.startsWith(p)), o.ip);
	const net = (s: string) => ip4(s).slice(0, 3).join('.');
	assert.equal(net(out[0].ip), net(out[1].ip));            // home with home
	assert.equal(net(out[2].ip), net(out[3].ip));            // iot with iot
	assert.equal(net(out[2].ip), net(out[6].ip));            // another iot address
	assert.notEqual(net(out[0].ip), net(out[2].ip));         // home is not iot
	assert.equal(new Set(out.map(o => o.ip)).size, out.length);   // no two devices share an address
	for (const o of out) {
		const host = ip4(o.ip)[3];
		assert.ok(host >= 1 && host <= 254);
	}
});

test('IPv4: a full made-up network overflows into the next instead of repeating addresses', () => {
	const a = new Anonymizer(5);
	const seen = new Set<string>();
	for (let i = 1; i <= 300; i++)
		seen.add(a.ipv4(`10.0.${i >> 8}.${i & 255}`, 'big'));
	assert.equal(seen.size, 300);
});

test('IPv6: only 2001:db8::/32; the same address maps to the same one', () => {
	const out = new Anonymizer(6).apply([ row({ ip6: 'fe80::1 fe80::2' }), row({ ip6: 'fe80::2' }) ]);
	const first = out[0].ip6.split(' ');
	assert.equal(first.length, 2);
	for (const a of first)
		assert.match(a, /^2001:db8:[0-9a-f]+::[0-9a-f]+$/);
	assert.equal(out[1].ip6, first[1]);
	assert.notEqual(first[0], first[1]);
});

test('MAC: documentation ranges, one per real MAC, the MAC type stays true', () => {
	const out = new Anonymizer(7).apply([
		row({ mac: 'e8:78:29:c6:51:95', macType: 'global' }),
		row({ mac: '6a:a9:97:99:a2:f3', macType: 'local' }),
		row({ mac: '01:00:5e:00:00:01', macType: 'multicast' }),
		row({ mac: 'E8:78:29:C6:51:95', macType: 'global', segment: 'iot' })     // same MAC, other spelling
	]);
	assert.match(out[0].mac, /^00:00:5e:00:53:[0-9a-f]{2}$/);
	assert.match(out[1].mac, /^02:00:5e:00:53:[0-9a-f]{2}$/);
	assert.match(out[2].mac, /^01:00:5e:90:10:[0-9a-f]{2}$/);
	assert.equal(out[3].mac, out[0].mac);
	// the first octet still says what the type column says
	assert.equal(parseInt(out[1].mac.slice(0, 2), 16) & 2, 2);
	assert.equal(parseInt(out[0].mac.slice(0, 2), 16) & 3, 0);
});

test('MAC: more than 256 devices of a kind still get different addresses', () => {
	const a = new Anonymizer(8);
	const seen = new Set<string>();
	for (let i = 0; i < 300; i++)
		seen.add(a.mac(`aa:bb:cc:dd:${(i >> 8).toString(16).padStart(2, '0')}:${(i & 255).toString(16).padStart(2, '0')}`, 'global'));
	assert.equal(seen.size, 300);
});

test('same seed, same result; another seed, another result; the mapping holds across calls', () => {
	const one = JSON.stringify(new Anonymizer(9).apply(MANY));
	assert.equal(one, JSON.stringify(new Anonymizer(9).apply(MANY)));
	assert.notEqual(one, JSON.stringify(new Anonymizer(10).apply(MANY)));
	const a = new Anonymizer(11);
	const first = a.apply(MANY);
	assert.deepEqual(a.apply(MANY), first);                   // a refresh must not reshuffle
	assert.deepEqual(a.apply([ MANY[2] ])[0], first[2]);
});

test('hostile device values are only replaced, never kept or interpreted', () => {
	const evil = `<img src=x onerror=1>|"; =cmd`;
	const out = new Anonymizer(12).apply([ row({ hostname: evil, mac: 'not-a-mac', macType: 'unknown', ip: 'garbage' }) ]);
	assert.ok(CAST.includes(out[0].hostname));
	assert.match(out[0].mac, /^00:00:5e:00:53:/);
	assert.ok(!JSON.stringify(out).includes('img'));
});

// ---- on the page ----

async function page(rows: any[]) {
	const dom = new JSDOM('<!doctype html><div id="mount"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://auster.wob38.archam.de/' });
	const w = dom.window as any;
	for (const p of [ 'offsetWidth', 'clientWidth', 'scrollWidth' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 900, configurable: true });
	for (const p of [ 'offsetHeight', 'clientHeight', 'scrollHeight' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 400, configurable: true });
	const copied: string[] = [];
	Object.defineProperty(w.navigator, 'clipboard', { configurable: true, value: { writeText: async (t: string) => { copied.push(t); } } });
	w.eval(TABULATOR);
	w.eval(bundle + '\nwindow.Core = Core;');
	const grid = new w.Core.ClientsGrid(w.document.getElementById('mount'));
	const files: { name?: string; data?: string } = {};
	grid.table.options.downloadEncoder = (data: string) => { files.data = data; return false; };
	await grid.update(rows);
	await grid.ready;
	// the download method exists once the table is built
	const origDownload = grid.table.download.bind(grid.table);
	grid.table.download = (type: unknown, name: string, ...rest: unknown[]) => { files.name = name; return origDownload(type, name, ...rest); };
	return { w, grid, copied, files };
}

const text = (p: { w: any }) => p.w.document.querySelector('.cl-root').textContent as string;
const settle = () => new Promise(r => setTimeout(r, 30));

test('button: shows made-up values, a note and exports/copies without a real value; off brings the real ones back', async () => {
	const p = await page(MANY);
	const d = p.w.document;
	const button = d.querySelector('.cl-anon-btn') as HTMLElement;
	assert.equal(button.textContent, 'Anonymize');
	assert.equal(button.getAttribute('aria-pressed'), 'false');
	assert.equal((d.querySelector('.cl-anon-note') as HTMLElement).hidden, true);
	assert.ok(text(p).includes('cpm-phone'));

	button.click();
	await settle();
	assert.equal(button.getAttribute('aria-pressed'), 'true');
	assert.equal((d.querySelector('.cl-anon-note') as HTMLElement).hidden, false);
	const shown = text(p);
	for (const v of [ 'cpm-phone', 'tasmota-f0af28', '10.38.127.10', 'e8:78:29:c6:51:95', '192.168.16.254' ])
		assert.ok(!shown.includes(v), `${v} must not be on the page`);
	assert.match(shown, /(alice|bob|carol|dave|eve|frank|grace|heidi|ivan|judy|mallory|niaj|olivia|peggy|rupert|sybil|trent|victor|walter)/);

	// copy: all three kinds, and the router's own name is hidden in the agent text
	for (const kind of [ 'markdown', 'json', 'agent' ])
		(d.querySelector(`button[data-copy="${kind}"]`) as HTMLElement).click();
	await settle();
	for (const t of p.copied)
		for (const v of [ 'cpm-phone', 'tasmota', '10.38.127.10', 'e8:78:29', 'wob38', 'archam', 'auster' ])
			assert.ok(!t.toLowerCase().includes(v), `${v} must not be in a copy`);
	assert.match(p.copied[2], new RegExp(`snapshot from router ${ANON_HOST.replace('.', '\\.')}`));
	assert.match(d.querySelector('.cl-copied').textContent, /\(anonymized\)/);

	// CSV and JSON files
	(d.querySelector('button[data-export="csv"]') as HTMLElement).click();
	assert.equal(p.files.name, 'clients-anonymized.csv');
	for (const v of [ 'cpm-phone', '10.38.127.10', 'e8:78:29' ])
		assert.ok(!(p.files.data ?? '').includes(v), `${v} must not be in the CSV`);
	(d.querySelector('button[data-export="json"]') as HTMLElement).click();
	assert.equal(p.files.name, 'clients-anonymized.json');
	assert.ok(!(p.files.data ?? '').includes('cpm-phone'));

	// off: the real values are back, nothing made-up is left
	button.click();
	await settle();
	assert.ok(text(p).includes('cpm-phone'));
	assert.equal((d.querySelector('.cl-anon-note') as HTMLElement).hidden, true);
	(d.querySelector('button[data-export="csv"]') as HTMLElement).click();
	assert.equal(p.files.name, 'clients.csv');
	p.grid.destroy();
});

test('button: the refresh every few seconds keeps the same made-up values, and new rows get made-up values too', async () => {
	const p = await page(MANY);
	const d = p.w.document;
	(d.querySelector('.cl-anon-btn') as HTMLElement).click();
	await settle();
	const host = () => Array.from(d.querySelectorAll('.tabulator-row [tabulator-field="hostname"]')).map((x: any) => x.textContent).sort();
	const before = host();
	await p.grid.update(MANY);
	await settle();
	assert.deepEqual(host(), before);                        // no reshuffle on refresh
	await p.grid.update([ ...MANY, row({ hostname: 'brand-new', ip: '10.38.127.99', mac: '10:20:30:40:50:60' }) ]);
	await settle();
	assert.ok(!text(p).includes('brand-new'));
	assert.ok(!text(p).includes('10.38.127.99'));
	assert.equal(host().length, before.length + 1);
	p.grid.destroy();
});

test('button: the search box finds the made-up values, not the real ones', async () => {
	const p = await page(MANY);
	const d = p.w.document;
	(d.querySelector('.cl-anon-btn') as HTMLElement).click();
	await settle();
	const search = d.querySelector('.cl-search') as HTMLInputElement;
	search.value = 'tasmota';
	search.dispatchEvent(new p.w.Event('input'));
	await settle();
	assert.equal(p.grid.table.getDataCount('active'), 0);
	p.grid.destroy();
});
