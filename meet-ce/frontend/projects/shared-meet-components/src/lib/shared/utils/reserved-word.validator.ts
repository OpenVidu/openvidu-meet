import { ValidatorFn } from '@angular/forms';

/** Fails a value that is `all`, in any case: in the chat `@all` mentions everyone, so no one is named it. */
export const notReservedWord: ValidatorFn = (control) =>
	String(control.value ?? '').toLowerCase() === 'all' ? { reserved: true } : null;
