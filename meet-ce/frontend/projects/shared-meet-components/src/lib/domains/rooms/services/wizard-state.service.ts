import { computed, inject, Service, signal } from '@angular/core';
import { AbstractControl, FormBuilder, FormControl, ValidationErrors, Validators } from '@angular/forms';
import {
	MEET_ROOM_MEMBER_PERMISSIONS_FIELDS,
	MeetBroadcastDestination,
	MeetChatHistory,
	MeetRecordingLayout,
	MeetRoomConfig,
	MeetRoomDeletionPolicyWithMeeting,
	MeetRoomDeletionPolicyWithRecordings,
	MeetRoomMemberOptions,
	MeetRoomMemberPermissions,
	MeetRoomOptions,
	minParticipantsForAutoStart
} from '@openvidu-meet/typings';
import { DEFAULT_ENCODING, EncodingSetting } from '../../../shared/models/broadcast.model';
import { TranslateParams, TranslateService } from '../../../shared/services/i18n/translate.service';
import { deepMerge, DeepPartial } from '../../../shared/utils/object.utils';
import {
	DEFAULT_LAYOUT_OPTIONS,
	E2EE_EXCLUSIVE_FEATURES,
	E2EEExclusiveFeature,
	isLayoutEncoded,
	RECORDING_LAYOUT_OPTIONS,
	WIZARD_WARNINGS,
	WizardBlockingReason,
	WizardNavigationConfig,
	WizardStepId,
	WizardStepSummary,
	WizardWarning
} from '../models';
import {
	AnyWizardStep,
	BroadcastFormGroup,
	MAX_DURATION_MINUTES_LIMIT,
	MAX_LOCKED_MESSAGE_LENGTH,
	MAX_PARTICIPANTS_LIMIT,
	MIN_DURATION_MINUTES_LIMIT,
	MIN_PARTICIPANTS_LIMIT,
	RECORDING_TRIGGER_OPTIONS,
	RecordingTrigger,
	RoomAccessPermissionsControls,
	RoomSettingsFormGroup,
	RoomSettingsFormValue
} from '../models/wizard-forms.model';
import { splitEncodingPreset } from '../utils/encoding.utils';

export const DEFAULT_ROOM_NAME = 'Room';
export const MAX_ROOM_NAME_LENGTH = 50;

// Default permissions for each role (kept in sync with the backend's room.service defaults)
export const DEFAULT_MODERATOR_PERMISSIONS: MeetRoomMemberPermissions = {
	recordingControl: true,
	recordingList: true,
	recordingPlay: true,
	recordingDownload: true,
	recordingDelete: true,
	broadcastControl: true,
	broadcastEdit: true,
	meetingJoin: true,
	meetingRead: true,
	roomShareAccessLinks: true,
	participantPromote: true,
	participantKick: true,
	participantMute: true,
	participantLowerHand: true,
	participantSendReaction: true,
	meetingEnd: true,
	mediaPublishVideo: true,
	mediaPublishAudio: true,
	mediaShareScreen: true,
	chatRead: true,
	chatWrite: true,
	chatAdmin: true,
	fileShare: true,
	mediaChangeVirtualBackground: true,
	accessBypassLock: true,
	waitingParticipantAdmin: true
};

export const DEFAULT_SPEAKER_PERMISSIONS: MeetRoomMemberPermissions = {
	recordingControl: false,
	recordingList: true,
	recordingPlay: true,
	recordingDownload: true,
	recordingDelete: false,
	broadcastControl: false,
	broadcastEdit: false,
	meetingJoin: true,
	meetingRead: true,
	roomShareAccessLinks: false,
	participantPromote: false,
	participantKick: false,
	participantMute: false,
	participantLowerHand: false,
	participantSendReaction: true,
	meetingEnd: false,
	mediaPublishVideo: true,
	mediaPublishAudio: true,
	mediaShareScreen: true,
	chatRead: true,
	chatWrite: true,
	chatAdmin: false,
	fileShare: true,
	mediaChangeVirtualBackground: true,
	accessBypassLock: false,
	waitingParticipantAdmin: false
};

