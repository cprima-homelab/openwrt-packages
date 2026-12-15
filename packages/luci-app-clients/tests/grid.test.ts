// Runs the real page code (bundled from src/) together with the vendored Tabulator
// inside jsdom. No router, no browser. Covers filters, refresh, safe rendering and
// the CSV protection through the actual library (positive and negative case).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';

const TABULATOR = readFileSync(
	new URL('../../luci-lib-tabulator/files/www/luci-static/resources/vendor/tabulator/tabulator.min.js', import.meta.url), 'utf8');

const bundle = (await build({
	entryPoints: [ new URL('../src/index.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') ],
	bundle: true, format: 'iife', globalName: 'Core', write: false, target: 'es2020'
})).outputFiles[0].text;

interface Env { w: any; Core: any; grid: any; captured: { csv?: string; json?: string } }

const row = (o: Record<string, unknown> = {}) => ({
	hostname: 'host', ip: '10.0.0.1', ip6: '', mac: 'aa:bb:cc:00:00:01', macType: 'global', admission: 'known',
	seenVia: [ 'dhcp' ] as string[], segment: 'home', vlan: '127', zone: 'home', dnsProfile: 'moderate', reservation: 'none',
	tags: [] as string[], ssid: '', signal: null as number | null, connected: null as number | null, expires: 60 as number | null, ...o
});

async function env(rows: any[], keepStorage?: Env): Promise<Env> {
	const dom = new JSDOM('<!doctype html><div id="mount"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://router.test/' });
	const w = dom.window as any;
	w.URL.createObjectURL = () => 'blob:x';
	w.URL.revokeObjectURL = () => {};
	w.HTMLAnchorElement.prototype.click = () => {};
	// jsdom has no layout; without a size Tabulator renders no rows.
	for (const p of [ 'offsetWidth', 'clientWidth', 'scrollWidth' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 900, configurable: true });
	for (const p of [ 'offsetHeight', 'clientHeight', 'scrollHeight' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 400, configurable: true });
	w.eval(TABULATOR);
	w.eval(bundle +'\nwindow.Core = Core;');
	const Core = w.Core;
	if (keepStorage)
		for (const [k, v] of Object.entries(keepStorage.w.localStorage as Record<string, string>))
			w.localStorage.setItem(k, v);
	const grid = new Core.ClientsGrid(w.document.getElementById('mount'));
	const captured: Env['captured'] = {};
	grid.table.options.downloadEncoder = (data: string, mime: string) => {
		captured[mime.includes('json') ? 'json' : 'csv'] = data;
		return false;
	};
	await grid.update(rows);
	await grid.ready;
	return { w, Core, grid, captured };
}

const shown = (e: Env) => e.grid.table.getDataCount('active');
const menu = (e: Env, key: string): HTMLElement => e.w.document.querySelector(`details[data-filter="${key}"]`);
const pick = (e: Env, key: string, value: string) => {
	const box = menu(e, key).querySelector(`input[data-value="${value}"]`) as HTMLInputElement;
	box.checked = !box.checked;
	box.dispatchEvent(new e.w.Event('change'));
};
const options = (e: Env, key: string) =>
	Array.from(menu(e, key).querySelectorAll('input')).map((i: any) => i.dataset.value).sort();

test('central rule: every column carries the CSV protection', async () => {
	const { COLUMNS, tabulatorColumns } = await import('../src/schema.ts');
	const columns = tabulatorColumns(COLUMNS);
	assert.equal(columns.length, COLUMNS.length);
	for (const c of columns) {
		const fn = c.accessorDownload as (v: unknown, d: unknown, t: string) => unknown;
		assert.equal(typeof fn, 'function', `column ${c.field} has no export rule`);
		assert.equal(fn("=cmd|' /C calc'!A0", {}, 'csv'), "'=cmd|' /C calc'!A0", `column ${c.field}: csv unprotected`);
		assert.equal(fn('+1', {}, 'xlsx'), "'+1", `column ${c.field}: xlsx unprotected`);
		assert.equal(fn('@x', {}, 'download'), "'@x", `column ${c.field}: Tabulator's real call is unprotected`);
	}
});

