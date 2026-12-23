import { provideZonelessChangeDetection, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ViewportService } from '../../../services/viewport/viewport.service';
import { ToolbarPanelButtonsComponent } from './toolbar-panel-buttons.component';

describe('ToolbarPanelButtonsComponent', () => {
	let fixture: ComponentFixture<ToolbarPanelButtonsComponent>;

	const trigger = () => fixture.nativeElement.querySelector('.fab-menu-trigger') as HTMLElement;
	const badge = () => trigger().querySelector('.mat-badge-content') as HTMLElement;

	const render = async (inputs: Record<string, unknown>) => {
		for (const [name, value] of Object.entries(inputs)) fixture.componentRef.setInput(name, value);

		fixture.detectChanges();
		await fixture.whenStable();
	};

	beforeEach(() => {
		TestBed.configureTestingModule({
			providers: [
				provideZonelessChangeDetection(),
				{ provide: ViewportService, useValue: { isCompactToolbar: signal(true) } }
			]
		});
		fixture = TestBed.createComponent(ToolbarPanelButtonsComponent);
	});

	describe('folded into one button, as on a phone', () => {
		it('shows the unread count of the chat on that button, in the mention colour while a message mentions them', async () => {
			await render({ unreadMessages: 3, hasUnreadMention: false });

			expect(badge().textContent?.trim()).toBe('3');
			expect(trigger().classList).not.toContain('mat-badge-hidden');
			expect(trigger().classList).not.toContain('mentioned');

			await render({ hasUnreadMention: true });

			expect(badge().textContent?.trim()).toBe('3');
			expect(trigger().classList).toContain('mentioned');
		});

		it('shows neither with nothing unread', async () => {
			await render({ unreadMessages: 0, hasUnreadMention: false });

			expect(trigger().classList).toContain('mat-badge-hidden');
			expect(trigger().classList).not.toContain('mentioned');
		});

		it('shows neither when the chat button is not offered', async () => {
			await render({ unreadMessages: 3, hasUnreadMention: true, showChatPanelButton: false });

			expect(trigger().classList).toContain('mat-badge-hidden');
			expect(trigger().classList).not.toContain('mentioned');
		});
	});
});