// Default room config following the app's defaults
const DEFAULT_CONFIG: MeetRoomConfig = {
	recording: {
		enabled: true,
		layout: MeetRecordingLayout.GRID,
		encoding: DEFAULT_ENCODING
	},
	broadcast: { enabled: false, destinations: [], layout: MeetRecordingLayout.GRID, encoding: DEFAULT_ENCODING },
	chat: { enabled: true, persist: true, history: MeetChatHistory.CURRENT_MEETING },
	file: { enabled: true },
	virtualBackground: { enabled: true },
	e2ee: { enabled: false },
	captions: { enabled: true },
	raiseHand: { enabled: true },
	reactions: { enabled: true },
	initialAudioActive: true,
	initialVideoActive: true
};

const DEFAULT_ROOM_OPTIONS: MeetRoomOptions = {
	roomName: DEFAULT_ROOM_NAME,
	config: DEFAULT_CONFIG,
	access: {
		anonymous: {
			moderator: { enabled: true },
			speaker: { enabled: true },
			recording: { enabled: true }
		},
		user: { enabled: false },
		lock: { enabled: false }
	},
	roles: {
		moderator: {
			permissions: DEFAULT_MODERATOR_PERMISSIONS
		},
		speaker: {
			permissions: DEFAULT_SPEAKER_PERMISSIONS
		}
	}
};

// Live broadcast needs somewhere to stream to, so enabling it without a destination is an
// incomplete step, not a valid room.
const broadcastDestinationsValidator = (control: AbstractControl): ValidationErrors | null => {
	const { broadcastEnabled, destinations } = (control as BroadcastFormGroup).getRawValue();
	return broadcastEnabled && destinations.length === 0 ? { destinationsRequired: true } : null;
};

// A room is deleted at least an hour after it is set to, so that the deletion is not in the past by the time it is created
const autoDeletionAtLeastAnHourAhead = (control: AbstractControl): ValidationErrors | null => {
	const { autoDeletionDate, autoDeletionHour, autoDeletionMinute } = (control as RoomSettingsFormGroup).getRawValue();

	if (!autoDeletionDate) return null;

	const selected = new Date(autoDeletionDate);
	selected.setHours(autoDeletionHour, autoDeletionMinute, 0, 0);

	const earliest = new Date();
	earliest.setMinutes(earliest.getMinutes() + 61, 0, 0);

	return selected.getTime() < earliest.getTime() ? { minFutureDateTime: true } : null;
};

/**
 * Service to manage the state of the room creation wizard.
 * Handles step navigation, form data management, and room options building.
 */
@Service()
export class RoomWizardStateService {
	private formBuilder = inject(FormBuilder);
	private readonly translateService = inject(TranslateService);
	public readonly layoutOptions = [...DEFAULT_LAYOUT_OPTIONS, ...inject(RECORDING_LAYOUT_OPTIONS)];

	// Signals for reactive state management
	private _steps = signal<AnyWizardStep[]>([]);
	private _currentStepIndex = signal<number>(0);
	private _isInitialized = signal<boolean>(false);
	private _editMode = signal<boolean>(false);
	private _roomSettingsForm?: RoomSettingsFormGroup;
	private _roomOptions = signal<MeetRoomOptions>(deepMerge({}, DEFAULT_ROOM_OPTIONS));
	private _pendingMembers = signal<MeetRoomMemberOptions[]>([]);
	// Which excluded features E2EE turned off, and which features turned E2EE off, to put them back.
	private readonly featuresOnBeforeE2EE = new Set<E2EEExclusiveFeature>();
	private readonly e2eeOnBeforeFeature = new Set<E2EEExclusiveFeature>();

	public readonly steps = this._steps.asReadonly();
	public readonly currentStepIndex = this._currentStepIndex.asReadonly();
	public readonly isInitialized = this._isInitialized.asReadonly();
	public readonly editMode = this._editMode.asReadonly();
	public readonly currentStep = computed<AnyWizardStep | undefined>(() => {
		return this._steps()[this._currentStepIndex()];
	});
	public readonly roomOptions = this._roomOptions.asReadonly();
	public readonly pendingMembers = this._pendingMembers.asReadonly();

