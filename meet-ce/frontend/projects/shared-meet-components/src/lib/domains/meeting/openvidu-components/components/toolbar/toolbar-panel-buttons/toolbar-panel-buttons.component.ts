import { NgTemplateOutlet } from '@angular/common';
import { Component, TemplateRef, computed, inject, input, output } from '@angular/core';
import { MatBadgeModule } from '@angular/material/badge';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '../../../pipes/translate.pipe';
import { ViewportService } from '../../../services/viewport/viewport.service';

@Component({
	selector: 'ov-toolbar-panel-buttons',
	imports: [
		MatBadgeModule,
		MatButtonModule,
		MatIconModule,
		MatMenuModule,
		MatTooltipModule,
		TranslatePipe,
		NgTemplateOutlet
	],
	templateUrl: './toolbar-panel-buttons.component.html',
	styleUrl: './toolbar-panel-buttons.component.scss'
})
export class ToolbarPanelButtonsComponent {
	// Signal inputs from toolbar
	isConnectionLost = input<boolean>(false);
	isActivitiesOpened = input<boolean>(false);
	isParticipantsOpened = input<boolean>(false);
	isChatOpened = input<boolean>(false);
	unreadMessages = input<number>(0);
	/** Whether an unread message mentions the participant, which the chat button flags with a mark. */
	hasUnreadMention = input<boolean>(false);
	showActivitiesPanelButton = input<boolean>(true);
	showParticipantsPanelButton = input<boolean>(true);
	showChatPanelButton = input<boolean>(true);
	recordingStatus = input<any>();
	toolbarAdditionalPanelButtonsTemplate = input<TemplateRef<any> | undefined>();
	totalParticipants = input<number>(0);
	/** People asking to join, which the participants button flags with a dot. */
	waitingParticipants = input<number>(0);

	// Signal outputs back to toolbar
	toggleActivitiesPanel = output<string | undefined>();
	toggleParticipantsPanel = output<void>();
	toggleChatPanel = output<void>();

	// Computed signals
	visibleButtonsCount = computed(() => {
		let count = 0;

		if (this.showActivitiesPanelButton()) count++;

		if (this.showParticipantsPanelButton()) count++;

		if (this.showChatPanelButton()) count++;

		return count;
	});

	/** Whether the button that folds the panels on a phone turns its count into the mention colour. */
	readonly mentionedFolded = computed(() => this.showChatPanelButton() && this.hasUnreadMention());

	isAnyPanelOpened = computed(() => {
		return this.isActivitiesOpened() || this.isParticipantsOpened() || this.isChatOpened();
	});

	readonly viewportService = inject(ViewportService);

	readonly shouldShowCollapsed = this.viewportService.isCompactToolbar;

	// Local methods that emit events
	onToggleActivities(expand?: string) {
		this.toggleActivitiesPanel.emit(expand);
	}

	onToggleParticipants() {
		this.toggleParticipantsPanel.emit();
	}

	onToggleChat() {
		this.toggleChatPanel.emit();
	}
}
