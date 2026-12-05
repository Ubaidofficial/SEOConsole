/**
 * The period part of a link, as the page was asked for it: `from=YYYY-MM-DD` when a start date was chosen (so the next page keeps that
 * date, not the number of days it came to today), else `days=N`. Links between tabs use this so the chosen period survives the move.
 */
export function periodQuery(url: URL, days: number): string {
	const from = url.searchParams.get('from');
	return from && /^\d{4}-\d{2}-\d{2}$/.test(from) ? `from=${from}` : `days=${days}`;
}
