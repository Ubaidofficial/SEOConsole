import type { PageServerLoad } from './$types';
import { config } from '$lib/server/config';
import { requireRole } from '$lib/server/roles';
import { listWaitlist, waitlistCsv, type WaitlistEntry } from '$lib/server/waitlist';

const DAY = 86_400_000;
/** Shown in demo mode instead of the real list: made-up addresses on example.com. */
const demoList = (now: number): WaitlistEntry[] => [
	{ email: 'maya@example.com', source: '/', createdAt: now - 2 * 3600_000 },
	{ email: 'jordan@example.com', source: '/', createdAt: now - DAY },
	{ email: 'priya@example.com', source: '/search-console/', createdAt: now - 4 * DAY }
];

export const load: PageServerLoad = ({ locals }) => {
	// The people on it are not users of this installation: their addresses are for the owner and admins only.
	requireRole(locals, 'admin');
	const rows = config.demo ? demoList(Date.now()) : listWaitlist();
	const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
	const today = day(Date.now());
	const week = Date.now() - 7 * DAY;
	return {
		demo: config.demo,
		rows,
		total: rows.length,
		thisWeek: rows.filter((r) => r.createdAt >= week).length,
		today: rows.filter((r) => day(r.createdAt) === today).length,
		csv: waitlistCsv(rows)
	};
};
