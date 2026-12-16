// The page's table: Tabulator for rows, sorting, grouping, column handling and
// export; our own small toolbar for search, filter menus, counters and the
// column menu. Filter menus are built from the rows, so a new segment or tag
// shows up without any code change. Nothing from the network is ever inserted
// as HTML (see dom.ts); Tabulator's own list filters are not used because they
// insert their values as HTML.

import type { Row } from './normalize.ts';
import { COLUMNS, SCHEMA_VERSION, labelOf, tabulatorColumns, type ColumnSpec } from './schema.ts';
import { COPY_LABELS, copyText, toAgentText, toJson, toMarkdown, type CopyKind } from './copy.ts';
import { el } from './dom.ts';
import { ANON_HOST, Anonymizer } from './anonymize.ts';

declare const Tabulator: any;

const STORE_KEY = `luci-app-clients:${SCHEMA_VERSION}:state`;
const GROUPS = [ 'none', 'segment', 'dnsProfile', 'zone', 'macType' ] as const;

interface State {
	search: string;
	selected: Record<string, string[]>;
	groupBy: string;
}

// Only the grouping is remembered between visits. Search and filter choices are not:
// a table that opens already filtered looks as if rows were missing.
function loadState(): State {
	const state: State = { search: '', selected: {}, groupBy: 'none' };
	try {
		const raw = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null');
		if (raw && typeof raw === 'object' && GROUPS.includes(raw.groupBy))
			state.groupBy = raw.groupBy;
	} catch (e) { /* no saved state, or storage not allowed */ }
	return state;
}

function saveState(state: State): void {
	try {
		localStorage.setItem(STORE_KEY, JSON.stringify({ groupBy: state.groupBy }));
	} catch (e) { /* storage not allowed: the page still works */ }
}

const FILTERED = COLUMNS.filter(c => c.type === 'enum' || c.type === 'set');

export class ClientsGrid {
	readonly ready: Promise<void>;
	readonly root: HTMLElement;
	private table: any;
	private built = false;
	private rows: Row[] = [];
	private state: State = loadState();
	private searchBox!: HTMLInputElement;
	private counters!: HTMLElement;
	private chips!: HTMLElement;
	private onDocClick!: (ev: Event) => void;
	private onKey!: (ev: KeyboardEvent) => void;
	private banner!: HTMLElement;
	private copyStatus!: HTMLElement;
	/** The rows as the router gave them; this.rows is what is shown (made-up values while anonymized). */
	private rawRows: Row[] = [];
	private anon: Anonymizer | null = null;
	private anonButton!: HTMLElement;
	private anonNote!: HTMLElement;
	private copyTimer?: ReturnType<typeof setTimeout>;
	private menus = new Map<string, HTMLElement>();

