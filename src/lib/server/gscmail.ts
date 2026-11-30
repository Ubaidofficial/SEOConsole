import { createHash, timingSafeEqual } from 'node:crypto';
import { db, audit } from './db';
import { env } from './config';
import { displayName } from './clients';

/**
 * Search Console's emailed notices, taken in from forwarded email. Google's Messages inbox has no API, but Search Console emails
 * every notice (manual actions, security issues, indexing issue spikes, new owners) to the property's owners and users. Forward those
 * emails (a Gmail filter on Google's Search Console sender) to an inbound-email service that posts them here; each one becomes an
 * alert on the site it names, announced like any other alert.
 *
 *   INBOUND_EMAIL_TOKEN=<a long random string>   (the endpoint answers 404 until this is set)
 *   POST {ORIGIN}/api/inbound/search-console?token=<INBOUND_EMAIL_TOKEN>   (or Authorization: Bearer <token>)
 *
 * The body can be Postmark's or a generic JSON email ({ from, subject, text, html, messageId }), SendGrid's or Mailgun's form post,
 * or the raw message (message/rfc822, or JSON { raw }), as a Cloudflare Email Worker can send it.
 */

export const INBOUND_PATH = '/api/inbound/search-console';
const MAX_BODY = 20_000;
const MAX_RAW = 2_000_000;

export interface InboundEmail { from: string; subject: string; text: string; html: string; messageId: string | null }
export type MessageKind = 'message' | 'forwarding' | 'ignored';

export const inboundToken = () => env('INBOUND_EMAIL_TOKEN').trim();

/** Whether a request carries the inbound token (query ?token=, Bearer, or the password of basic auth), compared in constant time. */
export function tokenOk(url: URL, authorization: string | null): boolean {
	const want = inboundToken();
	if (want.length < 16) return false; // a short token is as good as none: the endpoint stays off
	const got: string[] = [];
	const q = url.searchParams.get('token');
	if (q) got.push(q);
	const a = (authorization ?? '').trim();
	if (/^bearer\s+/i.test(a)) got.push(a.replace(/^bearer\s+/i, ''));
	if (/^basic\s+/i.test(a)) {
		const dec = Buffer.from(a.replace(/^basic\s+/i, ''), 'base64').toString('utf8');
		got.push(dec.slice(dec.indexOf(':') + 1));
	}
	const w = createHash('sha256').update(want).digest();
	return got.some((g) => timingSafeEqual(createHash('sha256').update(g).digest(), w));
}

// ── reading the email ────────────────────────────────────────────────────────
const str = (v: unknown) => (typeof v === 'string' ? v : v == null ? '' : String(v));

/** Turn whatever the inbound service posted into one email, or null when it holds none. */
export function parseInbound(contentType: string, body: string | Record<string, unknown>): InboundEmail | null {
	if (typeof body === 'string') {
		if (/json/i.test(contentType)) {
			try {
				return parseInbound('object', JSON.parse(body) as Record<string, unknown>);
			} catch {
				return null;
			}
		}
		return body.length <= MAX_RAW ? parseMime(body) : null;
	}
	const raw = str(body.raw ?? body.email);
	if (raw && /^[\w-]+:/m.test(raw.slice(0, 2000)) && raw.length <= MAX_RAW) return parseMime(raw);
	// Postmark: From, Subject, TextBody, HtmlBody, MessageID; generic: from, subject, text, html; Mailgun: sender, body-plain, body-html
	const headers = Array.isArray(body.Headers) ? (body.Headers as { Name?: string; Value?: string }[]) : [];
	const headerId = headers.find((h) => /^message-id$/i.test(h.Name ?? ''))?.Value;
	const sgHeaders = str(body.headers);
	const sgId = /^message-id:\s*(.+)$/im.exec(sgHeaders)?.[1];
	const from = str(body.From ?? body.from ?? body.sender);
	const subject = str(body.Subject ?? body.subject);
	const text = str(body.TextBody ?? body.text ?? body['body-plain'] ?? body.StrippedTextReply);
	const html = str(body.HtmlBody ?? body.html ?? body['body-html']);
	if (!from && !subject && !text && !html) return null;
	return { from, subject, text, html, messageId: str(headerId ?? body.messageId ?? body.MessageID ?? body['Message-Id'] ?? sgId).trim() || null };
}

