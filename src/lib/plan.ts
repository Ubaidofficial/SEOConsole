import type { ActionItem } from './actions';

/**
 * The plan a site report opens on: what to do in the next two weeks, picked from the ranked action queue (nothing new is computed).
 * Blocking problems first, then the best low-effort items (quick SEO wins, the low-hanging fruit), then the best bigger opportunities that
 * carry a click estimate. The queue is already ranked by estimated clicks times confidence, so each list keeps that order, with one
 * adjustment: at most PLAN_PER_TYPE items of one kind in a list while other kinds are waiting, so four title rewrites do not crowd out
 * an internal link or a question to answer. When nothing else is waiting the list is filled up with more of the same kind.
 */
export interface Plan {
	blocking: ActionItem[];
	quick: ActionItem[];
	bigger: ActionItem[];
	/** open findings in all, so the plan can say how much it left out */
	total: number;
	/** marked done and not yet back */
	done: number;
}

export const PLAN_SIZES = { blocking: 3, quick: 4, bigger: 3 } as const;
/** How many items of one finding type a plan list takes before it gives the other types a turn. */
export const PLAN_PER_TYPE = 2;

/** The first `n` of a ranked list, at most PLAN_PER_TYPE of a type while other types remain, then topped up; queue order is kept. */
export function pickVaried<T extends { type: string }>(items: T[], n: number, perType = PLAN_PER_TYPE): T[] {
	const seen = new Map<string, number>();
	const chosen = new Set<number>();
	items.forEach((a, i) => {
		if (chosen.size >= n) return;
		const c = seen.get(a.type) ?? 0;
		if (c < perType) {
			seen.set(a.type, c + 1);
			chosen.add(i);
		}
	});
	for (let i = 0; i < items.length && chosen.size < n; i++) chosen.add(i);
	return items.filter((_, i) => chosen.has(i));
}

export function planFrom(q: { open: ActionItem[]; hidden: { status: string }[] }): Plan {
	const rest = q.open.filter((a) => !a.blocking);
	return {
		blocking: q.open.filter((a) => a.blocking).slice(0, PLAN_SIZES.blocking),
		quick: pickVaried(rest.filter((a) => a.effort === 'low'), PLAN_SIZES.quick),
		bigger: pickVaried(rest.filter((a) => a.effort !== 'low' && a.impact != null), PLAN_SIZES.bigger),
		total: q.open.length,
		done: q.hidden.filter((h) => h.status === 'done').length
	};
}

/** The first sentence of an item's "what to do", for a one-line plan row (the full text is on the Actions tab). */
export function firstStep(how: string): string {
	const m = /^(.+?[.!?])(\s|$)/.exec(how.trim());
	return m ? m[1] : how.trim();
}

/** Position buckets for the "where your searches rank" bar: the top 3, the rest of page 1, the edge of page 2, everything below. */
export const POSITION_BUCKETS = [
	{ key: 'top3', label: 'Top 3', max: 3.5 },
	{ key: 'p1', label: 'Positions 4–10', max: 10.5 },
	{ key: 'p2', label: 'Positions 11–20', max: 20.5 },
	{ key: 'deep', label: 'Below 20', max: Infinity }
] as const;

/**
 * How many searches sit in each bucket. Only searches with at least `minImpressions` count, so one-off long-tail searches with a
 * single impression at position 60 do not swamp the picture.
 */
export function positionBuckets(rows: { position: number; impressions: number }[], minImpressions = 10): number[] {
	const out = POSITION_BUCKETS.map(() => 0);
	for (const r of rows) {
		if (r.impressions < minImpressions || !(r.position > 0)) continue;
		out[POSITION_BUCKETS.findIndex((b) => r.position <= b.max)]++;
	}
	return out;
}
