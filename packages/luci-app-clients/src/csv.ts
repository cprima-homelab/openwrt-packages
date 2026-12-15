// Export helpers. DHCP hostnames come from the devices themselves, so a cell
// can start with a character that a spreadsheet reads as a formula.

const DANGEROUS = /^[=+\-@\t\r]/;

/** Text cell: a leading apostrophe stops a spreadsheet from running it as a formula. */
export function safeCell(value: unknown): string {
	const text = Array.isArray(value) ? value.join(' ') : String(value ?? '');
	return DANGEROUS.test(text) ? `'${text}` : text;
}

function quote(text: string): string {
	return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(header: string[], rows: unknown[][]): string {
	return [ header, ...rows.map(r => r.map(safeCell)) ]
		.map(line => line.map(c => quote(String(c))).join(','))
		.join('\r\n') + '\r\n';
}
