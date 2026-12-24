import { createEnvironmentInjector, EnvironmentInjector, runInInjectionContext } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { objectUrls } from './object-urls';

describe('objectUrls', () => {
	let owner: EnvironmentInjector;
	let objectUrl: (blob: Blob) => string;
	let revoke: jasmine.Spy;

	beforeEach(() => {
		owner = createEnvironmentInjector([], TestBed.inject(EnvironmentInjector));
		objectUrl = runInInjectionContext(owner, objectUrls);
		revoke = spyOn(URL, 'revokeObjectURL').and.callThrough();
	});

	it('keeps a URL until its owner is destroyed', () => {
		const url = objectUrl(new Blob(['preview']));
		expect(revoke).not.toHaveBeenCalled();

		owner.destroy();

		expect(revoke).toHaveBeenCalledOnceWith(url);
	});

	it('revokes at once a URL made after its owner is destroyed', () => {
		owner.destroy();

		const url = objectUrl(new Blob(['decrypted late']));

		expect(revoke).toHaveBeenCalledOnceWith(url);
	});
});