/** RFC 2047 encoded words (=?UTF-8?B?…?= and =?…?Q?…?=), as subjects and sender names use them. */
function decodeWords(s: string): string {
	return s.replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=(\s+(?==\?))?/gi, (_, cs: string, enc: string, data: string) => {
		const bytes = enc.toLowerCase() === 'b' ? Buffer.from(data, 'base64') : qpBytes(data.replace(/_/g, ' '));
		return decodeBytes(bytes, cs);
	});
}

function qpBytes(s: string): Buffer {
	const out: number[] = [];
	const src = s.replace(/=\r?\n/g, '');
	for (let i = 0; i < src.length; i++) {
		if (src[i] === '=' && /^[0-9a-f]{2}$/i.test(src.slice(i + 1, i + 3))) {
			out.push(parseInt(src.slice(i + 1, i + 3), 16));
			i += 2;
		} else out.push(...Buffer.from(src[i], 'utf8'));
	}
	return Buffer.from(out);
}

function decodeBytes(b: Buffer, charset = 'utf-8'): string {
	try {
		return new TextDecoder(charset.trim().toLowerCase() || 'utf-8').decode(b);
	} catch {
		return b.toString('utf8');
	}
}

function splitHeaders(part: string): { headers: Map<string, string>; body: string } {
	const m = /\r?\n\r?\n/.exec(part);
	const head = m ? part.slice(0, m.index) : part;
	const body = m ? part.slice(m.index + m[0].length) : '';
	const headers = new Map<string, string>();
	for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
		const i = line.indexOf(':');
		if (i > 0) {
			const k = line.slice(0, i).trim().toLowerCase();
			if (!headers.has(k)) headers.set(k, line.slice(i + 1).trim());
		}
	}
	return { headers, body };
}

const param = (h: string | undefined, name: string) => new RegExp(`${name}\\s*=\\s*"?([^";]+)"?`, 'i').exec(h ?? '')?.[1];

/** The text and HTML parts of a MIME entity (multipart is walked, attachments skipped). */
function mimeParts(part: string, depth = 0): { text: string; html: string } {
	const { headers, body } = splitHeaders(part);
	const type = (headers.get('content-type') ?? 'text/plain').toLowerCase();
	if (type.startsWith('multipart/') && depth < 5) {
		const boundary = param(headers.get('content-type'), 'boundary');
		if (!boundary) return { text: '', html: '' };
		const out = { text: '', html: '' };
		for (const p of body.split(`--${boundary}`).slice(1)) {
			if (p.startsWith('--')) break;
			const r = mimeParts(p.replace(/^\r?\n/, ''), depth + 1);
			out.text ||= r.text;
			out.html ||= r.html;
		}
		return out;
	}
	if (/attachment/i.test(headers.get('content-disposition') ?? '')) return { text: '', html: '' };
	const cte = (headers.get('content-transfer-encoding') ?? '').toLowerCase();
	const bytes = cte === 'base64' ? Buffer.from(body.replace(/\s+/g, ''), 'base64') : cte === 'quoted-printable' ? qpBytes(body) : Buffer.from(body, 'utf8');
	const s = decodeBytes(bytes, param(headers.get('content-type'), 'charset'));
	if (type.startsWith('text/html')) return { text: '', html: s };
	if (type.startsWith('text/')) return { text: s, html: '' };
	return { text: '', html: '' };
}

export function parseMime(raw: string): InboundEmail | null {
	const { headers } = splitHeaders(raw);
	if (!headers.has('from') && !headers.has('subject')) return null;
	const { text, html } = mimeParts(raw);
	return { from: decodeWords(headers.get('from') ?? ''), subject: decodeWords(headers.get('subject') ?? ''), text, html, messageId: headers.get('message-id') ?? null };
}

