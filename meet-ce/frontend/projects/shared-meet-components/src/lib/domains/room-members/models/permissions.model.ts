import { MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import { RoomMembersMaterialSymbol } from '../icons/room-members-material-symbols';

export interface PermissionItem {
	key: keyof MeetRoomMemberPermissions;
	/** i18n key — resolve with the `translate` pipe at render. */
	label: string;
	/** i18n key — resolve with the `translate` pipe at render. */
	description: string;
	icon: RoomMembersMaterialSymbol;
	/** A permission that only takes effect together with these others, which the UI disables it without. */
	dependsOn?: (keyof MeetRoomMemberPermissions)[];
}

export interface PermissionGroup {
	/** i18n key — resolve with the `translate` pipe at render. */
	label: string;
	icon: RoomMembersMaterialSymbol;
	permissions: PermissionItem[];
}

// Labels/descriptions are translation KEYS (resolved at render via the `translate` pipe), not literal
// text — so the permissions UI follows the active language.
export const PERMISSION_GROUPS: PermissionGroup[] = [
	{
		label: 'ROOM_MEMBERS.PERMISSIONS.GROUPS.MEETING',
		icon: 'groups',
		permissions: [
			{
				key: 'meetingJoin',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.meetingJoin.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.meetingJoin.DESCRIPTION',
				icon: 'login'
			},
			{
				key: 'meetingRead',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.meetingRead.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.meetingRead.DESCRIPTION',
				icon: 'monitoring'
			},
			{
				key: 'meetingEnd',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.meetingEnd.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.meetingEnd.DESCRIPTION',
				icon: 'meeting_room'
			},
			{
				key: 'participantPromote',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantPromote.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantPromote.DESCRIPTION',
				icon: 'manage_accounts'
			},
			{
				key: 'participantKick',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantKick.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantKick.DESCRIPTION',
				icon: 'person_remove'
			},
			{
				key: 'participantMute',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantMute.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantMute.DESCRIPTION',
				icon: 'mic_off'
			},
			{
				key: 'participantLowerHand',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantLowerHand.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantLowerHand.DESCRIPTION',
				icon: 'do_not_touch'
			},
			{
				key: 'participantSendReaction',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantSendReaction.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.participantSendReaction.DESCRIPTION',
				icon: 'add_reaction'
			},
			{
				key: 'roomShareAccessLinks',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.roomShareAccessLinks.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.roomShareAccessLinks.DESCRIPTION',
				icon: 'link'
			}
		]
	},
	{
		label: 'ROOM_MEMBERS.PERMISSIONS.GROUPS.MEDIA',
		icon: 'perm_media',
		permissions: [
			{
				key: 'mediaPublishVideo',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaPublishVideo.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaPublishVideo.DESCRIPTION',
				icon: 'videocam'
			},
			{
				key: 'mediaChangeVirtualBackground',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaChangeVirtualBackground.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaChangeVirtualBackground.DESCRIPTION',
				icon: 'background_replace',
				dependsOn: ['mediaPublishVideo']
			},
			{
				key: 'mediaPublishAudio',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaPublishAudio.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaPublishAudio.DESCRIPTION',
				icon: 'mic'
			},
			{
				key: 'mediaShareScreen',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaShareScreen.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.mediaShareScreen.DESCRIPTION',
				icon: 'screen_share'
			}
		]
	},
	{
		label: 'ROOM_MEMBERS.PERMISSIONS.GROUPS.RECORDINGS',
		icon: 'video_library',
		permissions: [
			{
				key: 'recordingControl',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingControl.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingControl.DESCRIPTION',
				icon: 'fiber_manual_record'
			},
			{
				key: 'recordingList',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingList.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingList.DESCRIPTION',
				icon: 'video_library'
			},
			{
				key: 'recordingPlay',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingPlay.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingPlay.DESCRIPTION',
				icon: 'play_circle'
			},
			{
				key: 'recordingDownload',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingDownload.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingDownload.DESCRIPTION',
				icon: 'download'
			},
			{
				key: 'recordingDelete',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingDelete.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.recordingDelete.DESCRIPTION',
				icon: 'delete'
			}
		]
	},
	{
		label: 'ROOM_MEMBERS.PERMISSIONS.GROUPS.BROADCAST',
		icon: 'sensors',
		permissions: [
			{
				key: 'broadcastControl',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.broadcastControl.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.broadcastControl.DESCRIPTION',
				icon: 'sensors'
			},
			{
				key: 'broadcastEdit',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.broadcastEdit.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.broadcastEdit.DESCRIPTION',
				icon: 'add_link',
				dependsOn: ['broadcastControl']
			}
		]
	},
	{
		label: 'ROOM_MEMBERS.PERMISSIONS.GROUPS.CHAT',
		icon: 'chat',
		permissions: [
			{
				key: 'chatRead',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatRead.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatRead.DESCRIPTION',
				icon: 'visibility'
			},
			{
				key: 'chatWrite',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatWrite.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatWrite.DESCRIPTION',
				icon: 'edit',
				dependsOn: ['chatRead']
			},
			{
				key: 'chatAdmin',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatAdmin.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.chatAdmin.DESCRIPTION',
				icon: 'admin_panel_settings',
				dependsOn: ['chatRead', 'chatWrite']
			},
			{
				key: 'fileShare',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.fileShare.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.fileShare.DESCRIPTION',
				icon: 'attach_file',
				dependsOn: ['chatRead', 'chatWrite']
			}
		]
	},
	{
		label: 'ROOM_MEMBERS.PERMISSIONS.GROUPS.LOCKED_ROOM',
		icon: 'lock',
		permissions: [
			{
				key: 'accessBypassLock',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.accessBypassLock.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.accessBypassLock.DESCRIPTION',
				icon: 'fast_forward'
			},
			{
				key: 'waitingParticipantAdmin',
				label: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.waitingParticipantAdmin.LABEL',
				description: 'ROOM_MEMBERS.PERMISSIONS.ITEMS.waitingParticipantAdmin.DESCRIPTION',
				icon: 'how_to_reg'
			}
		]
	}
];

export type DependentPermissionItem = PermissionItem & { dependsOn: (keyof MeetRoomMemberPermissions)[] };

/** The permissions that only make sense with others granted (see {@link PermissionItem.dependsOn}). */
export const DEPENDENT_PERMISSIONS: DependentPermissionItem[] = PERMISSION_GROUPS.flatMap(
	(group) => group.permissions
).filter((permission): permission is DependentPermissionItem => permission.dependsOn !== undefined);