const EVIL = [
	row({ hostname: "=cmd|' /C calc'!A0", ip: '10.0.0.1', tags: [ '=1+1', 'ok' ] }),
	row({ hostname: '+SUM(1,1)', ip: '10.0.0.2' }),
	row({ hostname: '-2+3', ip: '10.0.0.3', tags: [ '@x' ] }),
	row({ hostname: '@SUM(A1)', ip: '10.0.0.4' }),
	row({ hostname: '\tTAB', ip: '10.0.0.5' }),
	row({ hostname: '\rCR', ip: '10.0.0.6' }),
	row({ hostname: 'say "hi", ok', ip: '10.0.0.7' }),
	row({ hostname: 'plain', ip: '10.0.0.8', tags: [ 'x', 'y' ] })
];

test('CSV export through Tabulator: formula text is neutralised (positive)', async () => {
	const e = await env(EVIL);
	e.grid.table.download('csv', 'clients.csv');
	const csv = e.captured.csv!;
	for (const bad of [ `"=cmd`, `"+SUM`, `"-2+3`, `"@SUM`, `"=1+1`, `"@x` ])
		assert.ok(!csv.includes(bad), `unprotected cell starts with ${bad}`);
	for (const good of [ `"'=cmd|' /C calc'!A0"`, `"'+SUM(1,1)"`, `"'-2+3"`, `"'@SUM(A1)"`, `"'=1+1 ok"`, `"'@x"` ])
		assert.ok(csv.includes(good), `missing ${good}`);
	assert.ok(csv.includes(`"'\tTAB"`));
	assert.ok(csv.includes(`"say ""hi"", ok"`));
	assert.ok(csv.includes(`"x y"`));
});

test('CSV export through Tabulator: without the column rule it is not safe (negative control)', async () => {
	const e = await env(EVIL);
	const plain = e.Core.COLUMNS.map((c: any) => ({ title: c.label, field: c.key }));
	const holder = e.w.document.createElement('div');
	e.w.document.body.appendChild(holder);
	const raw = new e.w.Tabulator(holder, { data: EVIL, columns: plain, downloadEncoder: (d: string) => { e.captured.csv = d; return false; } });
	await new Promise(r => raw.on('tableBuilt', r));
	raw.download('csv', 'x.csv');
	assert.ok(e.captured.csv!.includes(`"=cmd|' /C calc'!A0"`), 'control must show the unprotected cell');
});

test('hostnames and tags are text, never HTML', async () => {
	const evil = `<img src=x onerror="window.pwned=1">`;
	const e = await env([ row({ hostname: evil, tags: [ evil, 'ok' ], segment: evil }) ]);
	assert.equal(e.w.document.querySelectorAll('img').length, 0);
	assert.equal(e.w.pwned, undefined);
	const tags = Array.from(e.w.document.querySelectorAll('[tabulator-field="tags"] .cl-tag')).map((t: any) => t.textContent);
	assert.deepEqual(tags.sort(), [ 'ok', evil ].sort());
	// filter menus too
	assert.equal(e.w.document.querySelectorAll('details img').length, 0);
	assert.ok(options(e, 'tags').includes(evil));
});

test('tags are separate labels; filter by one tag', async () => {
	const e = await env([ row({ ip: '10.0.0.1', tags: [ 'android', 'tablet' ] }), row({ ip: '10.0.0.2', tags: [ 'ios' ] }), row({ ip: '10.0.0.3' }) ]);
	assert.equal(e.w.document.querySelectorAll('[tabulator-field="tags"] .cl-tag').length, 3);
	assert.deepEqual(options(e, 'tags'), [ 'android', 'ios', 'tablet' ]);
	pick(e, 'tags', 'tablet');
	assert.equal(shown(e), 1);
	pick(e, 'tags', 'ios');
	assert.equal(shown(e), 2); // within one menu: either
});

test('filters across menus combine; search; clear', async () => {
	const e = await env([
		row({ ip: '10.0.0.1', segment: 'home', macType: 'local', hostname: 'tablet' }),
		row({ ip: '10.0.0.2', segment: 'home', macType: 'global', hostname: 'printer' }),
		row({ ip: '10.0.0.3', segment: 'iot', macType: 'local', hostname: 'plug' })
	]);
	assert.equal(shown(e), 3);
	pick(e, 'segment', 'home');
	assert.equal(shown(e), 2);
	pick(e, 'macType', 'local');
	assert.equal(shown(e), 1);
	const search = e.w.document.querySelector('.cl-search');
	search.value = 'zzz';
	search.dispatchEvent(new e.w.Event('input'));
	assert.equal(shown(e), 0);
	e.w.document.querySelectorAll('button').forEach((b: any) => { if (b.textContent === 'Clear filters') b.click(); });
	assert.equal(shown(e), 3);
	assert.match(e.w.document.querySelector('.cl-counters').textContent, /3 of 3 shown · 1 of 1 distinct MAC · 2 locally administered MAC · 3 without tag/);
});