	constructor(container: HTMLElement) {
		this.root = el('div', { class: 'cl-root' });
		this.root.appendChild(this.buildToolbar());
		this.chips = el('div', { class: 'cl-chips' });
		this.root.appendChild(this.chips);
		this.anonNote = el('div', { class: 'cl-anon-note', role: 'status', hidden: true },
			'Anonymized view: hostnames, IP addresses and MAC addresses are made up (example values from textbooks and standards). Copy and export use them too.');
		this.root.appendChild(this.anonNote);
		this.counters = el('div', { class: 'cl-counters', role: 'status' });
		this.banner = el('div', { class: 'cl-stale', hidden: true });
		const holder = el('div', { class: 'cl-grid' });
		this.root.append(this.counters, this.banner, holder);
		container.appendChild(this.root);

		// Open menus close on a click outside, on Escape, and when another one opens.
		const openMenus = () => Array.from(this.root.querySelectorAll<HTMLDetailsElement>('details.cl-menu[open]'));
		this.onDocClick = (ev: Event) => {
			for (const m of openMenus())
				if (!m.contains(ev.target as Node))
					m.open = false;
		};
		this.onKey = (ev: KeyboardEvent) => {
			if (ev.key === 'Escape')
				for (const m of openMenus())
					m.open = false;
		};
		this.root.addEventListener('toggle', (ev: Event) => {
			const t = ev.target as HTMLDetailsElement;
			if (t.open)
				for (const m of openMenus())
					if (m !== t)
						m.open = false;
		}, true);
		document.addEventListener('click', this.onDocClick);
		document.addEventListener('keydown', this.onKey);

		this.table = new Tabulator(holder, {
			data: [],
			layout: 'fitColumns',
			renderVertical: 'basic',
			movableColumns: true,
			placeholder: 'No clients',
			columns: tabulatorColumns(),
			initialSort: [ { column: 'segment', dir: 'asc' }, { column: 'ip', dir: 'asc' } ],
			persistence: { sort: true, columns: [ 'visible' ] },
			persistenceID: `clients-${SCHEMA_VERSION}`,
			groupBy: this.state.groupBy === 'none' ? false : this.state.groupBy,
			// Group titles are text; the default builds a string that is read as HTML.
			groupHeader: (value: unknown, count: number) => el('span', {}, `${value} (${count})`),
			downloadConfig: { columnHeaders: true }
		});
		this.ready = new Promise(resolve => {
			this.table.on('tableBuilt', () => {
				this.built = true;
				// Boxes show the real state once the table has restored the saved choice.
				if (this.columnMenu)
					this.syncColumnBoxes(this.columnMenu);
				this.table.setFilter(this.predicate);
				this.table.replaceData(this.rows)
					.then(() => { this.table.redraw(true); this.refreshCounters(); })
					.then(() => resolve());
			});
		});
		this.table.on('dataFiltered', () => this.refreshCounters());
		this.refreshMenus();
		this.refreshChips();
		this.refreshCounters();
	}

	// ---- data ----

	/**
	 * New rows from the router. Filters, sorting and column choice stay as they are.
	 * notice: shown when some sources could not be read (the rest is still shown).
	 */
	update(rows: Row[], notice: string | null = null): Promise<void> {
		this.rawRows = rows;
		this.rows = this.anon ? this.anon.apply(rows) : rows;
		this.setStale(notice);
		this.refreshMenus();
		if (!this.built)
			return this.ready;
		return this.table.replaceData(this.rows).then(() => this.refreshCounters());
	}

	/** The router did not answer: keep the rows, say so. */
	setStale(message: string | null): void {
		this.banner.textContent = message ?? '';
		this.banner.hidden = message === null;
	}

	/** Rows that pass search and filter menus (the column header boxes are applied by Tabulator). */
	private predicate = (row: Row): boolean => this.passes(row);

	/** Same test, but a menu can leave out its own choice (to count what picking a value would show). */
	private passes(row: Row, exceptMenu?: string): boolean {
		const q = this.state.search.trim().toLowerCase();
		if (q) {
			const text = [ row.hostname, row.ip, row.ip6, row.mac, row.macType, row.admission, row.segment, row.ssid, row.vlan, row.zone,
				row.dnsProfile, row.reservation, ...row.seenVia, ...row.tags ].join(' ').toLowerCase();
			if (!text.includes(q))
				return false;
		}
		for (const spec of FILTERED) {
			if (spec.key === exceptMenu)
				continue;
			const chosen = this.state.selected[spec.key];
			if (!chosen || chosen.length === 0)
				continue;
			const value = row[spec.key];
			const values = Array.isArray(value) ? value : [ String(value) ];
			if (!values.some(v => chosen.includes(v)))
				return false;
		}
		return true;
	}

	private applyFilters(): void {
		saveState(this.state);
		if (this.built)
			this.table.refreshFilter();
		this.refreshMenus();
		this.refreshChips();
		this.refreshCounters();
	}