// ── what the email is ────────────────────────────────────────────────────────
const addressOf = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase();

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
/** HTML to plain text, enough to read a notice: tags dropped, block ends kept as line breaks, common entities decoded. */
export function htmlText(html: string): string {
	return html
		.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, ' ')
		.replace(/<a\s[^>]*href\s*=\s*"([^"]*)"[^>]*>/gi, ' $1 ')
		.replace(/<(br|\/p|\/div|\/tr|\/h\d|\/li)\b[^>]*>/gi, '\n')
		.replace(/<[^>]+>/g, ' ')
		.replace(/&(#?\w+);/g, (m, e: string) => ENTITIES[e.toLowerCase()] ?? (/^#\d+$/.test(e) ? String.fromCodePoint(Number(e.slice(1))) : m))
		.replace(/[ \t]+/g, ' ')
		.replace(/\n\s*\n+/g, '\n');
}

/**
 * Who really sent it. An email forwarded by a Gmail filter keeps Google's From line; one forwarded by hand comes from the person, with
 * Google's From line in the quoted header below ("---------- Forwarded message ---------").
 */
function originalSender(e: InboundEmail, text: string): string {
	const own = addressOf(e.from);
	const fwd = /Forwarded message[\s\S]{0,300}?From:\s*([^\n]+)/i.exec(text);
	return fwd && !own.endsWith('@google.com') ? addressOf(fwd[1].replace(/\*/g, '')) : own;
}

/**
 * Search Console mail comes from Google (sc-noreply@google.com, as far as we know). Gmail's own forwarding confirmation (from
 * forwarding-noreply@google.com) is kept apart: its code is needed once, to switch the forwarding on.
 */
export function classify(sender: string, subject: string, text: string): MessageKind {
	if (!sender.endsWith('@google.com')) return 'ignored';
	if (sender.startsWith('forwarding-noreply@') || /forwarding confirmation/i.test(subject)) return 'forwarding';
	if (sender.startsWith('sc-noreply@') || /search console/i.test(`${subject}\n${text.slice(0, 5000)}`)) return 'message';
	return 'ignored';
}

/** Every https link in the text. */
const linksIn = (text: string) => [...text.matchAll(/https?:\/\/[^\s"'<>()\]]+/g)].map((m) => m[0].replace(/[.,;]+$/, ''));

/** The first link into Search Console, and the properties named by links' resource_id parameter. */
export function scLinks(text: string): { link: string | null; properties: string[] } {
	const props: string[] = [];
	let link: string | null = null;
	for (const l of linksIn(text)) {
		let u: URL;
		try {
			u = new URL(l);
		} catch {
			continue;
		}
		if (u.protocol !== 'https:' || u.hostname !== 'search.google.com') continue;
		link ??= u.toString().slice(0, 500);
		const r = u.searchParams.get('resource_id');
		if (r && !props.includes(r)) props.push(r);
	}
	return { link, properties: props };
}

type SiteLite = { id: number; site_url: string };
const hostOf = (siteUrl: string) => {
	if (siteUrl.startsWith('sc-domain:')) return siteUrl.slice(10).toLowerCase();
	try {
		return new URL(siteUrl).hostname.toLowerCase();
	} catch {
		return '';
	}
};
const norm = (s: string) => s.trim().toLowerCase().replace(/\/+$/, '');

/**
 * The site an email is about. A property named by a Search Console link wins (exact match); else the property whose own address
 * appears in the email; else the one whose domain appears as a whole word, the most specific host first (www.x.com before x.com).
 */
export function matchSite(sites: SiteLite[], properties: string[], text: string): { site: SiteLite; property: string } | null {
	for (const p of properties) {
		const s = sites.find((x) => norm(x.site_url) === norm(p));
		if (s) return { site: s, property: s.site_url };
	}
	// addresses are left out: a forwarded email's own From and To lines name the people, not the property
	const hay = text.toLowerCase().replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, ' ');
	const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	// what follows must end the address: not more of a host name (example.com.au), a sentence's full stop is fine
	const END = '($|[^a-z0-9.-]|\\.(?![a-z0-9]))';
	const byUrl = sites.filter((s) => !s.site_url.startsWith('sc-domain:') && new RegExp(esc(norm(s.site_url)) + END).test(hay)).sort((a, b) => b.site_url.length - a.site_url.length);
	if (byUrl.length) return { site: byUrl[0], property: byUrl[0].site_url };
	// a host as a whole name; a subdomain counts (www.example.com names the domain property example.com)
	const byHost = sites
		.map((s) => ({ s, h: hostOf(s.site_url) }))
		.filter((x) => x.h && new RegExp('(^|[^a-z0-9-])' + esc(x.h) + END).test(hay))
		.sort((a, b) => b.h.length - a.h.length || Number(b.s.site_url.startsWith('sc-domain:')) - Number(a.s.site_url.startsWith('sc-domain:')));
	return byHost.length ? { site: byHost[0].s, property: byHost[0].s.site_url } : null;
}

/** A short summary of the notice for the alert: its first few lines of real text (no greetings, links or quoted headers). */
export function summarize(text: string, max = 360): string {
	const skip = /^(to (the )?owner|dear|hi\b|hello\b|from:|to:|date:|subject:|sent:|cc:|-{3,}|https?:\/\/|\[image|google search console$|search console$)/i;
	const out: string[] = [];
	let len = 0;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.replace(/\s+/g, ' ').trim();
		if (line.length < 3 || skip.test(line) || /^[\W_]+$/.test(line)) continue;
		out.push(line);
		len += line.length;
		if (len >= max) break;
	}
	const s = out.join(' ');
	return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

const cleanSubject = (s: string) => s.replace(/^\s*((fwd?|fw|re)\s*:\s*)+/i, '').replace(/\s+/g, ' ').trim().slice(0, 200) || 'Search Console message';

// ── storing it ───────────────────────────────────────────────────────────────
export interface IngestResult { status: 'stored' | 'duplicate'; kind: MessageKind; siteId: number | null; alertId: number | null }

/** Store one inbound email; a Search Console notice about a known site also opens an alert on that site. */
export function ingestEmail(e: InboundEmail, now = Date.now()): IngestResult {
	const d = db();
	const text = (e.text.trim() ? e.text : htmlText(e.html)).slice(0, MAX_BODY);
	const all = `${e.subject}\n${text}\n${e.html ? htmlText(e.html) : ''}`;
	const sender = originalSender(e, text);
	const kind = classify(sender, e.subject, text);
	const key = e.messageId?.trim().slice(0, 300) || createHash('sha256').update(`${sender}\n${e.subject}\n${text}`).digest('hex');
	if (d.prepare('SELECT 1 FROM gsc_messages WHERE message_key = ?').get(key)) return { status: 'duplicate', kind, siteId: null, alertId: null };

	const { link, properties } = scLinks(all);
	let siteId: number | null = null;
	let property: string | null = properties[0] ?? null;
	let alertId: number | null = null;
	const subject = cleanSubject(e.subject);
	if (kind === 'message') {
		const sites = d.prepare('SELECT id, site_url FROM sites WHERE deleted_at IS NULL ORDER BY id').all() as SiteLite[];
		const m = matchSite(sites, properties, all);
		if (m) {
			siteId = m.site.id;
			property = m.property;
			const detail = summarize(text) || `Search Console sent a message about ${displayName(m.site.site_url)}.`;
			alertId = Number(d.prepare("INSERT INTO alert_events (site_id, rule_id, kind, positive, title, detail, opened_at, updated_at) VALUES (?, NULL, 'gsc_message', 0, ?, ?, ?, ?)").run(siteId, subject, detail, now, now).lastInsertRowid);
		}
	}
	d.prepare('INSERT INTO gsc_messages (received_at, message_key, sender, subject, body, kind, property, link, site_id, alert_id) VALUES (?,?,?,?,?,?,?,?,?,?)').run(now, key, sender.slice(0, 200), subject, text, kind, property?.slice(0, 300) ?? null, link, siteId, alertId);
	if (kind === 'message') audit('search console email received', { siteId: siteId ?? undefined, detail: siteId ? undefined : 'no matching site' });
	return { status: 'stored', kind, siteId, alertId };
}

export interface StoredMessage { id: number; receivedAt: number; sender: string; subject: string; kind: MessageKind; property: string | null; siteId: number | null; site: string | null; alertId: number | null; code: string | null; confirmLink: string | null }

/** The latest inbound emails, for the setup panel (Gmail's confirmation code and link included, so forwarding can be switched on). */
export function recentMessages(limit = 20, siteIds: number[] | null = null): StoredMessage[] {
	const scope = siteIds ? ` WHERE m.site_id IN (${siteIds.map(Number).join(',') || '0'})` : '';
	const rows = db().prepare(`SELECT m.*, s.site_url, s.label FROM gsc_messages m LEFT JOIN sites s ON s.id = m.site_id${scope} ORDER BY m.received_at DESC, m.id DESC LIMIT ?`).all(limit) as { id: number; received_at: number; sender: string; subject: string; body: string | null; kind: MessageKind; property: string | null; site_id: number | null; alert_id: number | null; site_url: string | null; label: string | null }[];
	return rows.map((r) => {
		const fwd = r.kind === 'forwarding';
		return {
			id: r.id, receivedAt: r.received_at, sender: r.sender, subject: r.subject, kind: r.kind, property: r.property, siteId: r.site_id,
			site: r.site_url ? r.label || displayName(r.site_url) : null, alertId: r.alert_id,
			code: fwd ? (/confirmation code:\s*(\d{6,12})/i.exec(r.body ?? '')?.[1] ?? /\b(\d{9})\b/.exec(r.subject)?.[1] ?? null) : null,
			confirmLink: fwd ? (linksIn(r.body ?? '').find((l) => /^https:\/\/(mail-settings|mail)\.google\.com\//.test(l)) ?? null) : null
		};
	});
}
