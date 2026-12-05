import type { SubmitFunction } from '@sveltejs/kit';

/**
 * `use:enhance={busy}`: while the form is being sent, its buttons are disabled (so it cannot go twice) and the pressed button's
 * icon spins (`.is-busy` in app.css), then everything is put back as it was. The result is shown by the layout's toast, as for
 * any form, and the form keeps what was typed.
 */
export const busy: SubmitFunction = ({ formElement, submitter }) => {
	const buttons = [...formElement.querySelectorAll('button')];
	const was = buttons.map((b) => b.disabled);
	for (const b of buttons) b.disabled = true;
	formElement.setAttribute('aria-busy', 'true');
	submitter?.classList.add('is-busy');
	return async ({ update }) => {
		try {
			await update({ reset: false });
		} finally {
			buttons.forEach((b, i) => (b.disabled = was[i]));
			formElement.removeAttribute('aria-busy');
			submitter?.classList.remove('is-busy');
		}
	};
};
