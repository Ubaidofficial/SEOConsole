/**
 * CSV for the download buttons of lists that are not a DataTable (Actions, Links, Cannibalization, On-page). Cells that start like a
 * formula (= + - @) get a leading quote so a spreadsheet shows them as text instead of running them.
 */
export function csvCell(v: unknown): string {
	const s = v == null ? '' : String(v);
	const safe = typeof v === 'string' && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
	return /[",\n\r]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

export function toCsv(header: string[], rows: unknown[][]): string {
	return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n');
}

/** Save the rows as `<name>.csv` in the browser (with a byte-order mark, so Excel reads accents correctly). */
export function downloadCsv(name: string, header: string[], rows: unknown[][]) {
	const url = URL.createObjectURL(new Blob(['﻿' + toCsv(header, rows)], { type: 'text/csv;charset=utf-8' }));
	const a = Object.assign(document.createElement('a'), { href: url, download: `${name.replace(/[^\w.-]+/g, '-')}.csv` });
	a.click();
	setTimeout(() => URL.revokeObjectURL(url), 1000);
}
