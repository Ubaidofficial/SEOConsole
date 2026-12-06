export const fmtInt = (n: number | null | undefined) => (n == null ? '–' : Math.round(n).toLocaleString('en-US'));
/** "1 click", "12 clicks", "-1 click": a whole count with its noun, singular when it rounds to one. */
export const fmtCount = (n: number, one: string, many = `${one}s`) => `${fmtInt(n)} ${Math.abs(Math.round(n)) === 1 ? one : many}`;
export const fmtCompact = (n: number) => Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(n);
export const fmtPct = (n: number | null | undefined, digits = 1) => (n == null || !Number.isFinite(n) ? '–' : `${(n * 100).toFixed(digits)}%`);
export const fmtPos = (n: number | null | undefined) => (n ? n.toFixed(1) : '–');
/** Signed percent. A change above +999% is shown as ">+999%": beyond that the exact figure is noise, not information. */
export const fmtSigned = (n: number | null, digits = 1) => {
	if (n == null || !Number.isFinite(n)) return '–';
	if (n > 9.99) return '>+999%';
	return `${n >= 0 ? '+' : '−'}${Math.abs(n * 100).toFixed(digits)}%`;
};
export const shortUrl = (u: string) => u.replace(/^https?:\/\/(www\.)?/, '');
export function ago(ms: number | null): string {
	if (!ms) return 'never';
	const s = Math.round((Date.now() - ms) / 1000);
	if (s < 90) return 'just now';
	if (s < 5400) return `${Math.round(s / 60)} min ago`;
	if (s < 129600) return `${Math.round(s / 3600)} h ago`;
	return `${Math.round(s / 86400)} d ago`;
}
/** Seconds as "1m 05s" (or "42s"): how GA4 shows engagement time. */
export const fmtDur = (s: number | null | undefined) => {
	if (s == null || !Number.isFinite(s)) return '–';
	const n = Math.round(s);
	return n < 60 ? `${n}s` : `${Math.floor(n / 60)}m ${String(n % 60).padStart(2, '0')}s`;
};
/** An amount in a currency (ISO 4217 code). Without a known code the number is shown plain rather than with a guessed symbol. */
export const fmtMoney = (n: number | null | undefined, currency?: string | null) => {
	if (n == null || !Number.isFinite(n)) return '–';
	const digits = Math.abs(n) >= 1000 ? 0 : 2;
	if (!currency) return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
	try {
		return n.toLocaleString('en-US', { style: 'currency', currency, minimumFractionDigits: digits, maximumFractionDigits: digits });
	} catch {
		return `${n.toLocaleString('en-US', { maximumFractionDigits: digits })} ${currency}`;
	}
};

/** A stat-card number: exact below 100,000 (15,779), short above it (889.8K, 46.7M); the exact figure goes in the hover title. */
export const fmtStat = (n: number) => (Math.abs(n) >= 100_000 ? fmtCompact(n) : fmtInt(n));

/**
 * A point in time with its time zone named ("Dec 5, 3:41 PM UTC"). On the server that zone is the server's (UTC), so a time printed
 * there is never mistaken for local time; in the browser it is the viewer's own. `what`: just the time, or the date and time.
 */
export function fmtWhen(ms: number, what: 'time' | 'datetime' = 'datetime', timeZone?: string): string {
	const o: Intl.DateTimeFormatOptions = what === 'time' ? { hour: 'numeric', minute: '2-digit', timeZoneName: 'short' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' };
	return new Date(ms).toLocaleString('en-US', { ...o, timeZone });
}
