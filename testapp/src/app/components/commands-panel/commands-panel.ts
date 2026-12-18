import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MeetParticipantModerationAction, MeetReaction } from '@openvidu-meet/typings';
import { BroadcastRosterService } from '../../services/broadcast-roster';
import { MeetCommandsService, optionsArgs } from '../../services/meet-commands';
import { ParticipantRosterService } from '../../services/participant-roster';

/**
 * Commands tab: every call of the embedded API, grouped by what it acts on
 * rather than by which spelling of the API it belongs to. The panel holds no
 * state of its own; arguments and dispatch live in `MeetCommandsService`.
 */
@Component({
	selector: 'app-commands-panel',
	imports: [FormsModule],
	templateUrl: './commands-panel.html',
	styleUrl: './commands-panel.css'
})
export class CommandsPanel {
	protected readonly commands = inject(MeetCommandsService);
	protected readonly roster = inject(ParticipantRosterService);
	protected readonly broadcasts = inject(BroadcastRosterService);
	protected readonly optionsArgs = optionsArgs;
	protected readonly ModerationAction = MeetParticipantModerationAction;
	protected readonly reactions = Object.values(MeetReaction);

	protected chooseChatFiles(event: Event): void {
		this.commands.chatFiles.set(Array.from((event.target as HTMLInputElement).files ?? []));
	}
}
