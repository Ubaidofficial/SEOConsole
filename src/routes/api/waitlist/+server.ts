import type { RequestHandler } from './$types';
import { announceSignup, joinWaitlist, waitlistLimited } from '$lib/server/waitlist';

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
	let ip = 'unknown';
	try {
		ip = request.headers.get('x-forwarded-for')?.split(',')[0].trim() || getClientAddress();
	} catch {
		/* no address in tests */
	}
	if (waitlistLimited(ip)) return reply(429, { ok: false, error: 'Too many tries. Wait an hour.' }, '#waitlist-error');
	const from = request.headers.get('referer');
	const source = from && SITES.has(new URL(from).origin) ? new URL(from).pathname : null;
	const r = joinWaitlist(email, source);
	if (!r.ok) return reply(400, r, '#waitlist-error');
	if (r.added) void announceSignup(String(email).trim().toLowerCase());
	return reply(200, { ok: true }, '#waitlist-thanks');
};
