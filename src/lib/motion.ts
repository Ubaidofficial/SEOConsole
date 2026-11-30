import { prefersReducedMotion } from 'svelte/motion';

/**
 * Motion helpers. Every animation in the app goes through these, so someone who has asked their system to reduce motion
 * gets none: `ms()` turns a duration into 0 for them. CSS animations are gated the same way in app.css.
 */
export const reduced = () => prefersReducedMotion.current;
export const ms = (n: number) => (prefersReducedMotion.current ? 0 : n);

/**
 * Numbers count up only when a page is reached inside the app (or when a value changes), never on the very first page load:
 * there the server already printed the real numbers, and animating from 0 would make them flash. The root layout marks the
 * app hydrated once the first page has mounted.
 */
let hydrated = false;
export const markHydrated = () => {
	hydrated = true;
};
export const isHydrated = () => hydrated;
