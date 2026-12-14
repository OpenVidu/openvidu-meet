import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import type Picker from 'emoji-picker-element/picker';
import { AssetsService } from '../../../../../../../shared/services/assets.service';
import { TranslateService } from '../../../../../../../shared/services/i18n/translate.service';
import { MeetingThemeMode } from '../../../../models/theme.model';
import { MeetingThemeService } from '../../../../services/theme/meeting-theme.service';
import { ChatEmojiPickerComponent } from './chat-emoji-picker.component';

describe('ChatEmojiPickerComponent', () => {
	let fixture: ComponentFixture<ChatEmojiPickerComponent>;
	let language: ReturnType<typeof signal<{ name: string; lang: string }>>;
	let theme: ReturnType<typeof signal<MeetingThemeMode>>;

	/** The picker, which the component creates once the strings of its language have loaded. */
	const picker = async (): Promise<Picker> => {
		while (!fixture.nativeElement.querySelector('emoji-picker'))
			await new Promise((resolve) => setTimeout(resolve));

		return fixture.nativeElement.querySelector('emoji-picker');
	};

	const create = async (): Promise<Picker> => {
		fixture = TestBed.createComponent(ChatEmojiPickerComponent);
		fixture.detectChanges();

		const element = await picker();

		fixture.detectChanges();

		return element;
	};

	beforeEach(() => {
		language = signal({ name: 'English', lang: 'en' });
		theme = signal(MeetingThemeMode.Light);

		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: {
						selectedLanguageOption: language,
						translationsLoaded: () => true,
						translate: (key: string) => key
					}
				},
				{ provide: MeetingThemeService, useValue: { currentTheme: theme } },
				{ provide: AssetsService, useValue: { resolve: (path: string) => `/${path}` } }
			]
		});
	});

	it('shows the emoji of the language in use, from the data of the Meet server', async () => {
		language.set({ name: 'Español', lang: 'es' });

		const element = await create();

		expect(element.locale).toBe('es');
		expect(element.dataSource).toBe('/assets/emoji/es.json');
		expect(element.i18n.categoriesLabel).toBe('Categorías');
		expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
	});

	it('keeps the English labels and the English data for a language without emoji data', async () => {
		language.set({ name: 'Русский', lang: 'ru' });

		const element = await create();

		expect(element.locale).toBe('en');
		expect(element.dataSource).toBe('/assets/emoji/en.json');
		expect(element.i18n.categoriesLabel).toBe('Categories');
	});

	it('takes the light or the dark theme of the meeting, and follows it', async () => {
		const element = await create();

		expect(element.classList).toContain('light');

		theme.set(MeetingThemeMode.Dark);
		fixture.detectChanges();

		expect(element.classList).toContain('dark');
		expect(element.classList).not.toContain('light');
	});

	it('shows an error when the picker cannot be created, as when the page already defines another emoji-picker', async () => {
		const createElement = document.createElement.bind(document);

		spyOn(document, 'createElement').and.callFake((tag: string, options?: ElementCreationOptions) => {
			if (tag === 'emoji-picker') throw new TypeError('Illegal constructor');

			return createElement(tag, options);
		});
		fixture = TestBed.createComponent(ChatEmojiPickerComponent);
		await fixture.whenStable();
		fixture.detectChanges();

		expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(
			'PANEL.CHAT.EMOJI_UNAVAILABLE'
		);
	});

	it('emits the emoji that is picked', async () => {
		const picked: string[] = [];
		const element = await create();

		fixture.componentInstance.picked.subscribe((emoji) => picked.push(emoji));
		element.dispatchEvent(new CustomEvent('emoji-click', { detail: { unicode: '🚀' } }));

		expect(picked).toEqual(['🚀']);
	});

	describe('a press outside', () => {
		let closed: jasmine.Spy;
		let anchor: HTMLButtonElement;

		const pressOn = (target: Node) =>
			target.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));

		beforeEach(async () => {
			anchor = document.body.appendChild(document.createElement('button'));
			closed = jasmine.createSpy('closed');
			await create();
			fixture.componentRef.setInput('anchor', anchor);
			fixture.componentInstance.closed.subscribe(closed);
		});

		afterEach(() => anchor.remove());

		it('closes the picker', () => {
			pressOn(document.body);

			expect(closed).toHaveBeenCalledTimes(1);
		});

		it('does not close it when it is on the picker, inside its shadow tree included', () => {
			pressOn(fixture.nativeElement);
			pressOn(fixture.nativeElement.querySelector('emoji-picker').shadowRoot.firstElementChild);

			expect(closed).not.toHaveBeenCalled();
		});

		it('does not close it when it is on the button that opens it, which closes it itself', () => {
			pressOn(anchor);

			expect(closed).not.toHaveBeenCalled();
		});
	});
});
