import type { RequestHandler } from './$types';
import { announceSignup, joinWaitlist, waitlistLimited } from '$lib/server/waitlist';
import { clientKey } from '$lib/server/guard';

// The waitlist form on seoconsole.app (a static page) posts here. Public, like /login: no session, no API key.
const SITE = 'https://seoconsole.app';
const SITES = new Set([SITE, 'https://www.seoconsole.app']);

const back = (hash: string) => new Response(null, { status: 303, headers: { location: `${SITE}/${hash}`, 'cache-control': 'no-store' } });

export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const wantsJson = /^application\/json/i.test(request.headers.get('content-type') ?? '') || /^application\/json/i.test(request.headers.get('accept') ?? '');
	const reply = (status: number, body: Record<string, unknown>, hash: string) => (wantsJson ? Response.json(body, { status, headers: { 'cache-control': 'no-store' } }) : back(hash));
	let email: unknown, trap: unknown;
	try {
		if (/^application\/json/i.test(request.headers.get('content-type') ?? '')) ({ email, company: trap } = (await request.json()) as Record<string, unknown>);
		else {
			const f = await request.formData();
			email = f.get('email');
			trap = f.get('company');
		}
	} catch {
		return reply(400, { ok: false, error: 'Could not read the form.' }, '#waitlist-error');
	}
	// a hidden field people never see: a bot that fills it is told it worked and nothing is stored
	if (trap) return reply(200, { ok: true }, '#waitlist-thanks');
	// The address as the server is configured to read it (ADDRESS_HEADER behind a proxy), never a raw X-Forwarded-For: its first value is
	// whatever the sender wrote, so a bot could change it on every try and never reach the limit.
	if (waitlistLimited(clientKey(getClientAddress))) return reply(429, { ok: false, error: 'Too many tries. Wait an hour.' }, '#waitlist-error');
	let source: string | null = null;
	try {
		const from = new URL(request.headers.get('referer') ?? '');
		if (SITES.has(from.origin)) source = from.pathname;
	} catch {
		/* no Referer, or not a URL: the signup still counts, without a source page */
	}
	const r = joinWaitlist(email, source);
	if (!r.ok) return reply(400, r, '#waitlist-error');
	if (r.added) void announceSignup(String(email).trim().toLowerCase());
	return reply(200, { ok: true }, '#waitlist-thanks');
};