test('menu numbers count what the other filters leave (a hidden value shows 0)', async () => {
	const e = await env([
		row({ ip: '10.0.0.1', segment: 'home', tags: [ 'tasmota' ] }),
		row({ ip: '10.0.0.2', segment: 'iot', tags: [ 'tasmota' ] }),
		row({ ip: '10.0.0.3', segment: 'iot', tags: [ 'tasmota' ] }),
		row({ ip: '10.0.0.4', segment: 'home', tags: [ 'ios' ] })
	]);
	const label = (key: string, value: string) =>
		menu(e, key).querySelector(`input[data-value="${value}"]`)!.parentElement!.textContent!.trim();
	assert.equal(label('tags', 'tasmota'), 'tasmota (3)');
	pick(e, 'segment', 'home');
	assert.equal(label('tags', 'tasmota'), 'tasmota (1)'); // not 3: two of them are in iot
	assert.equal(label('tags', 'ios'), 'ios (1)');
	assert.equal(label('segment', 'iot'), 'iot (2)');      // its own menu ignores its own choice
	pick(e, 'tags', 'ios');
	assert.equal(label('segment', 'iot'), 'iot (0)');       // no iot row has the ios tag
	assert.equal(shown(e), 1);
	assert.ok(options(e, 'tags').includes('tasmota'));     // still listed, so it can be chosen
});

test('distinct MAC counter: one device in two segments is two rows but one MAC', async () => {
	const e = await env([
		row({ ip: '10.0.0.1', mac: 'aa:bb:cc:00:00:01', segment: 'home' }),
		row({ ip: '10.0.1.1', mac: 'aa:bb:cc:00:00:01', segment: 'iot' }),
		row({ ip: '10.0.0.2', mac: 'aa:bb:cc:00:00:02', segment: 'home' })
	]);
	const text = () => e.w.document.querySelector('.cl-counters').textContent;
	assert.match(text(), /3 of 3 shown · 2 of 2 distinct MAC/);
	pick(e, 'segment', 'iot');
	await new Promise(r => setTimeout(r, 0));
	assert.match(text(), /1 of 3 shown · 1 of 2 distinct MAC/);
});

test('column labels: Inventory status replaces Admission; Seen via is wide and wraps', async () => {
	const e = await env([ row() ]);
	const titles = Array.from(e.w.document.querySelectorAll('.tabulator-col-title')).map((x: any) => x.textContent);
	assert.ok(titles.includes('Inventory status'));
	assert.ok(!titles.includes('Admission'));
	const seen = e.Core.COLUMNS.find((c: any) => c.key === 'seenVia');
	assert.ok(seen.minWidth >= 200 && seen.wrap === true);
	assert.ok(e.w.document.querySelector('[tabulator-field="seenVia"].cl-wrap'));
});

