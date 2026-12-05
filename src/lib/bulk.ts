/** What a bulk Done, Snooze or Restore says when it is through. */
export function bulkMessage(n: number, state: string): string {
	const what = `${n} finding${n === 1 ? '' : 's'}`;
	if (!n) return 'Nothing was changed: those findings are gone or not yours.';
	return state === 'done' ? `Marked ${what} done: hidden for 90 days, back if the problem is still there.` : state === 'snoozed' ? `Snoozed ${what} for 30 days.` : `Restored ${what} to the queue.`;
}

/** The id a bulk form sends for one finding: its site and its key. */
export const pickId = (a: { siteId: number; key: string }) => `${a.siteId}:${a.key}`;
