/**
 * Keyword difficulty (KD) from OpenSEO (DataForSEO's 0-100 score: how hard the current top results are to outrank), and how this app
 * uses it. Pure functions, unit-tested.
 *
 * The bands are this app's rule of thumb, not OpenSEO's or Google's: 30 or under is easy, 70 or over is hard, the middle is left alone.
 * KD only nudges how much a finding is trusted (one confidence step); the click estimate still comes from the site's own CTR curve.
 */
import type { Confidence } from './actions';

export const KD_EASY = 30;
export const KD_HARD = 70;
export type KdBand = 'easy' | 'medium' | 'hard';

export const kdBand = (kd: number): KdBand => (kd <= KD_EASY ? 'easy' : kd >= KD_HARD ? 'hard' : 'medium');

const LADDER: Confidence[] = ['low', 'medium', 'high'];

/** An easy keyword moves the confidence one step up, a hard one a step down; an unknown KD changes nothing. */
export function kdAdjust(confidence: Confidence, kd: number | null): { confidence: Confidence; label: string } {
	if (kd == null || !Number.isFinite(kd)) return { confidence, label: '' };
	const band = kdBand(kd);
	const i = LADDER.indexOf(confidence) + (band === 'easy' ? 1 : band === 'hard' ? -1 : 0);
	return { confidence: LADDER[Math.max(0, Math.min(LADDER.length - 1, i))], label: band };
}

/**
 * A "low-hanging fruit" score for a search you already rank for: the extra clicks your own CTR curve expects at position 3, scaled by
 * how easy the keyword is ((100 - KD) / 100). Used only to order a list; it is a sorting key, not a forecast, and it is never shown as
 * clicks.
 */
export const fruitScore = (expectedGain: number, kd: number) => Math.max(0, expectedGain) * (Math.max(0, 100 - Math.min(100, kd)) / 100);
