import { defaultProviderId } from './chatconfig';
import { providerById } from '../chatproviders';
import { hasRole } from './roles';
import { storedChatKey } from './storedkeys';

/** What an admin needs to paste or remove the chat key here; null for everyone else. Shared with the Agent page. */
export function keyForm(role: Parameters<typeof hasRole>[0]) {
	if (!hasRole(role, 'admin')) return null;
	const id = defaultProviderId();
	const def = id && id !== 'custom' ? providerById(id) : null;
	const saved = storedChatKey();
	return { provider: def ? { id: def.id, label: def.label } : null, saved: saved && saved.provider === id ? { savedAt: saved.savedAt } : null };
}