test('Wi-Fi and neighbour rows: badges, filter, blanks, units, counter', async () => {
	const e = await env([
		row({ ip: '10.0.0.1', seenVia: [ 'dhcp', 'wifi' ], ssid: 'WLAN-HOME', signal: -61, connected: 3700 }),
		row({ ip: '', mac: 'de:ad:be:ef:00:01', macType: 'local', admission: 'unknown', seenVia: [ 'wifi' ], ssid: 'WLAN-HOME', signal: -70, connected: 20, expires: null }),
		row({ ip: '10.0.0.9', mac: 'bb:00:00:00:00:01', admission: 'unknown', seenVia: [ 'neighbour' ], expires: null })
	]);
	const d = e.w.document;
	const cell = (n: number, field: string) => d.querySelectorAll('.tabulator-row')[n].querySelector(`[tabulator-field="${field}"]`).textContent;
	assert.deepEqual(options(e, 'seenVia'), [ 'dhcp', 'neighbour', 'wifi' ]);
	const badges = Array.from(d.querySelectorAll('[tabulator-field="seenVia"] .cl-tag')).map((x: any) => x.textContent).sort();
	assert.deepEqual(badges, [ 'DHCP', 'Wi-Fi', 'Wi-Fi', 'neighbour' ]);
	assert.match(d.querySelector('.cl-counters').textContent, /3 of 3 shown .* 2 unknown/);
	// no lease: Lease left is blank, not "0 s"; no Wi-Fi: Signal is blank
	const rows = Array.from(d.querySelectorAll('.tabulator-row')) as any[];
	const leftCells = rows.map(r => r.querySelector('[tabulator-field="expires"]').textContent);
	assert.deepEqual(leftCells.sort(), [ '', '', '1 min' ]);
	assert.ok(rows.some(r => r.querySelector('[tabulator-field="signal"]').textContent === '-61 dBm'));
	pick(e, 'seenVia', 'wifi');
	assert.equal(shown(e), 2);
	pick(e, 'admission', 'unknown');
	assert.equal(shown(e), 1);
	// the menu number counts what the other filters leave
	const label = (key: string, value: string) => menu(e, key).querySelector(`input[data-value="${value}"]`)!.parentElement!.textContent!.trim();
	assert.equal(label('seenVia', 'neighbour'), 'neighbour (1)');   // the unknown neighbour-only row
	assert.equal(label('seenVia', 'dhcp'), 'DHCP (0)');   // the only DHCP row is a known device
	// sorting empty values must not break the table
	e.grid.table.setSort('signal', 'asc');
	e.grid.table.setSort('expires', 'desc');
	assert.equal(shown(e), 1);
	void cell;
});

test('refresh keeps filters; new tag appears; expired lease disappears', async () => {
	const e = await env([ row({ ip: '10.0.0.1', segment: 'home', tags: [ 'a' ] }), row({ ip: '10.0.0.2', segment: 'iot', tags: [ 'a' ] }) ]);
	pick(e, 'segment', 'iot');
	assert.equal(shown(e), 1);
	await e.grid.update([
		row({ ip: '10.0.0.2', segment: 'iot', tags: [ 'a', 'newtag' ] }),
		row({ ip: '10.0.0.9', segment: 'work' })
	]);
	assert.equal(shown(e), 1);                               // choice survived the refresh
	assert.deepEqual(options(e, 'tags'), [ 'a', 'newtag' ]); // new tag selectable
	assert.deepEqual(options(e, 'segment'), [ 'iot', 'work' ]); // expired lease's segment gone, new one in
	assert.equal(menu(e, 'segment').querySelector('summary')!.textContent, 'Segment (1)');
	await e.grid.update([ row({ ip: '10.0.0.9', segment: 'work' }) ]);
	assert.equal(shown(e), 0);                               // choice 'iot' still applies
	assert.ok(options(e, 'segment').includes('iot'));        // and stays listed so it can be undone
});

test('stale banner keeps the rows', async () => {
	const e = await env([ row() ]);
	e.grid.setStale('Router did not answer since 12:00:00');
	assert.equal(e.w.document.querySelector('.cl-stale').hidden, false);
	assert.match(e.w.document.querySelector('.cl-stale').textContent, /did not answer/);
	assert.equal(shown(e), 1);
	await e.grid.update([ row() ]);
	assert.equal(e.w.document.querySelector('.cl-stale').hidden, true);
});

test('empty answer is a valid empty table', async () => {
	const e = await env([]);
	assert.equal(shown(e), 0);
	assert.match(e.w.document.querySelector('.cl-counters').textContent, /0 of 0 shown/);
	assert.equal(options(e, 'segment').length, 0);
});

test('grouping title is text', async () => {
	const evil = `<img src=x onerror="window.pwned=1">`;
	const e = await env([ row({ segment: evil }) ]);
	const select = e.w.document.querySelector('.cl-group');
	select.value = 'segment';
	select.dispatchEvent(new e.w.Event('change'));
	await new Promise(r => setTimeout(r, 50));
	assert.equal(e.w.document.querySelectorAll('img').length, 0);
	assert.equal(e.w.pwned, undefined);
	const header = e.w.document.querySelector('.tabulator-group');
	assert.ok(header && header.textContent.includes(evil));
});

