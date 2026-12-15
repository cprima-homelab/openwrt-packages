// One list describes every column. Table definition, filter bar, labels and
// the CSV protection are all derived from it, so a column cannot exist
// without the protection.

import type { Row } from './normalize.ts';
import { safeCell } from './csv.ts';
import { ipToInt } from './normalize.ts';
import { el } from './dom.ts';

export const SCHEMA_VERSION = 'v2';

export type ColumnType = 'text' | 'ip' | 'enum' | 'set' | 'duration' | 'signal';

export interface ColumnSpec {
	key: keyof Row & string;
	label: string;
	type: ColumnType;
	/** Shown at first visit; the user can change it (kept in the browser). */
	visible: boolean;
	/** For enum columns: raw value -> text shown. Unlisted values show as they are. */
	labels?: Record<string, string>;
	minWidth: number;
	/** Let the badges of this column wrap to a second line instead of being cut off. */
	wrap?: boolean;
}

export const COLUMNS: ColumnSpec[] = [
	{ key: 'hostname', label: 'Hostname', type: 'text', visible: true, minWidth: 130 },
	{ key: 'ip', label: 'IPv4', type: 'ip', visible: true, minWidth: 110 },
	{ key: 'ip6', label: 'IPv6', type: 'text', visible: false, minWidth: 160 },
	{ key: 'mac', label: 'MAC address', type: 'text', visible: true, minWidth: 150 },
	{
		key: 'macType', label: 'MAC type', type: 'enum', visible: true, minWidth: 130,
		labels: { local: 'locally administered', global: 'global', multicast: 'multicast', unknown: 'unknown' }
	},
	{
		// Known = the MAC has a host entry in /etc/config/dhcp. It is not a statement about network access.
		key: 'admission', label: 'Inventory status', type: 'enum', visible: true, minWidth: 120,
		labels: { known: 'known', unknown: 'unknown' }
	},
	{
		// A neighbour entry only says the router has seen the device, not that it is connected now.
		key: 'seenVia', label: 'Seen via', type: 'set', visible: true, minWidth: 210, wrap: true,
		labels: { dhcp: 'DHCP', wifi: 'Wi-Fi', neighbour: 'neighbour' }
	},
	{ key: 'segment', label: 'Segment', type: 'enum', visible: true, minWidth: 100 },
	{ key: 'ssid', label: 'SSID', type: 'text', visible: false, minWidth: 120 },
	{ key: 'signal', label: 'Signal', type: 'signal', visible: true, minWidth: 90 },
	{ key: 'connected', label: 'Wi-Fi connected', type: 'duration', visible: true, minWidth: 110 },
	{ key: 'vlan', label: 'VLAN', type: 'enum', visible: false, minWidth: 70 },
	{ key: 'zone', label: 'Firewall zone', type: 'enum', visible: false, minWidth: 110 },
	{ key: 'dnsProfile', label: 'DNS profile', type: 'enum', visible: false, minWidth: 110 },
	{
		key: 'reservation', label: 'Reservation', type: 'enum', visible: false, minWidth: 130,
		labels: {
			none: 'none', match: 'reserved', mismatch: 'reserved for another address',
			'address-taken': 'address reserved for another device'
		}
	},
	{ key: 'tags', label: 'Tags', type: 'set', visible: true, minWidth: 140 },
	{ key: 'expires', label: 'Lease left', type: 'duration', visible: true, minWidth: 90 }
];

export function labelOf(spec: ColumnSpec, value: string): string {
	return spec.labels?.[value] ?? value;
}

/** The text a cell shows (and Copy as writes) for a value of this column. */
export function cellText(spec: ColumnSpec, value: unknown): string {
	switch (spec.type) {
	case 'enum':
		return labelOf(spec, String(value));
	case 'set':
		return Array.isArray(value) ? value.map(v => labelOf(spec, String(v))).join(', ') : '';
	case 'duration':
		return duration(value as number | null);
	case 'signal':
		return typeof value === 'number' ? `${value} dBm` : '';
	default:
		return value === null || value === undefined ? '' : String(value);
	}
}

export function duration(seconds: number | null): string {
	if (seconds === null || seconds === undefined)
		return '';
	if (!(seconds > 0))
		return '0 s';
	const d = Math.floor(seconds / 86400);
	const h = Math.floor(seconds % 86400 / 3600);
	const m = Math.floor(seconds % 3600 / 60);
	const s = Math.floor(seconds % 60);
	if (d)
		return `${d} d ${h} h`;
	if (h)
		return `${h} h ${m} min`;
	if (m)
		return `${m} min`;
	return `${s} s`;
}

function ipSorter(a: unknown, b: unknown): number {
	return (ipToInt(String(a)) ?? -1) - (ipToInt(String(b)) ?? -1);
}

/**
 * Export value of a cell, for every file type Tabulator writes from the columns
 * (CSV, and anything else that could be opened in a spreadsheet). Tabulator does
 * not tell this function which file type is written, so it cannot be skipped for
 * JSON: the JSON button writes the raw rows itself (see grid.ts).
 */
export function exportValue(value: unknown): unknown {
	return safeCell(value);
}

/** Tabulator column definitions. Every column gets the CSV protection here and nowhere else. */
export function tabulatorColumns(specs: ColumnSpec[] = COLUMNS): Record<string, unknown>[] {
	return specs.map(spec => {
		const column: Record<string, unknown> = {
			title: spec.label,
			field: spec.key,
			minWidth: spec.minWidth,
			visible: spec.visible,
			cssClass: spec.wrap ? 'cl-wrap' : undefined,
			// Central CSV protection: text that a spreadsheet would run as a formula.
			accessorDownload: exportValue
		};
		switch (spec.type) {
		case 'text':
			column.formatter = 'plaintext';
			column.headerFilter = 'input';
			column.headerFilterPlaceholder = spec.label;
			break;
		case 'ip':
			column.sorter = ipSorter;
			column.formatter = 'plaintext';
			column.headerFilter = 'input';
			column.headerFilterPlaceholder = spec.label;
			break;
		case 'enum':
			column.formatter = (cell: { getValue(): string }) => el('span', {}, labelOf(spec, String(cell.getValue())));
			break;
		case 'set':
			column.sorter = (a: unknown, b: unknown) => String(a).localeCompare(String(b));
			column.formatter = (cell: { getValue(): string[] }) => {
				const wrap = el('span', { class: 'cl-tags' });
				for (const tag of cell.getValue() ?? [])
					wrap.appendChild(el('span', { class: 'cl-tag' }, labelOf(spec, tag)));
				return wrap;
			};
			break;
		case 'duration':
			column.sorter = 'number';
			column.sorterParams = { alignEmptyValues: 'bottom' };
			column.formatter = (cell: { getValue(): number | null }) => el('span', {}, duration(cell.getValue()));
			break;
		case 'signal':
			column.sorter = 'number';
			column.sorterParams = { alignEmptyValues: 'bottom' };
			column.formatter = (cell: { getValue(): number | null }) => {
				const v = cell.getValue();
				return el('span', {}, typeof v === 'number' ? `${v} dBm` : '');
			};
			break;
		}
		return column;
	});
}
