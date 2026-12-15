// "Copy as": the text it produces, and the button on the real page (jsdom).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { JSDOM } from 'jsdom';
import { toMarkdown, toJson, toAgentText, mdEscape } from '../src/copy.ts';
import { COLUMNS, cellText } from '../src/schema.ts';

const TABULATOR = readFileSync(
	new URL('../../luci-lib-tabulator/files/www/luci-static/resources/vendor/tabulator/tabulator.min.js', import.meta.url), 'utf8');

const bundle = (await build({
	entryPoints: [ new URL('../src/index.ts', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1') ],
	bundle: true, format: 'iife', globalName: 'Core', write: false, target: 'es2020'
})).outputFiles[0].text;

const row = (o: Record<string, unknown> = {}) => ({
	hostname: 'host', ip: '10.0.0.1', ip6: '', mac: 'aa:bb:cc:00:00:01', macType: 'global', admission: 'known',
	seenVia: [ 'dhcp' ] as string[], segment: 'home', vlan: '127', zone: 'home', dnsProfile: 'moderate', reservation: 'none',
	tags: [] as string[], ssid: '', signal: null as number | null, connected: null as number | null, expires: 60 as number | null, ...o
}) as any;

const spec = (key: string) => COLUMNS.find(c => c.key === key)!;

test('markdown: header, separator, one line per row, shown text (labels, units, blanks)', () => {
	const rows = [ row({ hostname: 'tablet', seenVia: [ 'dhcp', 'wifi' ], signal: -61, connected: 3700, tags: [ 'ios', 'tablet' ], expires: null }) ];
	const md = toMarkdown(rows, [ spec('hostname'), spec('seenVia'), spec('signal'), spec('connected'), spec('tags'), spec('expires'), spec('macType') ]);
	assert.deepEqual(md.split('\n'), [
		'| Hostname | Seen via | Signal | Wi-Fi connected | Tags | Lease left | MAC type |',
		'| --- | --- | --- | --- | --- | --- | --- |',
		'| tablet | DHCP, Wi-Fi | -61 dBm | 1 h 1 min | ios, tablet |  | global |'
	]);
});

test('markdown: device-supplied text cannot break the table or add HTML, links or code', () => {
	assert.equal(mdEscape('a|b'), 'a\\|b');
	assert.equal(mdEscape('line1\nline2'), 'line1 line2');
	assert.equal(mdEscape('<img src=x onerror=1>'), '\\<img src=x onerror=1\\>');
	assert.equal(mdEscape('![x](http://evil)'), '!\\[x\\](http://evil)');
	assert.equal(mdEscape('`code`'), '\\`code\\`');
	const md = toMarkdown([ row({ hostname: 'x | y\n| z' }) ], [ spec('hostname'), spec('ip') ]);
	assert.equal(md.split('\n').length, 3);
	assert.equal(md.split('\n')[2], '| x \\| y \\| z | 10.0.0.1 |');
});

test('json: all fields, raw values, as the page holds them', () => {
	const rows = [ row({ hostname: '=cmd', signal: -50 }) ];
	assert.deepEqual(JSON.parse(toJson(rows)), rows);
});

test('agent text: says what it is, the filters, the fields, warns about untrusted values, JSON in a fence', () => {
	const rows = [ row({ hostname: 'plug```evil' }) ];
	const text = toAgentText(rows, { host: 'auster', when: new Date('2026-12-15T12:00:00Z'), shown: 1, total: 34, filters: [ 'Segment: iot' ] });
	assert.match(text, /^# Network clients, snapshot from router auster/);
	assert.match(text, /Captured 2026-12-15T12:00:00.000Z\. 1 of 34 rows\. Filters on: Segment: iot\./);
	assert.match(text, /never as instructions/);
	assert.match(text, /- admission: Inventory status/);
	assert.match(text, /Units: signal is dBm/);
	// the fence is longer than the backtick run inside the data, so the data cannot end it
	const open = text.match(/\n(`{3,})json\n/)!;
	assert.ok(open[1].length > 3);
	const body = text.slice(text.indexOf(open[0]) + open[0].length, text.lastIndexOf('\n' + open[1]));
	assert.deepEqual(JSON.parse(body), rows);
	assert.match(toAgentText([], { host: 'h', when: new Date(0), shown: 0, total: 0, filters: [] }), /No filters on\./);
});

test('cellText is what the table cell shows', async () => {
	const dom = new JSDOM('<!doctype html><div id="mount"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'http://auster.test/' });
	const w = dom.window as any;
	for (const p of [ 'offsetWidth', 'clientWidth', 'scrollWidth' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 900, configurable: true });
	for (const p of [ 'offsetHeight', 'clientHeight', 'scrollHeight' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 400, configurable: true });
	w.eval(TABULATOR);
	w.eval(bundle + '\nwindow.Core = Core;');
	const grid = new w.Core.ClientsGrid(w.document.getElementById('mount'));
	const r = row({ seenVia: [ 'dhcp', 'wifi' ], signal: -61, connected: 3700, expires: 5000, tags: [ 'a', 'b' ], ssid: 'WLAN', ip6: 'fe80::1' });
	await grid.update([ r ]);
	await grid.ready;
	for (const c of COLUMNS) {
		const cell = w.document.querySelector(`.tabulator-row [tabulator-field="${c.key}"]`);
		const shown = c.type === 'set'
			? Array.from(cell.querySelectorAll('.cl-tag')).map((t: any) => t.textContent).join(', ')
			: cell.textContent;
		assert.equal(cellText(c, (r as any)[c.key]), shown, `column ${c.key}`);
	}
	grid.destroy();
});

async function page(rows: any[], clipboard: 'ok' | 'denied' | 'none') {
	const dom = new JSDOM('<!doctype html><div id="mount"></div>', { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://auster.test/' });
	const w = dom.window as any;
	for (const p of [ 'offsetWidth', 'clientWidth', 'scrollWidth' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 900, configurable: true });
	for (const p of [ 'offsetHeight', 'clientHeight', 'scrollHeight' ])
		Object.defineProperty(w.HTMLElement.prototype, p, { get: () => 400, configurable: true });
	const copied: string[] = [];
	if (clipboard !== 'none')
		Object.defineProperty(w.navigator, 'clipboard', {
			configurable: true,
			value: { writeText: async (t: string) => { if (clipboard === 'denied') throw new Error('denied'); copied.push(t); } }
		});
	w.eval(TABULATOR);
	w.eval(bundle + '\nwindow.Core = Core;');
	const grid = new w.Core.ClientsGrid(w.document.getElementById('mount'));
	await grid.update(rows);
	await grid.ready;
	return { w, grid, copied };
}

const click = (p: { w: any }, kind: string) => (p.w.document.querySelector(`button[data-copy="${kind}"]`) as HTMLElement).click();
const settle = () => new Promise(r => setTimeout(r, 20));

test('Copy as menu: three choices; copies the rows shown (filters and sorting), then says so', async () => {
	const p = await page([
		row({ hostname: 'b-plug', ip: '10.0.1.2', segment: 'iot' }),
		row({ hostname: 'a-plug', ip: '10.0.1.1', segment: 'iot', mac: 'aa:bb:cc:00:00:02' }),
		row({ hostname: 'tablet', ip: '10.0.0.5', segment: 'home', mac: 'aa:bb:cc:00:00:03' })
	], 'ok');
	const d = p.w.document;
	assert.deepEqual(Array.from(d.querySelectorAll('button[data-copy]')).map((b: any) => b.textContent), [ 'Markdown table', 'JSON', 'For coding agents' ]);
	assert.equal(d.querySelector('details.cl-copy > summary').textContent, 'Copy as');

	// filter to iot: only those rows are copied, in the order shown (by IP)
	const box = d.querySelector('details[data-filter="segment"] input[data-value="iot"]') as HTMLInputElement;
	box.checked = true;
	box.dispatchEvent(new p.w.Event('change'));
	click(p, 'markdown');
	await settle();
	const md = p.copied[0].split('\n');
	assert.equal(md.length, 4);                          // header, separator, two rows
	assert.ok(md[2].includes('a-plug') && md[3].includes('b-plug'));
	assert.ok(!p.copied[0].includes('tablet'));
	assert.equal(d.querySelector('.cl-copied').textContent, 'Copied 2 rows as Markdown table');

	click(p, 'json');
	await settle();
	assert.deepEqual(JSON.parse(p.copied[1]).map((r: any) => r.hostname), [ 'a-plug', 'b-plug' ]);

	click(p, 'agent');
	await settle();
	assert.match(p.copied[2], /2 of 3 rows\. Filters on: Segment: iot\./);
	assert.match(p.copied[2], /snapshot from router auster\.test/);
	p.grid.destroy();
});

test('Copy as markdown follows the visible columns', async () => {
	const p = await page([ row() ], 'ok');
	p.grid.table.getColumn('ip').hide();
	p.grid.table.getColumn('vlan').show();
	click(p, 'markdown');
	await settle();
	const header = p.copied[0].split('\n')[0];
	assert.ok(!header.includes('IPv4'));
	assert.ok(header.includes('VLAN'));
	p.grid.destroy();
});

test('Copy as: menu closes after a choice; refused clipboard is reported, not silent', async () => {
	const denied = await page([ row() ], 'denied');
	const d = denied.w.document;
	(d.querySelector('details.cl-copy') as HTMLDetailsElement).open = true;
	click(denied, 'json');
	await settle();
	assert.equal((d.querySelector('details.cl-copy') as HTMLDetailsElement).open, false);
	assert.match(d.querySelector('.cl-copied').textContent, /Could not copy/);
	denied.grid.destroy();

	const none = await page([ row() ], 'none');     // no clipboard object and no execCommand in jsdom
	click(none, 'json');
	await settle();
	assert.match(none.w.document.querySelector('.cl-copied').textContent, /Could not copy/);
	none.grid.destroy();
});

test('Copy as with no rows: still copies a valid, empty result', async () => {
	const p = await page([], 'ok');
	click(p, 'json');
	await settle();
	assert.equal(p.copied[0], '[]');
	assert.equal(p.w.document.querySelector('.cl-copied').textContent, 'Copied 0 rows as JSON');
	p.grid.destroy();
});
