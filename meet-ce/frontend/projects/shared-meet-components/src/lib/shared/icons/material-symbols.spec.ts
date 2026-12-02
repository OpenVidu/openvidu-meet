import { ApplicationInitStatus, Component, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatIconModule } from '@angular/material/icon';
import { AUTH_MATERIAL_SYMBOLS } from '../../domains/auth/icons/auth-material-symbols';
import { MEETING_MATERIAL_SYMBOLS } from '../../domains/meeting/icons/meeting-material-symbols';
import { RECORDINGS_MATERIAL_SYMBOLS } from '../../domains/recordings/icons/recordings-material-symbols';
import { materialSymbolsStylesheetUrl, provideMaterialSymbols } from './material-symbols';

@Component({
	imports: [MatIconModule],
	template: `
		<mat-icon id="plain">home</mat-icon>
		<mat-icon id="by-name" fontIcon="mic" />
		<mat-icon id="own-set" fontSet="material-symbols-outlined">home</mat-icon>
	`
})
class IconsHostComponent {}

describe('Material Symbols', () => {
	const symbolLinks = () =>
		Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[href*="Material+Symbols+Outlined"]'));

	const initApp = async (...extraSymbols: string[][]) => {
		TestBed.resetTestingModule();
		TestBed.configureTestingModule({
			providers: [provideZonelessChangeDetection(), provideMaterialSymbols(...extraSymbols)]
		});
		await TestBed.inject(ApplicationInitStatus).donePromise;
	};

	const iconNames = (href: string) => new URL(href).searchParams.get('icon_names')!.split(',');

	afterEach(() => symbolLinks().forEach((link) => link.remove()));

	it('asks Google Fonts for the listed icons once each, sorted', () => {
		const href = materialSymbolsStylesheetUrl(['mic', 'add_reaction', 'mic']);

		expect(href).toBe(
			'https://fonts.googleapis.com/css2?family=Material+Symbols+Outlined:FILL@0..1&icon_names=add_reaction,mic'
		);
	});

	it('loads one stylesheet with the icons every domain declares', async () => {
		await initApp();

		const links = symbolLinks();
		expect(links.length).toBe(1);
		expect(iconNames(links[0].href)).toEqual(
			jasmine.arrayContaining([
				...AUTH_MATERIAL_SYMBOLS,
				...MEETING_MATERIAL_SYMBOLS,
				...RECORDINGS_MATERIAL_SYMBOLS
			])
		);
	});

	it('adds the icons an edition shows on its own', async () => {
		await initApp(['zzz_edition_icon']);

		expect(iconNames(symbolLinks()[0].href)).toContain('zzz_edition_icon');
	});

	it('draws every mat-icon in the filled symbols font unless it sets its own font set', async () => {
		await initApp();
		const fixture = TestBed.createComponent(IconsHostComponent);
		fixture.detectChanges();
		const classesOf = (id: string) => Array.from(fixture.nativeElement.querySelector(`#${id}`).classList);

		expect(classesOf('plain')).toContain('material-symbols-filled');
		expect(classesOf('plain')).not.toContain('material-icons');
		expect(classesOf('by-name')).toEqual(jasmine.arrayContaining(['material-symbols-filled', 'mat-ligature-font']));
		expect(classesOf('own-set')).toContain('material-symbols-outlined');
		expect(classesOf('own-set')).not.toContain('material-symbols-filled');
	});

	it('does not add the stylesheet twice when the app starts again in the same page', async () => {
		await initApp();
		await initApp();

		expect(symbolLinks().length).toBe(1);
	});
});
