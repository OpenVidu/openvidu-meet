import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { MeetRecordingLayout } from '@openvidu-meet/typings';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { DEFAULT_LAYOUT_OPTIONS, LayoutOption } from '../../models/layout-option.model';
import { LayoutPickerComponent } from './layout-picker.component';

describe('LayoutPickerComponent', () => {
	let fixture: ComponentFixture<LayoutPickerComponent>;

	const extra: LayoutOption = {
		value: 'extra',
		titleKey: 'EXTRA.TITLE',
		descriptionKey: 'EXTRA.DESC',
		image: { light: './extra_light.png', dark: './extra_dark.png' }
	};

	const render = async (options?: LayoutOption[]) => {
		fixture = TestBed.createComponent(LayoutPickerComponent);
		fixture.componentRef.setInput('control', new FormControl(MeetRecordingLayout.GRID, { nonNullable: true }));

		if (options) {
			fixture.componentRef.setInput('options', options);
		}

		await fixture.whenStable();
	};

	const values = (): string[] =>
		Array.from<HTMLElement>(fixture.nativeElement.querySelectorAll('.layout-title')).map((title) =>
			title.textContent!.trim()
		);

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{
					provide: TranslateService,
					useValue: { translationsLoaded: () => true, translate: (key: string) => key }
				}
			]
		});
	});

	it('offers the three default layouts when it is given no options', async () => {
		await render();

		expect(values()).toEqual(DEFAULT_LAYOUT_OPTIONS.map((option) => option.titleKey));
	});

	it('offers the options it is given, with their image for the theme', async () => {
		await render([...DEFAULT_LAYOUT_OPTIONS, extra]);

		expect(values()).toEqual([...DEFAULT_LAYOUT_OPTIONS.map((option) => option.titleKey), 'EXTRA.TITLE']);
		expect(fixture.nativeElement.querySelectorAll('img.layout-image')[3].getAttribute('src')).toBe(
			'./extra_light.png'
		);
	});
});
