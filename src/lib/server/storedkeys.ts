import { audit, db } from './db';
import { decrypt, encrypt } from './crypto';

/**
 * A chat provider's API key pasted in the app by an admin, for an installation whose owner cannot edit its environment easily. It is
 * stored encrypted with the app secret (AES-256-GCM, see crypto.ts), never shown again, and only used when the environment has no key
 * for that provider: a key in the environment always wins. One key, for the provider the chat answers with by default.
 */
const KV = 'chat_key_enc';

export function storedChatKey(): { provider: string; key: string; savedAt: number } | null {
	const row = db().prepare('SELECT value FROM kv WHERE key = ?').get(KV) as { value: string } | undefined;
	if (!row) return null;
	try {
		const v = JSON.parse(decrypt(row.value)) as { provider: string; key: string; savedAt: number };
		return v.key ? v : null;
	} catch {
		return null; // the app secret changed: the saved key cannot be read, so it counts as none
	}
}

/** The saved key for one provider, or '' when none is saved for it. */
export const storedKeyFor = (provider: string) => {
	const s = storedChatKey();
	return s && s.provider === provider ? s.key : '';
};

/** A key as people paste it: one line, no spaces or quotes, a plausible length. */
export function cleanKey(raw: string): string | null {
	const k = raw.trim().replace(/^["']|["']$/g, '');
	return /^[\x21-\x7e]{16,300}$/.test(k) ? k : null;
}

export function saveChatKey(provider: string, raw: string, by?: number): { ok: true } | { error: string } {
	const key = cleanKey(raw);
	if (!key) return { error: 'That does not look like an API key: paste the whole key, on one line.' };
	db().prepare('INSERT OR REPLACE INTO kv (key, value) VALUES (?, ?)').run(KV, encrypt(JSON.stringify({ provider, key, savedAt: Date.now() })));
	audit('chat.key_saved', { accountId: by, detail: provider });
	return { ok: true };
}

export function removeChatKey(by?: number) {
	db().prepare('DELETE FROM kv WHERE key = ?').run(KV);
	audit('chat.key_removed', { accountId: by });
}