	/**
	 * The recording auto-start requirement the room currently fails to meet — the trigger's minimum
	 * participant count versus the configured `maxParticipants` (e.g. a "second participant joins"
	 * trigger with the limit set to 1). This is the same rule the backend rejects with a 422,
	 * evaluated client-side from the same shared preset data so the wizard can block Finish instead
	 * of building a combination that's certain to be rejected. `null` means the combination is fine;
	 * `null`/absent `maxParticipants` means unlimited, which reaches every threshold.
	 */
	private readonly recordingAutoStartRequirement = computed<{ required: number; limit: number } | null>(() => {
		const { maxParticipants, recording } = this._roomOptions().config ?? {};
		const autoStart = recording?.autoStart;

		if (!autoStart || typeof maxParticipants !== 'number') return null;

		const required = minParticipantsForAutoStart(autoStart);

		return maxParticipants < required ? { required, limit: maxParticipants } : null;
	});

	/** Whether {@link recordingAutoStartRequirement} currently holds. */
	public readonly recordingAutoStartUnreachable = computed(() => this.recordingAutoStartRequirement() !== null);

	/**
	 * The inline warning text for {@link recordingAutoStartUnreachable}, with the required and
	 * configured participant counts filled in. Reads {@link TranslateService.translationsLoaded}
	 * purely to stay reactive to a language switch.
	 */
	public readonly recordingAutoStartWarningMessage = computed<string | null>(() => {
		this.translateService.translationsLoaded();

		const requirement = this.recordingAutoStartRequirement();

		if (!requirement) return null;

		return this.translateService.translate('ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_UNREACHABLE_MESSAGE', {
			required: requirement.required,
			limit: requirement.limit
		});
	});

	/**
	 * The warning each step has, if any: the unreachable trigger, a missing destination, then any other
	 * invalid field. Each step writes `roomOptions()` whenever its form changes, after its validity is
	 * updated, so depending on it makes the reads of `formGroup.invalid` follow every edit.
	 */
	private readonly warnings = computed<Partial<Record<WizardStepId, WizardWarning>>>(() => {
		this._roomOptions();

		const warnings: Partial<Record<WizardStepId, WizardWarning>> = {};

		for (const step of this._steps()) {
			const warning = this.stepWarning(step);

			if (warning) warnings[step.id] = warning;
		}

		return warnings;
	});

	/**
	 * What blocks Save and Finish and Finish: the warning that takes precedence, the first step having it
	 * in wizard order. The unreachable trigger is resolved on the Recording step, where its trigger is chosen.
	 */
	public readonly blockingReason = computed<WizardBlockingReason | null>(() => {
		this.translateService.translationsLoaded();

		const warnings = this.warnings();

		for (const warning of WIZARD_WARNINGS) {
			const step = this._steps().find(({ id }) => warnings[id] === warning);

			if (!step) continue;

			return {
				warning,
				stepId: warning === 'TRIGGER_UNREACHABLE' ? WizardStepId.RECORDING : step.id,
				message: this.text(`BLOCKED.${warning}.MESSAGE`, { step: step.label }),
				action: this.text(`BLOCKED.${warning}.ACTION`),
				hint: this.text(`BLOCKED.${warning}.HINT`)
			};
		}

		return null;
	});

	/** What the step overview shows under each step: the reason of its warning, or a summary of its settings. */
	public readonly stepSummaries = computed<Record<WizardStepId, WizardStepSummary>>(() => {
		this.translateService.translationsLoaded();

		const options = this._roomOptions();
		const warnings = this.warnings();
		const summaries = {} as Record<WizardStepId, WizardStepSummary>;

		for (const { id } of this._steps()) {
			const warning = warnings[id];

			summaries[id] = warning
				? { text: this.text(`REASON.${warning}`), warning: true }
				: { text: this.summaryText(id, options), warning: false };
		}

		return summaries;
	});