	/** Every active search or filter choice, visible and removable with one click. */
	private refreshChips(): void {
		const chips: HTMLElement[] = [];
		const chip = (text: string, remove: () => void) =>
			chips.push(el('button', { type: 'button', class: 'cl-chip', title: 'Remove this filter', click: remove }, `${text} ×`));
		if (this.state.search.trim())
			chip(`Search: ${this.state.search.trim()}`, () => { this.state.search = ''; this.searchBox.value = ''; this.applyFilters(); });
		for (const spec of FILTERED)
			for (const v of this.state.selected[spec.key] ?? [])
				chip(`${spec.label}: ${labelOf(spec, v)}`, () => {
					this.state.selected[spec.key] = (this.state.selected[spec.key] ?? []).filter(x => x !== v);
					this.applyFilters();
				});
		this.chips.replaceChildren(...chips);
		this.chips.hidden = chips.length === 0;
	}

	private refreshCounters(): void {
		const active: Row[] = this.built ? this.table.getData('active') : [];
		const shown = active.length;
		const macs = new Set(this.rows.map(r => r.mac)).size;
		const shownMacs = new Set(active.map(r => r.mac)).size;
		const local = this.rows.filter(r => r.macType === 'local').length;
		const untagged = this.rows.filter(r => r.tags.length === 0).length;
		const unknown = this.rows.filter(r => r.admission === 'unknown').length;
		this.counters.textContent = `${shown} of ${this.rows.length} shown · ${shownMacs} of ${macs} distinct MAC · ${local} locally administered MAC · ${untagged} without tag · ${unknown} unknown`;
	}

	// ---- toolbar ----

	private buildToolbar(): HTMLElement {
		this.searchBox = el('input', {
			type: 'search', class: 'cbi-input-text cl-search', placeholder: 'Search all columns',
			'aria-label': 'Search all columns',
			input: () => { this.state.search = this.searchBox.value; this.applyFilters(); }
		}) as HTMLInputElement;
		this.searchBox.value = this.state.search;

		const bar = el('div', { class: 'cl-toolbar' }, this.searchBox);
		for (const spec of FILTERED) {
			const menu = el('details', { class: 'cl-menu', 'data-filter': spec.key });
			this.menus.set(spec.key, menu);
			bar.appendChild(menu);
		}
		bar.appendChild(this.buildGroupSelect());
		bar.appendChild(this.buildColumnMenu());
		bar.appendChild(el('button', { class: 'cbi-button', type: 'button', click: () => this.clearFilters() }, 'Clear filters'));
		this.copyStatus = el('span', { class: 'cl-copied', role: 'status' });
		bar.append(this.buildCopyMenu(), this.copyStatus);
		this.anonButton = el('button', {
			class: 'cbi-button cl-anon-btn', type: 'button', 'aria-pressed': 'false',
			title: 'Replace hostnames, IP addresses and MAC addresses with example values',
			click: () => this.toggleAnonymize()
		}, 'Anonymize');
		bar.appendChild(this.anonButton);
		bar.appendChild(el('button', { class: 'cbi-button', type: 'button', 'data-export': 'csv', click: () => this.table.download('csv', this.fileName('csv')) }, 'CSV'));
		bar.appendChild(el('button', { class: 'cbi-button', type: 'button', 'data-export': 'json', click: () => this.exportJson() }, 'JSON'));
		return bar;
	}

	/** Anonymize on: show made-up hostnames, IPs and MACs. Off: the real ones again (the made-up mapping is forgotten). */
	private toggleAnonymize(): void {
		this.anon = this.anon ? null : new Anonymizer();
		this.rows = this.anon ? this.anon.apply(this.rawRows) : this.rawRows;
		this.anonButton.classList.toggle('cl-on', this.anon !== null);
		this.anonButton.setAttribute('aria-pressed', this.anon ? 'true' : 'false');
		this.anonNote.hidden = this.anon === null;
		this.copyStatus.textContent = '';
		this.refreshMenus();
		if (this.built)
			this.table.replaceData(this.rows).then(() => this.refreshCounters());
		else
			this.refreshCounters();
	}

