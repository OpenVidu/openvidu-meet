import { Clipboard } from '@angular/cdk/clipboard';
import { DatePipe } from '@angular/common';
import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { ActivatedRoute, RouterModule } from '@angular/router';
import {
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingInfo,
	MeetUserRole
} from '@openvidu-meet/typings';
import { BreadcrumbComponent, BreadcrumbItem } from '../../../../shared/components/breadcrumb/breadcrumb.component';
import { deleteRecordingDialogPreset } from '../../utils/dialog-presets';
import { NavigationService } from '../../../../shared/services/navigation.service';
import { DialogService } from '../../../../shared/services/dialog.service';
import { NotificationService } from '../../../../shared/services/notification.service';
import { TranslatePipe } from '../../../../shared/pipes/translate.pipe';
import { TranslateService } from '../../../../shared/services/i18n/translate.service';
import { decodeToken } from '../../../../shared/utils/token.utils';
import { AuthService } from '../../../auth/services/auth.service';
import { DEFAULT_LAYOUT_OPTIONS, RECORDING_LAYOUT_OPTIONS } from '../../../rooms/models/layout-option.model';
import { RoomMemberService } from '../../../room-members/services/room-member.service';
import { RecordingPlayerOutletDirective } from '../../components/recording-player-outlet/recording-player-outlet.directive';
import { RecordingService } from '../../services/recording.service';
import { RecordingUiUtils } from '../../utils/ui';
import { LoggerService } from '../../../../shared/services/logger.service';
import type { ILogger } from '../../../../shared/models/logger.model';

@Component({
	selector: 'ov-recording-detail',
	imports: [
		MatCardModule,
		MatButtonModule,
		MatIconModule,
		MatTooltipModule,
		MatProgressSpinnerModule,
		MatDividerModule,
		DatePipe,
		RouterModule,
		BreadcrumbComponent,
		RecordingPlayerOutletDirective,
		TranslatePipe
	],
	templateUrl: './recording-detail.component.html',
	styleUrl: './recording-detail.component.scss'
})
export class RecordingDetailComponent implements OnInit {
	private readonly route = inject(ActivatedRoute);
	private readonly authService = inject(AuthService);
	private readonly recordingService = inject(RecordingService);
	private readonly roomMemberService = inject(RoomMemberService);
	private readonly notificationService = inject(NotificationService);
	private readonly dialogService = inject(DialogService);
	protected readonly navigationService = inject(NavigationService);
	private readonly clipboard = inject(Clipboard);
	private readonly translateService = inject(TranslateService);
	protected readonly loggerService = inject(LoggerService);
	protected readonly log: ILogger = this.loggerService.get('OpenVidu Meet - RecordingDetailComponent');

	private readonly layoutOptions = [...DEFAULT_LAYOUT_OPTIONS, ...inject(RECORDING_LAYOUT_OPTIONS)];

	recordingId = signal<string>('');
	recording = signal<MeetRecordingInfo | undefined>(undefined);

	layoutOption = computed(() => this.layoutOptions.find(({ value }) => value === this.recording()?.layout));

	currentUserRole = signal<MeetUserRole | undefined>(undefined);
	canDeleteRecording = signal(false);
	canDownloadRecording = signal(true);

	isInitializing = signal(true);
	showInitialLoader = signal(false);

	breadcrumbItems = signal<BreadcrumbItem[]>([]);

	protected readonly RecordingUiUtils = RecordingUiUtils;

	async ngOnInit() {
		const recordingId = this.route.snapshot.paramMap.get('recording-id');

		if (!recordingId) {
			await this.navigationService.navigateTo('/recordings');
			return;
		}

		this.recordingId.set(recordingId);

		// Update breadcrumb items
		this.breadcrumbItems.set([
			{
				label: this.translateService.translate('RECORDINGS.DETAIL.BREADCRUMB_RECORDINGS'),
				action: () => this.navigationService.navigateTo('/recordings')
			},
			{
				label: this.recordingId()
			}
		]);

		const role = await this.authService.getUserRole();
		this.currentUserRole.set(role);

		const delayLoader = setTimeout(() => {
			this.showInitialLoader.set(true);
		}, 200);

		await this.loadRecordingDetails();

		clearTimeout(delayLoader);
		this.showInitialLoader.set(false);
		this.isInitializing.set(false);
	}

	private async loadRecordingDetails() {
		try {
			const recording = await this.recordingService.getRecording(this.recordingId());
			this.recording.set(recording);

			// Determine delete permission: ADMIN can always delete; others need token-based check
			if (this.currentUserRole() === MeetUserRole.ADMIN) {
				this.canDeleteRecording.set(true);
				this.canDownloadRecording.set(true);
			} else {
				try {
					const { token } = await this.roomMemberService.generateRoomMemberToken(recording.roomId, {
						joinMeeting: false
					});
					const decoded = decodeToken(token);
					this.canDeleteRecording.set(decoded.metadata.permissions.recordingDelete);
					this.canDownloadRecording.set(decoded.metadata.permissions.recordingDownload);
				} catch {
					this.canDeleteRecording.set(false);
					this.canDownloadRecording.set(false);
				}
			}
		} catch (error) {
			this.log.e('Error loading recording details:', error);
			this.notificationService.showMessage(
				this.translateService.translate('RECORDINGS.ERRORS.LOAD_DETAILS_FAILED')
			);
			await this.navigationService.navigateTo('/recordings');
		}
	}

	async downloadRecording() {
		const rec = this.recording()!;
		this.recordingService.downloadRecording(rec);
	}

	async shareRecording() {
		await this.recordingService.openShareRecordingDialog(this.recordingId(), true);
	}

	copyRecordingId() {
		this.clipboard.copy(this.recordingId());
		this.notificationService.showMessage(this.translateService.translate('RECORDINGS.ERRORS.RECORDING_ID_COPIED'));
	}

	async deleteRecording() {
		const deleteCallback = async () => {
			try {
				await this.recordingService.deleteRecording(this.recordingId());
				this.notificationService.showMessage(
					this.translateService.translate('RECORDINGS.ERRORS.RECORDING_DELETED')
				);

				// After deletion, navigate back to the recordings page (refreshed so the deleted recording is gone)
				await this.navigationService.navigateTo('/recordings');
			} catch (error) {
				console.error('Error deleting recording:', error);
				this.notificationService.showMessage(
					this.translateService.translate('RECORDINGS.ERRORS.DELETE_FAILED')
				);
			}
		};

		this.dialogService.showDialog({
			...deleteRecordingDialogPreset(this.translateService, this.recordingId()),
			confirmCallback: deleteCallback
		});
	}

	async retryLoad() {
		this.isInitializing.set(true);
		const delayLoader = setTimeout(() => {
			this.showInitialLoader.set(true);
		}, 200);

		await this.loadRecordingDetails();

		clearTimeout(delayLoader);
		this.showInitialLoader.set(false);
		this.isInitializing.set(false);
	}

	protected isEncodingPreset(
		encoding: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions
	): encoding is MeetRecordingEncodingPreset {
		return typeof encoding === 'string';
	}

	protected getEncodingOptions(
		encoding: MeetRecordingEncodingPreset | MeetRecordingEncodingOptions
	): MeetRecordingEncodingOptions | undefined {
		return this.isEncodingPreset(encoding) ? undefined : encoding;
	}
}
