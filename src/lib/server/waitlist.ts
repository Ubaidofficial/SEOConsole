import { db } from './db';
import { postWebhook, webhook } from './digest';

/**
 * The hosted plan is not open yet, so seoconsole.app offers a waitlist instead of a sign-up. The form posts here from another
 * origin without JavaScript (a plain form), so this stays small: one address per person, no account, nothing sent back to them.
 */
export const WAITLIST_PER_HOUR = 5;
const EMAIL = /^[^\s@<>()",;:]{1,64}@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/;
const recent = new Map<string, number[]>();

/** Several sign-ups from one address an hour is a script, not a person. */
export function waitlistLimited(ip: string, now = Date.now()): boolean {
	const hits = (recent.get(ip) ?? []).filter((t) => now - t < 3600_000);
	hits.push(now);
	recent.set(ip, hits);
	if (recent.size > 5000) recent.clear();
	return hits.length > WAITLIST_PER_HOUR;
}

export type WaitlistResult = { ok: true; added: boolean } | { ok: false; error: string };

export function joinWaitlist(raw: unknown, source: string | null, now = Date.now()): WaitlistResult {
	const email = String(raw ?? '').trim().toLowerCase();
	if (email.length > 254 || !EMAIL.test(email)) return { ok: false, error: 'That does not look like an email address.' };
	const r = db().prepare('INSERT OR IGNORE INTO waitlist (email, source, created_at) VALUES (?,?,?)').run(email, source?.slice(0, 200) ?? null, now);
	return { ok: true, added: r.changes > 0 };
}

export const waitlistCount = () => (db().prepare('SELECT COUNT(*) n FROM waitlist').get() as { n: number }).n;

export interface WaitlistEntry { email: string; source: string | null; createdAt: number }
/** Newest first, for the Waitlist page. */
export function listWaitlist(limit = 5000): WaitlistEntry[] {
	return (db().prepare('SELECT email, source, created_at FROM waitlist ORDER BY created_at DESC, id DESC LIMIT ?').all(limit) as { email: string; source: string | null; created_at: number }[]).map((r) => ({ email: r.email, source: r.source, createdAt: r.created_at }));
}

/** The list as CSV, with any cell that a spreadsheet would read as a formula made safe. */
export function waitlistCsv(rows: WaitlistEntry[]): string {
	const cell = (v: string) => {
		const t = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
		return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
	};
	return ['email,joined,page', ...rows.map((r) => [r.email, new Date(r.createdAt).toISOString(), r.source ?? ''].map(cell).join(','))].join('\n') + '\n';
}

/** Tell the owner on the default webhook, when there is one. A failed post never fails the sign-up. */
export async function announceSignup(email: string, fetchImpl: typeof fetch = fetch): Promise<void> {
	if (!webhook().url) return;
	try {
		await postWebhook(`SEOConsole waitlist: ${email} joined (${waitlistCount()} waiting)`, { waitlist: { email, total: waitlistCount() } }, fetchImpl);
	} catch {
		/* the address is stored either way */
	}
}