	private fileName(ext: string): string {
		return `clients${this.anon ? '-anonymized' : ''}.${ext}`;
	}

	/** "Copy as": what is shown right now (filters and sorting applied), as Markdown, JSON or text for a coding assistant. */
	private buildCopyMenu(): HTMLElement {
		const menu = el('details', { class: 'cl-menu cl-copy' }, el('summary', {}, 'Copy as'));
		const body = el('div', { class: 'cl-menu-body' });
		for (const kind of Object.keys(COPY_LABELS) as CopyKind[])
			body.appendChild(el('button', {
				class: 'cbi-button cl-copy-item', type: 'button', 'data-copy': kind,
				click: () => { (menu as HTMLDetailsElement).open = false; void this.copyAs(kind); }
			}, COPY_LABELS[kind]));
		menu.appendChild(body);
		return menu;
	}

	/** Text of every filter that is on, for the "for coding agents" header. */
	private describeFilters(): string[] {
		const out: string[] = [];
		if (this.state.search.trim())
			out.push(`search "${this.state.search.trim()}"`);
		for (const spec of FILTERED) {
			const chosen = this.state.selected[spec.key] ?? [];
			if (chosen.length)
				out.push(`${spec.label}: ${chosen.map(v => labelOf(spec, v)).join(', ')}`);
		}
		for (const f of this.built ? this.table.getHeaderFilters() as { field: string; value: unknown }[] : []) {
			const spec = COLUMNS.find(c => c.key === f.field);
			if (spec && f.value !== '' && f.value !== null && f.value !== undefined)
				out.push(`${spec.label}: ${Array.isArray(f.value) ? f.value.join(', ') : String(f.value)}`);
		}
		return out;
	}

	private async copyAs(kind: CopyKind): Promise<void> {
		const rows: Row[] = this.built ? this.table.getData('active') : [];
		const specs = this.built
			? (this.table.getColumns() as any[]).filter(c => c.isVisible())
				.map(c => COLUMNS.find(s => s.key === c.getField())).filter((s): s is ColumnSpec => !!s)
			: COLUMNS.filter(s => s.visible);
		const text = kind === 'markdown' ? toMarkdown(rows, specs)
			: kind === 'json' ? toJson(rows)
			: toAgentText(rows, { host: this.anon ? ANON_HOST : window.location.hostname, when: new Date(), shown: rows.length, total: this.rows.length, filters: this.describeFilters() });
		const ok = await copyText(text);
		this.copyStatus.textContent = ok
			? `Copied ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} as ${COPY_LABELS[kind]}${this.anon ? ' (anonymized)' : ''}`
			: 'Could not copy: the browser refused clipboard access';
		clearTimeout(this.copyTimer);
		this.copyTimer = setTimeout(() => { this.copyStatus.textContent = ''; }, 5000);
	}

	/** The rows that pass the filters, as they are (no spreadsheet protection: JSON is for programs). */
	private exportJson(): void {
		const rows = this.table.getData('active');
		this.table.download(
			(_list: unknown, _options: unknown, setFileContents: (c: string, mime: string) => void) =>
				setFileContents(JSON.stringify(rows, null, 2), 'application/json'),
			this.fileName('json'));
	}

	private buildGroupSelect(): HTMLElement {
		const select = el('select', {
			class: 'cbi-input-select cl-group', 'aria-label': 'Group by',
			change: () => {
				this.state.groupBy = (select as HTMLSelectElement).value;
				saveState(this.state);
				if (this.built)
					this.table.setGroupBy(this.state.groupBy === 'none' ? false : this.state.groupBy);
			}
		}) as HTMLSelectElement;
		for (const g of GROUPS) {
			const spec = COLUMNS.find(c => c.key === g);
			const option = el('option', { value: g }, g === 'none' ? 'No grouping' : `Group by ${spec?.label ?? g}`) as HTMLOptionElement;
			select.appendChild(option);
		}
		select.value = this.state.groupBy;
		return select;
	}

