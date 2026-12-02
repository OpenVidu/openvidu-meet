import { Component, DestroyRef, effect, inject, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NotificationOptions, NotificationText } from '../../../../shared/models/notification.model';
import { LoggerService } from '../../../../shared/services/logger.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { nameHiddenParticipants } from '../../openvidu-components/models/layout/smart-layout.model';
import { PanelType } from '../../openvidu-components/models/panel.model';
import { PanelService } from '../../openvidu-components/services/panel/panel.service';
import { WaitingParticipantsAdminService, WaitingParticipantView } from '../waiting-participants-admin.service';

/** The avatars the notification stacks, however many are waiting. */
const MAX_AVATARS = 3;

/**
 * Tells whoever may let participants in that someone asked to join, below the status rail, while the
 * participants panel, which lists them, is closed. One person is named, with Deny and Admit; several
 * are counted, with View, which opens the panel. Opening the panel takes it away. It renders nothing
 * itself: the notification goes up in the meeting's notification stack.
 */
@Component({
	selector: 'ov-waiting-participants-notice',
	template: ''
})
export class WaitingParticipantsNoticeComponent {
	private readonly waitingAdmin = inject(WaitingParticipantsAdminService);
	private readonly notificationService = inject(NotificationService);
	private readonly panelService = inject(PanelService);
	private readonly log = inject(LoggerService).get('OpenVidu Meet - WaitingParticipantsNotice');

	/** The identities the notification on screen announces, in arrival order. */
	private announced: string[] = [];
	private noticeId?: number;

	constructor() {
		this.waitingAdmin.arrivals$.pipe(takeUntilDestroyed()).subscribe((arrived) => this.announce(arrived));

		effect(() => {
			const waiting = this.waitingAdmin.waiting();
			untracked(() => this.show(waiting));
		});

		effect(() => {
			if (this.panelService.isParticipantsPanelOpened()) untracked(() => this.dismiss());
		});

		inject(DestroyRef).onDestroy(() => this.dismiss());
	}

	private announce(arrived: WaitingParticipantView[]): void {
		if (this.panelService.isParticipantsPanelOpened()) return;

		this.forgetIfClosed();
		this.announced.push(...arrived.map(({ participant }) => participant.participantIdentity));
		this.show(this.waitingAdmin.waiting());
	}

	/** Follows the waiting list: whoever the notification announces and no longer waits drops out of it. */
	private show(waiting: WaitingParticipantView[]): void {
		this.forgetIfClosed();
		const waiters = this.announced
			.map((identity) => waiting.find(({ participant }) => participant.participantIdentity === identity))
			.filter((waiter): waiter is WaitingParticipantView => waiter !== undefined);

		this.announced = waiters.map(({ participant }) => participant.participantIdentity);

		if (waiters.length === 0) return this.dismiss();

		const options = this.options(waiters);

		if (this.noticeId === undefined) {
			this.noticeId = this.notificationService.showNotification(options);
		} else {
			this.notificationService.updateNotification(this.noticeId, options);
		}
	}

	private options(waiters: WaitingParticipantView[]): NotificationOptions {
		const notice = { kind: 'waiting-participant-knock', icon: 'hourglass_top' as const };
		const avatars = waiters.slice(0, MAX_AVATARS).map(({ name, color }) => ({ name, color }));

		if (waiters.length > 1) {
			return {
				...notice,
				avatars,
				title: { key: 'WAITING_PARTICIPANTS.ADMIN.WAITING_COUNT', params: { count: waiters.length } },
				message: this.namesOf(waiters),
				action: { label: { key: 'WAITING_PARTICIPANTS.ADMIN.VIEW' }, run: () => this.openPanel() }
			};
		}

		const [{ name, participant }] = waiters;
		const { participantIdentity } = participant;

		return {
			...notice,
			avatars,
			title: name,
			message: { key: 'WAITING_PARTICIPANTS.ADMIN.WANTS_TO_JOIN' },
			secondaryAction: {
				label: { key: 'WAITING_PARTICIPANTS.ADMIN.DENY' },
				run: () => this.decide(this.waitingAdmin.reject(participantIdentity))
			},
			action: {
				label: { key: 'WAITING_PARTICIPANTS.ADMIN.ADMIT' },
				run: () => this.decide(this.waitingAdmin.admit(participantIdentity))
			}
		};
	}

	private namesOf(waiters: WaitingParticipantView[]): NotificationText {
		const names = nameHiddenParticipants(
			waiters.map(({ name }) => name),
			waiters.length
		)!;

		return names.remaining > 0
			? { key: 'HIDDEN_PARTICIPANTS.NAMES_AND_MORE', params: { names: names.shown, count: names.remaining } }
			: names.shown;
	}

	private decide(decision: Promise<unknown>): void {
		decision.catch((error) => this.log.w('The decision on a waiting participant was refused:', error));
	}

	private openPanel(): void {
		if (!this.panelService.isParticipantsPanelOpened()) this.panelService.togglePanel(PanelType.PARTICIPANTS);
	}

	/** A notification the participant closed, or answered, announces nobody any more. */
	private forgetIfClosed(): void {
		const closed =
			this.noticeId !== undefined &&
			!this.notificationService.notifications().some(({ id }) => id === this.noticeId);

		if (closed) this.dismiss();
	}

	private dismiss(): void {
		if (this.noticeId !== undefined) this.notificationService.dismissNotification(this.noticeId);

		this.noticeId = undefined;
		this.announced = [];
	}
}
