import { NgTemplateOutlet } from '@angular/common';
import { Component, computed, DestroyRef, inject, OnInit, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import {
	MeetRoomConfigOptions,
	MeetRoomMemberOptions,
	MeetRoomMemberPermissions,
	MeetRoomOptions,
	MeetRoomRoles
} from '@openvidu-meet/typings';
import { take } from 'rxjs';
import { AuthService } from '../../../../../auth/services/auth.service';
import { MemberFormDialogComponent } from '../../../../../room-members/components/member-form-dialog/member-form-dialog.component';
import { MemberFormDialogData } from '../../../../../room-members/models/member-form.model';
import { PERMISSION_GROUPS, PermissionItem } from '../../../../../room-members/models/permissions.model';
import { syncDependentPermissions } from '../../../../../room-members/utils/permission-dependencies';
import { RoomMemberUiUtils } from '../../../../../room-members/utils/ui';
import { TranslatePipe } from '../../../../../../shared/pipes/translate.pipe';
import {
	RoomAccessFormGroup,
	RoomAccessFormValue,
	RoomAccessRolePermissionsFormGroup
} from '../../../../models/wizard-forms.model';
import { WizardStepId } from '../../../../models/wizard.model';
import { RoomsMaterialSymbol } from '../../../../icons/rooms-material-symbols';
import {
	DEFAULT_MODERATOR_PERMISSIONS,
	DEFAULT_SPEAKER_PERMISSIONS,
	RoomWizardStateService
} from '../../../../services/wizard-state.service';

/**
 * Role permissions that only make sense when a given room feature is enabled. When the feature is
 * turned off in the Meeting step, these permissions are force-disabled in the Role permissions
 * section — they would have no effect in a room without that feature, and the user must not be able to
 * grant them. Angular's native enable()/disable() preserves each control's value, so re-enabling the
 * feature restores the permission exactly as the user left it ("keep as-is").
 */
const FEATURE_DEPENDENT_PERMISSIONS: {
	permissionKeys: (keyof MeetRoomMemberPermissions)[];
	isEnabled: (config: MeetRoomConfigOptions | undefined) => boolean;
}[] = [
	{
		permissionKeys: ['chatRead', 'chatWrite', 'chatAdmin'],
		isEnabled: (config) => config?.chat?.enabled ?? false
	},
	{
		permissionKeys: ['fileShare'],
		isEnabled: (config) => (config?.chat?.enabled && config.file?.enabled) ?? false
	},
	{
		permissionKeys: ['mediaChangeVirtualBackground'],
		isEnabled: (config) => config?.virtualBackground?.enabled ?? false
	},
	{
		permissionKeys: ['broadcastControl', 'broadcastEdit'],
		isEnabled: (config) => config?.broadcast?.enabled ?? false
	}
];

type RoleId = 'moderator' | 'speaker';

/** The permissions a role card lists, whatever the role. */
const ROLE_HIGHLIGHTS: { key: keyof MeetRoomMemberPermissions; labelKey: string }[] = [
	{ key: 'participantMute', labelKey: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantMute.LABEL' },
	{ key: 'recordingControl', labelKey: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingControl.LABEL' },
	{ key: 'mediaShareScreen', labelKey: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaShareScreen.LABEL' }
];

@Component({
	selector: 'ov-room-access',
	imports: [
		NgTemplateOutlet,
		ReactiveFormsModule,
		MatButtonModule,
		MatIconModule,
		MatFormFieldModule,
		MatInputModule,
		MatSlideToggleModule,
		MatTooltipModule,
		TranslatePipe
	],
	templateUrl: './room-access.component.html',
	styleUrl: './room-access.component.scss'
})
export class RoomAccessComponent implements OnInit {
	private wizardService = inject(RoomWizardStateService);
	private dialog = inject(MatDialog);
	private authService = inject(AuthService);
	private readonly destroyRef = inject(DestroyRef);

	currentUserId = signal('');

	roomAccessForm: RoomAccessFormGroup;
	permissionGroups = PERMISSION_GROUPS;
	protected readonly RoomMemberUiUtils = RoomMemberUiUtils;

	editMode = this.wizardService.editMode;
	pendingMembers = this.wizardService.pendingMembers;

	/** The role whose permissions are open for editing below the role cards. */
	readonly customizing = signal<RoleId | null>(null);

	readonly roles: {
		id: RoleId;
		icon: RoomsMaterialSymbol;
		nameKey: string;
		descriptionKey: string;
		form: RoomAccessRolePermissionsFormGroup;
		defaults: MeetRoomMemberPermissions;
	}[];

	/** For each role card: the permissions it lists and how many permissions differ from the role's defaults. */
	readonly roleSummaries;

	// Permission keys whose toggle is disabled because the room feature they depend on is turned off.
	private readonly featureDisabledPermissions = new Set<keyof MeetRoomMemberPermissions>();

	constructor() {
		const roomAccessStep = this.wizardService.getStepById(WizardStepId.ROOM_ACCESS);

		if (!roomAccessStep) {
			throw new Error('roomAccess step not found in wizard state');
		}

		this.roomAccessForm = roomAccessStep.formGroup;
		this.roles = [
			{
				id: 'moderator',
				icon: 'shield_person',
				nameKey: 'ROOMS.WIZARD.ACCESS.MODERATOR',
				descriptionKey: 'ROOMS.WIZARD.ACCESS.MODERATOR_PANEL_DESC',
				form: this.moderatorForm,
				defaults: DEFAULT_MODERATOR_PERMISSIONS
			},
			{
				id: 'speaker',
				icon: 'record_voice_over',
				nameKey: 'ROOMS.WIZARD.ACCESS.SPEAKER',
				descriptionKey: 'ROOMS.WIZARD.ACCESS.SPEAKER_PANEL_DESC',
				form: this.speakerForm,
				defaults: DEFAULT_SPEAKER_PERMISSIONS
			}
		];

		// Disable role permissions whose room feature is off before wiring valueChanges, so the
		// disable() calls (emitEvent: false) don't trigger a save. The feature flags can't change while
		// this step is mounted — the Meeting step is a sibling @switch case that isn't rendered at
		// the same time — so applying the constraint once here is enough.
		this.applyFeatureConstraints();
		this.applyPermissionDependencies();

		this.roomAccessForm.valueChanges.pipe(takeUntilDestroyed()).subscribe((value) => {
			this.saveFormData(value);
		});

		const formValue = toSignal(this.roomAccessForm.valueChanges);

		this.roleSummaries = computed(() => {
			formValue();

			return Object.fromEntries(
				this.roles.map(({ id, form, defaults }) => {
					const permissions = form.getRawValue();

					return [
						id,
						{
							highlights: ROLE_HIGHLIGHTS.map((highlight) => ({
								...highlight,
								allowed: !!permissions[highlight.key]
							})),
							changes: Object.keys(defaults).filter(
								(key) =>
									!!permissions[key as keyof MeetRoomMemberPermissions] !==
									defaults[key as keyof MeetRoomMemberPermissions]
							).length
						}
					];
				})
			) as Record<RoleId, { highlights: { key: string; labelKey: string; allowed: boolean }[]; changes: number }>;
		});
	}

	toggleCustomizing(role: RoleId): void {
		this.customizing.update((current) => (current === role ? null : role));
	}

	async ngOnInit(): Promise<void> {
		this.currentUserId.set((await this.authService.getUserId()) ?? '');
	}

	get lockedEnabled(): boolean {
		return this.roomAccessForm.controls.lockedEnabled.value;
	}

	get moderatorForm(): RoomAccessRolePermissionsFormGroup {
		return this.roomAccessForm.controls.moderator;
	}

	get speakerForm(): RoomAccessRolePermissionsFormGroup {
		return this.roomAccessForm.controls.speaker;
	}

	/**
	 * Enables/disables each role's feature-dependent permission controls to match the room features
	 * selected in the Meeting step. Uses the reactive form's own enable()/disable() so the control
	 * value is preserved across toggles and the bound mat-slide-toggle greys out automatically.
	 */
	private applyFeatureConstraints(): void {
		const config = this.wizardService.roomOptions().config;

		for (const { permissionKeys, isEnabled } of FEATURE_DEPENDENT_PERMISSIONS) {
			const enabled = isEnabled(config);

			for (const key of permissionKeys) {
				for (const roleForm of [this.moderatorForm, this.speakerForm]) {
					const control = roleForm.controls[key];

					if (enabled) {
						control.enable({ emitEvent: false });
					} else {
						control.disable({ emitEvent: false });
					}
				}

				if (enabled) {
					this.featureDisabledPermissions.delete(key);
				} else {
					this.featureDisabledPermissions.add(key);
				}
			}
		}
	}

	/**
	 * Keeps each dependent permission usable only while the permission it depends on is granted to
	 * the same role, in the same preserve-the-value way as the feature constraints. The feature
	 * constraint wins: a dependent stays off while its feature is off, whatever its parent says.
	 */
	private applyPermissionDependencies(): void {
		for (const roleForm of [this.moderatorForm, this.speakerForm]) {
			syncDependentPermissions(roleForm, this.featureDisabledPermissions);
			roleForm.valueChanges
				.pipe(takeUntilDestroyed(this.destroyRef))
				.subscribe(() => syncDependentPermissions(roleForm, this.featureDisabledPermissions));
		}
	}

	/** Whether this permission's toggle is disabled because the room feature it depends on is off. */
	isPermissionFeatureDisabled(key: keyof MeetRoomMemberPermissions): boolean {
		return this.featureDisabledPermissions.has(key);
	}

	/** The reason a permission's toggle is disabled, as a translation key, or `''` while it is usable. */
	disabledReasonKey(roleForm: RoomAccessRolePermissionsFormGroup, permission: PermissionItem): string {
		if (this.isPermissionFeatureDisabled(permission.key)) {
			return 'ROOMS.WIZARD.ACCESS.FEATURE_DISABLED_PERMISSION';
		}

		return permission.dependsOn && roleForm.controls[permission.key].disabled
			? 'ROOM_MEMBERS.PERMISSIONS.DEPENDENT_PERMISSION_DISABLED'
			: '';
	}

	openAddMemberDialog(): void {
		this.dialog
			.open<MemberFormDialogComponent, MemberFormDialogData, MeetRoomMemberOptions | null>(
				MemberFormDialogComponent,
				{
					data: {
						roomRoles: this.wizardService.roomOptions().roles as MeetRoomRoles,
						roomOwner: this.currentUserId()
					},
					width: '600px',
					maxWidth: '95vw',
					maxHeight: '90vh'
				}
			)
			.afterClosed()
			.pipe(take(1))
			.subscribe((result) => {
				if (!result) return;

				// Deduplicate by userId for users
				const isDuplicate = result.userId
					? this.pendingMembers().some((m) => m.userId === result.userId)
					: false;

				if (!isDuplicate) {
					this.wizardService.addPendingMember(result);
				}
			});
	}

	openEditMemberDialog(index: number): void {
		const member = this.pendingMembers()[index];

		if (!member) return;

		this.dialog
			.open<MemberFormDialogComponent, MemberFormDialogData, MeetRoomMemberOptions | null>(
				MemberFormDialogComponent,
				{
					data: {
						roomRoles: this.wizardService.roomOptions().roles as MeetRoomRoles,
						roomOwner: this.currentUserId(),
						initialData: member
					},
					width: '600px',
					maxWidth: '95vw',
					maxHeight: '90vh'
				}
			)
			.afterClosed()
			.pipe(take(1))
			.subscribe((result) => {
				if (result) {
					this.wizardService.updatePendingMember(index, result);
				}
			});
	}

	onRemoveMember(index: number): void {
		this.wizardService.removePendingMember(index);
	}

	private saveFormData(formValue: Partial<RoomAccessFormValue>): void {
		const stepData: Partial<MeetRoomOptions> = {
			access: {
				anonymous: {
					moderator: { enabled: formValue.anonymousModeratorEnabled ?? false },
					speaker: { enabled: formValue.anonymousSpeakerEnabled ?? false }
				},
				user: { enabled: formValue.userEnabled ?? false },
				lock: {
					enabled: formValue.lockedEnabled ?? false,
					message: formValue.lockedMessage?.trim() || null
				}
			},
			roles: {
				moderator: { permissions: formValue.moderator ?? {} },
				speaker: { permissions: formValue.speaker ?? {} }
			}
		};

		this.wizardService.updateStepData(stepData);
	}
}
