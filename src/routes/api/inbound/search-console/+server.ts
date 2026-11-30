import type { RequestHandler } from './$types';
import { config } from '$lib/server/config';
import { deliverAlerts } from '$lib/server/alerts';
import { ingestEmail, parseInbound, tokenOk } from '$lib/server/gscmail';

/**
 * Forwarded Search Console emails come in here, posted by an inbound-email service (see src/lib/server/gscmail.ts). A program calls
 * it, not a browser: no session, no cross-site check (src/hooks.server.ts), only the INBOUND_EMAIL_TOKEN. Until that is set, and for a
 * wrong token, it answers 404 so the endpoint gives nothing away.
 */
const json = (status: number, body: Record<string, unknown>) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export const POST: RequestHandler = async ({ request, url }) => {
	if (!tokenOk(url, request.headers.get('authorization'))) return new Response('Not found', { status: 404 });
	const type = request.headers.get('content-type') ?? '';
	let body: string | Record<string, unknown>;
	try {
		if (/multipart\/form-data|application\/x-www-form-urlencoded/i.test(type)) {
			const f = await request.formData();
			body = Object.fromEntries([...f.entries()].filter(([, v]) => typeof v === 'string'));
		} else body = await request.text();
	} catch {
		return json(400, { ok: false, error: 'Could not read the request body.' });
	}
	const email = parseInbound(type, body);
	// 200 even when nothing is usable: an inbound service retries anything else, and retrying will not make it readable
	if (!email) return json(200, { ok: false, error: 'No email found in the request.' });
	const r = ingestEmail(email);
	if (r.alertId && !config.readOnly) await deliverAlerts().catch(() => undefined);
	return json(200, { ok: true, ...r });
};