	/**
	 * Initializes the wizard with base steps and default room options.
	 * @param editMode - Whether the wizard is in edit mode
	 * @param existingData - Existing room options to prefill the wizard
	 */
	initializeWizard(editMode = false, existingData?: MeetRoomOptions): void {
		this._isInitialized.set(false);
		this._editMode.set(editMode);

		// Every entry starts from DEFAULT_ROOM_OPTIONS, never from this service's current signal
		// value: initializeWizard() is the wizard's only reset point, so a session abandoned via
		// browser-back or a navbar link (skipping Cancel/Create, the only other paths that reset)
		// must not leak into the next one. deepMerge mutates its target, so DEFAULT_ROOM_OPTIONS is
		// given a fresh clone rather than being merged into directly — otherwise set() below would
		// also receive back the same object reference and signal consumers relying on Object.is
		// (computed(), effect()) would never see the change.
		const initialRoomOptions: MeetRoomOptions = deepMerge(deepMerge({}, DEFAULT_ROOM_OPTIONS), existingData ?? {});

		this._roomOptions.set(initialRoomOptions);
		this._pendingMembers.set([]);

		this._roomSettingsForm = this.buildRoomSettingsForm(editMode, initialRoomOptions);

		// Define wizard steps
		const baseSteps: AnyWizardStep[] = [
			{
				id: WizardStepId.MEETING,
				label: this.translateService.translate('ROOMS.WIZARD.STEP_MEETING'),
				isCompleted: editMode,
				formGroup: this.formBuilder.group({
					chatEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.config!.chat!.enabled),
					chatPersistEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.config!.chat!.persist!),
					chatHistory: this.formBuilder.nonNullable.control(initialRoomOptions.config!.chat!.history!),
					fileEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.config!.file!.enabled),
					virtualBackgroundEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.virtualBackground!.enabled
					),
					e2eeEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.config!.e2ee!.enabled),
					captionsEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.config!.captions!.enabled),
					raiseHandEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.raiseHand!.enabled
					),
					reactionsEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.reactions!.enabled
					),
					initialAudioActive: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.initialAudioActive!
					),
					initialVideoActive: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.initialVideoActive!
					),
					// Empty (null) means unlimited; the backend accepts null or an integer within these bounds
					maxParticipants: this.formBuilder.control<number | null>(
						initialRoomOptions.config!.maxParticipants ?? null,
						[
							Validators.min(MIN_PARTICIPANTS_LIMIT),
							Validators.max(MAX_PARTICIPANTS_LIMIT),
							Validators.pattern(/^\d+$/)
						]
					),
					maxDurationMinutes: this.formBuilder.control<number | null>(
						initialRoomOptions.config!.maxDurationMinutes ?? null,
						[
							Validators.min(MIN_DURATION_MINUTES_LIMIT),
							Validators.max(MAX_DURATION_MINUTES_LIMIT),
							Validators.pattern(/^\d+$/)
						]
					)
				})
			},
			{
				id: WizardStepId.RECORDING,
				label: this.translateService.translate('ROOMS.WIZARD.STEP_RECORDING'),
				isCompleted: editMode,
				formGroup: this.formBuilder.group({
					recordingEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.recording!.enabled
					),
					trigger: this.formBuilder.nonNullable.control<RecordingTrigger>(
						initialRoomOptions.config!.recording!.autoStart ?? 'manual'
					),
					layout: this.formBuilder.nonNullable.control(
						initialRoomOptions.config!.recording!.layout ?? MeetRecordingLayout.GRID
					),
					encoding: this.formBuilder.nonNullable.control<EncodingSetting>(
						initialRoomOptions.config!.recording!.encoding!
					),
					anonymousRecordingEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.access!.anonymous!.recording!.enabled
					)
				})
			},
			{
				id: WizardStepId.BROADCAST,
				label: this.translateService.translate('ROOMS.WIZARD.STEP_BROADCAST'),
				isCompleted: editMode,
				formGroup: this.formBuilder.group(
					{
						broadcastEnabled: this.formBuilder.nonNullable.control(
							initialRoomOptions.config!.broadcast!.enabled ?? false
						),
						destinations: this.formBuilder.nonNullable.control<MeetBroadcastDestination[]>(
							initialRoomOptions.config!.broadcast!.destinations ?? []
						),
						layout: this.formBuilder.nonNullable.control(
							initialRoomOptions.config!.broadcast!.layout ?? MeetRecordingLayout.GRID
						),
						encoding: this.formBuilder.nonNullable.control<EncodingSetting>(
							initialRoomOptions.config!.broadcast!.encoding!
						)
					},
					{ validators: [broadcastDestinationsValidator] }
				)
			},
			{
				id: WizardStepId.ROOM_ACCESS,
				label: this.translateService.translate('ROOMS.WIZARD.STEP_ROOM_ACCESS'),
				isCompleted: editMode,
				formGroup: this.formBuilder.group({
					anonymousModeratorEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.access!.anonymous!.moderator!.enabled
					),
					anonymousSpeakerEnabled: this.formBuilder.nonNullable.control(
						initialRoomOptions.access!.anonymous!.speaker!.enabled
					),
					userEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.access!.user!.enabled),
					lockedEnabled: this.formBuilder.nonNullable.control(initialRoomOptions.access!.lock!.enabled),
					lockedMessage: this.formBuilder.nonNullable.control(
						initialRoomOptions.access!.lock!.message ?? '',
						[Validators.maxLength(MAX_LOCKED_MESSAGE_LENGTH)]
					),
					moderator: this.formBuilder.group({
						...this.buildPermissionsFormConfig(initialRoomOptions.roles!.moderator!.permissions)
					}),
					speaker: this.formBuilder.group({
						...this.buildPermissionsFormConfig(initialRoomOptions.roles!.speaker!.permissions)
					})
				})
			}
		];

		this._steps.set(baseSteps);
		this._currentStepIndex.set(0);
		this._isInitialized.set(true);
	}

	/** The name and auto-deletion settings of the room, edited in the wizard header and not in a step. */
	get roomSettingsForm(): RoomSettingsFormGroup {
		if (!this._roomSettingsForm) throw new Error('The wizard is not initialized');

		return this._roomSettingsForm;
	}

	private buildRoomSettingsForm(editMode: boolean, options: MeetRoomOptions): RoomSettingsFormGroup {
		const deletion = options.autoDeletionDate ? new Date(options.autoDeletionDate) : undefined;
		const form: RoomSettingsFormGroup = this.formBuilder.group(
			{
				roomName: this.formBuilder.nonNullable.control<string | undefined>(
					{ value: options.roomName, disabled: editMode },
					editMode ? [] : [Validators.maxLength(MAX_ROOM_NAME_LENGTH)]
				),
				autoDeletionDate: this.formBuilder.nonNullable.control<Date | undefined>({
					value: deletion,
					disabled: editMode
				}),
				autoDeletionHour: this.formBuilder.nonNullable.control({
					value: deletion?.getHours() ?? 23,
					disabled: editMode
				}),
				autoDeletionMinute: this.formBuilder.nonNullable.control({
					value: deletion?.getMinutes() ?? 59,
					disabled: editMode
				}),
				autoDeletionPolicyWithMeeting: this.formBuilder.nonNullable.control({
					value:
						options.autoDeletionPolicy?.withMeeting ?? MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS,
					disabled: editMode
				}),
				autoDeletionPolicyWithRecordings: this.formBuilder.nonNullable.control({
					value: options.autoDeletionPolicy?.withRecordings ?? MeetRoomDeletionPolicyWithRecordings.CLOSE,
					disabled: editMode
				})
			},
			{ validators: editMode ? [] : [autoDeletionAtLeastAnHourAhead] }
		);

		form.valueChanges.subscribe((value) => this.syncRoomSettings(value));

		return form;
	}

	/** Writes the room settings form to the room options, which keep no auto-deletion once there is no date. */
	private syncRoomSettings(value: Partial<RoomSettingsFormValue>): void {
		const deletionAt = value.autoDeletionDate ? new Date(value.autoDeletionDate) : undefined;

		deletionAt?.setHours(value.autoDeletionHour ?? 23, value.autoDeletionMinute ?? 59, 0, 0);

		if (!deletionAt && this._roomSettingsForm?.controls.autoDeletionDate.enabled) this.clearAutoDeletion();

		this.updateStepData({
			roomName: value.roomName,
			autoDeletionDate: deletionAt?.getTime(),
			autoDeletionPolicy: deletionAt && {
				withMeeting: value.autoDeletionPolicyWithMeeting ?? MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS,
				withRecordings: value.autoDeletionPolicyWithRecordings ?? MeetRoomDeletionPolicyWithRecordings.CLOSE
			}
		});
	}

	/**
	 * Gets a step by its ID. The returned step type is narrowed based on the provided step ID.
	 * @param stepId - The ID of the step to retrieve
	 * @returns The step with the specified ID, or undefined if not found
	 */
	getStepById<TStepId extends WizardStepId>(stepId: TStepId): Extract<AnyWizardStep, { id: TStepId }> | undefined {
		return this._steps().find((step): step is Extract<AnyWizardStep, { id: TStepId }> => step.id === stepId);
	}

	/**
	 * Updates room options for a specific step.
	 * This method merges the provided data with the current room options.
	 * @param stepData - The data to update in the room options
	 */
	updateStepData(stepData: DeepPartial<MeetRoomOptions>): void {
		// deepMerge mutates its target, so it's given a fresh clone rather than the current signal
		// value directly — otherwise set() below would receive back the same object reference and
		// signal consumers relying on Object.is (computed(), effect()) would never see the change.
		const currentOptions = this._roomOptions();
		const updatedOptions = deepMerge(deepMerge({}, currentOptions), stepData);

		this._roomOptions.set(updatedOptions);
	}

	/** Removes the auto-deletion settings from the room options, which {@link updateStepData} cannot do. */
	clearAutoDeletion(): void {
		this._roomOptions.update((options) => ({
			...options,
			autoDeletionDate: undefined,
			autoDeletionPolicy: undefined
		}));
	}

	goToNextStep(): boolean {
		const currentIndex = this._currentStepIndex();
		const steps = this._steps();

		if (currentIndex >= steps.length - 1) return false;

		steps[currentIndex].isCompleted = true;
		this._steps.set([...steps]); // Trigger reactivity
		this._currentStepIndex.set(currentIndex + 1);
		return true;
	}

	goToPreviousStep(): boolean {
		return this.goToStep(this._currentStepIndex() - 1);
	}

	goToStep(targetIndex: number): boolean {
		if (targetIndex === this._currentStepIndex() || targetIndex < 0 || targetIndex >= this._steps().length) {
			return false;
		}

		this._currentStepIndex.set(targetIndex);
		return true;
	}

	/**
	 * Navigates to a step identified by its WizardStepId.
	 * @param stepId - The ID of the step to navigate to
	 * @returns true if navigation succeeded, false otherwise
	 */
	goToStepById(stepId: WizardStepId): boolean {
		const targetIndex = this._steps().findIndex((step) => step.id === stepId);

		if (targetIndex === -1) return false;

		return this.goToStep(targetIndex);
	}

	getNavigationConfig(): WizardNavigationConfig {
		const currentIndex = this._currentStepIndex();
		const steps = this._steps();
		const isFirstStep = currentIndex === 0;
		const isLastStep = currentIndex === steps.length - 1;

		const isEditMode = this._editMode();

		return {
			showPrevious: !isFirstStep,
			showNext: !isLastStep,
			showFinish: isLastStep,
			showSkipAndFinish: !isLastStep,
			disableFinish: Object.keys(this.warnings()).length > 0,
			nextLabel: this.translateService.translate('ROOMS.WIZARD.NEXT'),
			previousLabel: this.translateService.translate('ROOMS.WIZARD.PREVIOUS'),
			finishLabel: isEditMode
				? this.translateService.translate('ROOMS.WIZARD.UPDATE_ROOM')
				: this.translateService.translate('ROOMS.WIZARD.CREATE_ROOM'),
			skipAndFinishLabel: this.translateService.translate('ROOMS.WIZARD.SAVE_AND_FINISH')
		};
	}

	private stepWarning(step: AnyWizardStep): WizardWarning | null {
		const triggerUnreachable =
			this.recordingAutoStartUnreachable() &&
			(step.id === WizardStepId.MEETING || step.id === WizardStepId.RECORDING);

		if (triggerUnreachable) return 'TRIGGER_UNREACHABLE';

		if (step.formGroup.hasError('destinationsRequired')) return 'ADD_DESTINATION';

		return step.formGroup.invalid ? 'INVALID_FIELDS' : null;
	}

	private summaryText(stepId: WizardStepId, options: MeetRoomOptions): string {
		const { maxParticipants, maxDurationMinutes, recording, broadcast } = options.config ?? {};
		const { anonymous, lock } = options.access ?? {};
		let parts: (string | false | undefined)[] = [];

		switch (stepId) {
			case WizardStepId.MEETING:
				parts = [
					maxParticipants == null
						? this.text('SUMMARY.NO_PARTICIPANT_LIMIT')
						: this.text('SUMMARY.PARTICIPANT_LIMIT', { count: maxParticipants }),
					maxDurationMinutes == null
						? this.text('SUMMARY.NO_TIME_LIMIT')
						: this.text('SUMMARY.DURATION_LIMIT', { minutes: maxDurationMinutes })
				];
				break;
			case WizardStepId.RECORDING:
				parts = recording?.enabled
					? [
							this.text('SUMMARY.ON'),
							this.triggerTitle(recording.autoStart ?? 'manual'),
							this.layoutTitle(recording.layout),
							isLayoutEncoded(this.layoutOptions, recording.layout) &&
								this.formatTitle(recording.encoding)
						]
					: [this.text('SUMMARY.OFF')];
				break;
			case WizardStepId.BROADCAST:
				parts = broadcast?.enabled
					? [
							this.text('SUMMARY.DESTINATIONS', { count: broadcast.destinations?.length ?? 0 }),
							this.layoutTitle(broadcast.layout),
							this.formatTitle(broadcast.encoding)
						]
					: [this.text('SUMMARY.OFF')];
				break;

			case WizardStepId.ROOM_ACCESS: {
				const moderator = anonymous?.moderator?.enabled;
				const speaker = anonymous?.speaker?.enabled;
				const links = moderator
					? speaker
						? 'LINKS_BOTH'
						: 'LINK_MODERATOR'
					: speaker
						? 'LINK_SPEAKER'
						: 'NO_LINKS';
				parts = [lock?.enabled && this.text('SUMMARY.LOCKED'), this.text(`SUMMARY.${links}`)];
				break;
			}
		}

		return parts.filter(Boolean).join(' · ');
	}

	private text(key: string, params?: TranslateParams): string {
		return this.translateService.translate(`ROOMS.WIZARD.${key}`, params);
	}

	private triggerTitle(trigger: RecordingTrigger): string {
		const option = RECORDING_TRIGGER_OPTIONS.find(({ value }) => value === trigger);

		return option ? this.translateService.translate(option.titleKey) : trigger;
	}

	private layoutTitle(layout: string | undefined): string {
		const option = this.layoutOptions.find(({ value }) => value === layout);

		return option ? this.translateService.translate(option.titleKey) : (layout ?? '');
	}

	/** The format of an encoding, unless it is the default one. */
	private formatTitle(encoding: EncodingSetting = DEFAULT_ENCODING): string | false {
		if (typeof encoding !== 'string') return this.text('SUMMARY.CUSTOM_FORMAT');

		if (encoding === DEFAULT_ENCODING) return false;

		const { orientation, resolution, frameRate } = splitEncodingPreset(encoding);

		return this.text(orientation === 'portrait' ? 'SUMMARY.PORTRAIT_FORMAT' : 'SUMMARY.FORMAT', {
			resolution,
			frameRate
		});
	}

	/**
	 * Builds a flat form controls config from a permissions object.
	 */
	private buildPermissionsFormConfig(permissions: Partial<MeetRoomMemberPermissions>): RoomAccessPermissionsControls {
		return this.buildBooleanControls(MEET_ROOM_MEMBER_PERMISSIONS_FIELDS, permissions);
	}

	private buildBooleanControls<T extends string>(
		keys: readonly T[],
		values: Partial<Record<T, boolean>>
	): { [K in T]: FormControl<boolean> } {
		const controls = {} as { [K in T]: FormControl<boolean> };

		for (const key of keys) {
			controls[key] = this.formBuilder.nonNullable.control(values[key] ?? false);
		}

		return controls;
	}

	isE2EEEnabled(): boolean {
		return this.e2eeEnabledControl()?.value ?? false;
	}

	/**
	 * Turns a feature end-to-end encryption excludes on or off. Turning one on turns E2EE off,
	 * remembering that it was on; turning the last of them off puts E2EE back as it was.
	 */
	setFeatureEnabled(feature: E2EEExclusiveFeature, enabled: boolean): void {
		if (enabled) {
			if (this.isE2EEEnabled()) {
				this.patchE2EE(false);
			} else if (this.e2eeOnBeforeFeature.size === 0) {
				return;
			}

			this.e2eeOnBeforeFeature.add(feature);
			return;
		}

		if (this.e2eeOnBeforeFeature.delete(feature) && this.e2eeOnBeforeFeature.size === 0) {
			this.patchE2EE(true);
		}
	}

	/**
	 * Turns end-to-end encryption on or off from its own toggle.
	 */
	setE2EEEnabled(enabled: boolean): void {
		this.e2eeOnBeforeFeature.clear();
		this.applyE2EEExclusions(enabled);
	}

	/**
	 * Turning end-to-end encryption on turns off every feature it excludes, remembering which were on;
	 * turning it off puts those back. Every change of the encryption value goes through here.
	 */
	private applyE2EEExclusions(enabled: boolean): void {
		for (const feature of E2EE_EXCLUSIVE_FEATURES) {
			const control = this.featureEnabledControl(feature);

			if (!control) continue;

			if (enabled) {
				if (control.value) {
					this.featuresOnBeforeE2EE.add(feature);
				}

				this.patchFeature(feature, control, false);
			} else if (this.featuresOnBeforeE2EE.delete(feature)) {
				this.patchFeature(feature, control, true);
			}
		}
	}

	private e2eeEnabledControl(): FormControl<boolean> | undefined {
		return this.getStepById(WizardStepId.MEETING)?.formGroup.controls.e2eeEnabled;
	}

	private featureEnabledControl(feature: E2EEExclusiveFeature): FormControl<boolean> | undefined {
		switch (feature) {
			case 'recording':
				return this.getStepById(WizardStepId.RECORDING)?.formGroup.controls.recordingEnabled;
			case 'broadcast':
				return this.getStepById(WizardStepId.BROADCAST)?.formGroup.controls.broadcastEnabled;
			case 'captions':
				return this.getStepById(WizardStepId.MEETING)?.formGroup.controls.captionsEnabled;
			case 'chatPersist':
				return this.getStepById(WizardStepId.MEETING)?.formGroup.controls.chatPersistEnabled;
		}
	}

	private patchE2EE(enabled: boolean): void {
		this.e2eeEnabledControl()?.patchValue(enabled, { emitEvent: true });
		this.updateStepData({ config: { e2ee: { enabled } } });
		this.applyE2EEExclusions(enabled);
	}

	private patchFeature(feature: E2EEExclusiveFeature, control: FormControl<boolean>, enabled: boolean): void {
		control.patchValue(enabled, { emitEvent: true });
		this.updateStepData({
			config: feature === 'chatPersist' ? { chat: { persist: enabled } } : { [feature]: { enabled } }
		});
	}

	/**
	 * Adds a pending member to the wizard state.
	 * Members are created after the room is successfully created.
	 */
	addPendingMember(member: MeetRoomMemberOptions): void {
		this._pendingMembers.update((members) => [...members, member]);
	}

	/**
	 * Updates a pending member at the given index.
	 */
	updatePendingMember(index: number, updated: MeetRoomMemberOptions): void {
		this._pendingMembers.update((members) => members.map((m, i) => (i === index ? updated : m)));
	}

	/**
	 * Removes a pending member from the wizard state by index.
	 */
	removePendingMember(index: number): void {
		this._pendingMembers.update((members) => members.filter((_, i) => i !== index));
	}

	/**
	 * Resets the wizard to its initial state with default options.
	 */
	resetWizard(): void {
		this._isInitialized.set(false);
		this._editMode.set(false);
		this.featuresOnBeforeE2EE.clear();
		this.e2eeOnBeforeFeature.clear();
		this._roomOptions.set(deepMerge({}, DEFAULT_ROOM_OPTIONS));
		this._steps.set([]);
		this._currentStepIndex.set(0);
		this._pendingMembers.set([]);
	}
}