	private buildColumnMenu(): HTMLElement {
		const menu = el('details', { class: 'cl-menu cl-columns' }, el('summary', {}, 'Columns'));
		const list = el('div', { class: 'cl-menu-body' });
		for (const spec of COLUMNS) {
			const box = el('input', { type: 'checkbox', 'data-column': spec.key }) as HTMLInputElement;
			box.checked = spec.visible;
			box.addEventListener('change', () => {
				if (!this.built)
					return;
				const column = this.table.getColumn(spec.key);
				box.checked ? column.show() : column.hide();
				this.table.redraw(true); // columns fill the full width again
			});
			list.appendChild(el('label', {}, box, ' ', spec.label));
		}
		menu.appendChild(list);
		this.columnMenu = menu;
		return menu;
	}

	private columnMenu?: HTMLElement;

	private syncColumnBoxes(menu: HTMLElement): void {
		for (const box of Array.from(menu.querySelectorAll<HTMLInputElement>('input[data-column]'))) {
			const column = this.table.getColumn(box.dataset.column);
			if (column)
				box.checked = column.isVisible();
		}
	}

	/** Rebuild the options of every filter menu from the current rows; keep what is chosen. */
	private refreshMenus(): void {
		for (const spec of FILTERED) {
			const menu = this.menus.get(spec.key);
			if (menu)
				this.fillMenu(menu, spec);
		}
		if (this.built && this.columnMenu)
			this.syncColumnBoxes(this.columnMenu);
	}

	private fillMenu(menu: HTMLElement, spec: ColumnSpec): void {
		// Every value that exists is listed. The number is how many rows picking it would show
		// together with the search and the other menus (0 = the other filters hide all of them).
		const counts = new Map<string, number>();
		for (const row of this.rows) {
			const value = row[spec.key];
			const fits = this.passes(row, spec.key) ? 1 : 0;
			for (const v of Array.isArray(value) ? value : [ String(value) ])
				counts.set(v, (counts.get(v) ?? 0) + fits);
		}
		const chosen = this.state.selected[spec.key] ?? [];
		// A choice stays listed even when no row has it right now.
		for (const v of chosen)
			if (!counts.has(v))
				counts.set(v, 0);
		const values = [ ...counts.keys() ].sort((a, b) => labelOf(spec, a).localeCompare(labelOf(spec, b)));

		menu.classList.toggle('cl-on', chosen.length > 0);
		const summary = el('summary', {}, chosen.length ? `${spec.label} (${chosen.length})` : spec.label);
		const body = el('div', { class: 'cl-menu-body' });
		for (const v of values) {
			const box = el('input', { type: 'checkbox', 'data-value': v }) as HTMLInputElement;
			box.checked = chosen.includes(v);
			box.addEventListener('change', () => {
				const now = new Set(this.state.selected[spec.key] ?? []);
				box.checked ? now.add(v) : now.delete(v);
				this.state.selected[spec.key] = [ ...now ];
				this.applyFilters();
			});
			body.appendChild(el('label', {}, box, ` ${labelOf(spec, v)} (${counts.get(v)})`));
		}
		if (values.length === 0)
			body.appendChild(el('span', { class: 'cl-empty' }, 'no values yet'));
		menu.replaceChildren(summary, body);
	}

	private clearFilters(): void {
		this.state.search = '';
		this.state.selected = {};
		this.searchBox.value = '';
		if (this.built)
			this.table.clearHeaderFilter();
		this.applyFilters();
	}

	destroy(): void {
		clearTimeout(this.copyTimer);
		document.removeEventListener('click', this.onDocClick);
		document.removeEventListener('keydown', this.onKey);
		if (this.built)
			this.table.destroy();
		this.root.remove();
	}
}
