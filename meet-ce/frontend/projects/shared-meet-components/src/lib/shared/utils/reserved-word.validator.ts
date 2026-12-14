import { ValidatorFn } from '@angular/forms';

/** Fails a value that is `meeting`, in any case: in the chat `@meeting` mentions the whole meeting, so no one is named it. */
export const notReservedWord: ValidatorFn = (control) =>
	String(control.value ?? '').toLowerCase() === 'meeting' ? { reserved: true } : null;