test('column menu hides and shows columns', async () => {
	const e = await env([ row() ]);
	const box = (k: string) => e.w.document.querySelector(`input[data-column="${k}"]`);
	assert.equal(box('vlan').checked, false);
	assert.equal(e.grid.table.getColumn('vlan').isVisible(), false);
	box('vlan').checked = true;
	box('vlan').dispatchEvent(new e.w.Event('change'));
	assert.equal(e.grid.table.getColumn('vlan').isVisible(), true);
	box('hostname').checked = false;
	box('hostname').dispatchEvent(new e.w.Event('change'));
	assert.equal(e.grid.table.getColumn('hostname').isVisible(), false);
});

test('next visit starts unfiltered; grouping is remembered', async () => {
	const rows = () => [ row({ segment: 'home' }), row({ segment: 'iot', ip: '10.0.0.2' }) ];
	const first = await env(rows());
	pick(first, 'segment', 'iot');
	const search = first.w.document.querySelector('.cl-search');
	search.value = 'host';
	search.dispatchEvent(new first.w.Event('input'));
	const select = first.w.document.querySelector('.cl-group');
	select.value = 'segment';
	select.dispatchEvent(new first.w.Event('change'));
	const second = await env(rows(), first);
	assert.equal(shown(second), 2);                                   // no hidden filter from the last visit
	assert.equal(second.w.document.querySelector('.cl-chips').hidden, true);
	assert.equal(second.w.document.querySelector('.cl-group').value, 'segment');
});

test('open menus close on outside click, on Escape, and when another opens', async () => {
	const e = await env([ row({ segment: 'home' }) ]);
	const d = e.w.document;
	const wait = () => new Promise(r => setTimeout(r, 30));
	const open = (key: string) => (menu(e, key) as any).open;
	(menu(e, 'segment') as any).open = true;
	d.querySelector('.cl-counters').dispatchEvent(new e.w.MouseEvent('click', { bubbles: true }));
	assert.equal(open('segment'), false);                    // click outside
	(menu(e, 'segment') as any).open = true;
	menu(e, 'segment').querySelector('input')!.dispatchEvent(new e.w.MouseEvent('click', { bubbles: true }));
	assert.equal(open('segment'), true);                     // click inside stays open
	d.dispatchEvent(new e.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
	assert.equal(open('segment'), false);                    // Escape
	(menu(e, 'segment') as any).open = true;
	await wait();
	(menu(e, 'tags') as any).open = true;
	await wait();
	assert.equal(open('segment'), false);                    // another one opened
	assert.equal(open('tags'), true);
});

test('active filters are visible as chips and can be removed there', async () => {
	const e = await env([ row({ segment: 'home', tags: [ 'a' ] }), row({ segment: 'iot', ip: '10.0.0.2', tags: [ 'a' ] }) ]);
	const chips = () => Array.from(e.w.document.querySelectorAll('.cl-chip')).map((c: any) => c.textContent);
	assert.deepEqual(chips(), []);
	assert.equal(e.w.document.querySelector('.cl-chips').hidden, true);
	pick(e, 'segment', 'home');
	pick(e, 'tags', 'a');
	const search = e.w.document.querySelector('.cl-search');
	search.value = 'host';
	search.dispatchEvent(new e.w.Event('input'));
	assert.deepEqual(chips(), [ 'Search: host ×', 'Segment: home ×', 'Tags: a ×' ]);
	assert.ok(menu(e, 'segment').classList.contains('cl-on'));
	assert.equal(shown(e), 1);
	(e.w.document.querySelectorAll('.cl-chip')[1] as any).click();     // remove "Segment: home"
	assert.deepEqual(chips(), [ 'Search: host ×', 'Tags: a ×' ]);
	assert.equal(menu(e, 'segment').classList.contains('cl-on'), false);
	assert.equal(shown(e), 2);
	(e.w.document.querySelectorAll('.cl-chip')[0] as any).click();     // remove the search
	assert.equal(search.value, '');
	assert.deepEqual(chips(), [ 'Tags: a ×' ]);
});

test('JSON export has the rows as they are', async () => {
	const e = await env([ row({ hostname: '=x' }) ]);
	e.w.document.querySelector('button[data-export="json"]').click();
	assert.equal(JSON.parse(e.captured.json!)[0].hostname, '=x');
});
