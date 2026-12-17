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
import { TranslateService } from '../../../shared/services/i18n/translate.service';
import { deepMerge, DeepPartial } from '../../../shared/utils/object.utils';
import { E2EE_EXCLUSIVE_FEATURES, E2EEExclusiveFeature, WizardNavigationConfig, WizardStepId } from '../models';
import {
	AnyWizardStep,
	BroadcastFormGroup,
	MAX_DURATION_MINUTES_LIMIT,
	MAX_LOCKED_MESSAGE_LENGTH,
	MAX_PARTICIPANTS_LIMIT,
	MIN_DURATION_MINUTES_LIMIT,
	MIN_PARTICIPANTS_LIMIT,
	RecordingTrigger,
	RoomAccessPermissionsControls,
	RoomDetailsFormGroup
} from '../models/wizard-forms.model';

// Default permissions for each role (kept in sync with the backend's room.service defaults)
const DEFAULT_MODERATOR_PERMISSIONS: MeetRoomMemberPermissions = {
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

const DEFAULT_SPEAKER_PERMISSIONS: MeetRoomMemberPermissions = {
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
		layout: MeetRecordingLayout.GRID
	},
	broadcast: { enabled: false, destinations: [], layout: MeetRecordingLayout.GRID },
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
	roomName: 'Room',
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

/**
 * Service to manage the state of the room creation wizard.
 * Handles step navigation, form data management, and room options building.
 */
@Service()
export class RoomWizardStateService {
	private formBuilder = inject(FormBuilder);
	private readonly translateService = inject(TranslateService);

	// Signals for reactive state management
	private _steps = signal<AnyWizardStep[]>([]);
	private _currentStepIndex = signal<number>(0);
	private _isInitialized = signal<boolean>(false);
	private _editMode = signal<boolean>(false);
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

	/** Step ids to flag in the step indicator while {@link recordingAutoStartUnreachable} holds. */
	public readonly stepsWithAutoStartWarning = computed<WizardStepId[]>(() =>
		this.recordingAutoStartUnreachable() ? [WizardStepId.MEETING, WizardStepId.RECORDING] : []
	);

	/**
	 * The inline warning text for {@link recordingAutoStartUnreachable}, with the actual required/
	 * configured participant counts substituted into the translated message's `${required}`/`${limit}`
	 * placeholders — the translation engine has no interpolation of its own, so this is done by hand.
	 * Reads {@link TranslateService.translationsLoaded} purely to stay reactive to a language switch.
	 */
	public readonly recordingAutoStartWarningMessage = computed<string | null>(() => {
		this.translateService.translationsLoaded();

		const requirement = this.recordingAutoStartRequirement();

		if (!requirement) return null;

		return this.translateService
			.translate('ROOMS.WIZARD.RECORDING_TRIGGER.AUTOSTART_UNREACHABLE_MESSAGE')
			.replace('${required}', String(requirement.required))
			.replace('${limit}', String(requirement.limit));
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

		// Define wizard steps
		const baseSteps: AnyWizardStep[] = [
			{
				id: WizardStepId.ROOM_DETAILS,
				label: this.translateService.translate('ROOMS.WIZARD.STEP_ROOM_DETAILS'),
				isCompleted: editMode, // In edit mode, mark as completed but not editable
				formGroup: this.formBuilder.group(
					{
						roomName: this.formBuilder.nonNullable.control<string | undefined>(
							{
								value: initialRoomOptions.roomName,
								disabled: editMode
							},
							editMode ? [] : [Validators.maxLength(50)]
						),
						autoDeletionDate: this.formBuilder.nonNullable.control<Date | undefined>({
							value: initialRoomOptions.autoDeletionDate
								? new Date(initialRoomOptions.autoDeletionDate)
								: undefined,
							disabled: editMode
						}),
						autoDeletionHour: this.formBuilder.nonNullable.control(
							{
								value: initialRoomOptions.autoDeletionDate
									? new Date(initialRoomOptions.autoDeletionDate).getHours()
									: 23,
								disabled: editMode
							},
							editMode ? [] : [Validators.min(0), Validators.max(23)]
						),
						autoDeletionMinute: this.formBuilder.nonNullable.control(
							{
								value: initialRoomOptions.autoDeletionDate
									? new Date(initialRoomOptions.autoDeletionDate).getMinutes()
									: 59,
								disabled: editMode
							},
							editMode ? [] : [Validators.min(0), Validators.max(59)]
						),
						autoDeletionPolicyWithMeeting: this.formBuilder.nonNullable.control({
							value:
								initialRoomOptions.autoDeletionPolicy?.withMeeting ??
								MeetRoomDeletionPolicyWithMeeting.WHEN_MEETING_ENDS,
							disabled: editMode
						}),
						autoDeletionPolicyWithRecordings: this.formBuilder.nonNullable.control({
							value:
								initialRoomOptions.autoDeletionPolicy?.withRecordings ??
								MeetRoomDeletionPolicyWithRecordings.CLOSE,
							disabled: editMode
						})
					},
					{
						// Apply future date-time validation only if not in edit mode
						validators: editMode
							? []
							: [
									(control: AbstractControl): ValidationErrors | null => {
										const formGroup = control as RoomDetailsFormGroup;
										const { autoDeletionDate, autoDeletionHour, autoDeletionMinute } =
											formGroup.getRawValue();

										if (!autoDeletionDate) return null;

										const selected = new Date(autoDeletionDate);
										selected.setHours(autoDeletionHour, autoDeletionMinute, 0, 0);

										const now = new Date();
										now.setMinutes(now.getMinutes() + 61, 0, 0); // Ensure at least 1 hour in the future

										return selected.getTime() < now.getTime() ? { minFutureDateTime: true } : null;
									}
								]
					}
				)
			},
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
		this._currentStepIndex.set(editMode ? 1 : 0); // Skip roomDetails step in edit mode
		this._isInitialized.set(true);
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
		const isSomeStepInvalid = steps.some((step) => step.formGroup.invalid);

		return {
			showPrevious: !isFirstStep,
			showNext: !isLastStep,
			showCancel: isEditMode,
			showBack: !isEditMode,
			showFinish: isLastStep,
			showSkipAndFinish: false, // Skip and finish is not used in this wizard
			disableFinish: isSomeStepInvalid || this.recordingAutoStartUnreachable(),
			nextLabel: this.translateService.translate('ROOMS.WIZARD.NEXT'),
			previousLabel: this.translateService.translate('ROOMS.WIZARD.PREVIOUS'),
			finishLabel: isEditMode
				? this.translateService.translate('ROOMS.WIZARD.UPDATE_ROOM')
				: this.translateService.translate('ROOMS.WIZARD.CREATE_ROOM')
		};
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
