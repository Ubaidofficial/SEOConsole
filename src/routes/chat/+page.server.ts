import { fail, redirect } from '@sveltejs/kit';
import type { Actions, PageServerLoad } from './$types';
import { chatDailyLimit, chatModel, chatReady, chatSetupProblem, deleteThread, displayItems, getThread, listThreads, pendingOf, sentToday, threadMessages } from '$lib/server/chat';
import { chatLocked, defaultProviderId, providerChoices } from '$lib/server/chatconfig';
import { removeChatKey, saveChatKey } from '$lib/server/storedkeys';
import { keyForm } from '$lib/server/chatkeyform';
import { STARTERS } from '$lib/chat';

export const load: PageServerLoad = ({ locals, url }) => {
	const user = locals.user!;
	const id = Number(url.searchParams.get('t'));
	const thread = Number.isInteger(id) && id > 0 ? getThread(user, id) : null;
	const pending = thread ? pendingOf(thread) : null;
	const waiting = new Set(pending?.awaiting.map((a) => a.id) ?? []);
	return {
		ready: chatReady(),
		providers: providerChoices(),
		locked: chatLocked(),
		setupProblem: chatSetupProblem(),
		model: chatModel(),
		role: user.role,
		threads: listThreads(user),
		thread: thread ? { id: thread.id, title: thread.title } : null,
		// tool calls waiting for approval are shown as the approval card, not as a running step
		items: thread ? displayItems(threadMessages(thread.id), user).filter((i) => !(i.kind === 'tool' && waiting.has(i.tool.id))) : [],
		approvals: pending?.awaiting ?? [],
		starters: STARTERS,
		q: url.searchParams.get('q')?.slice(0, 2000) ?? '',
		// a question started elsewhere (a site's "Ask about this site"), put in the box but not sent
		draft: url.searchParams.get('draft')?.slice(0, 2000) ?? '',
		usage: { sent: sentToday(user), limit: chatDailyLimit() },
		keyForm: keyForm(user.role)
	};
};

export const actions: Actions = {
	saveKey: async ({ request }) => {
		const id = defaultProviderId();
		if (!id || id === 'custom') return fail(400, { error: 'Set CHAT_PROVIDER to a provider first; a custom server takes CHAT_API_KEY in the environment.' });
		const r = saveChatKey(id, String((await request.formData()).get('key') ?? ''));
		return 'error' in r ? fail(400, { error: r.error }) : { ok: 'Key saved. Ask and the Agent can use it now.' };
	},
	removeKey: async () => {
		removeChatKey();
		return { ok: 'Key removed.' };
	},
	delete: async ({ request, locals, url }) => {
		const id = Number((await request.formData()).get('id'));
		if (!deleteThread(locals.user!, id)) return fail(404, { error: 'That conversation was not found.' });
		if (Number(url.searchParams.get('t')) === id) redirect(303, '/chat');
		return { ok: 'Conversation deleted' };
	}
};
