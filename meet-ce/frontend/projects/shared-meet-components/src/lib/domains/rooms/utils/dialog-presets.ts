import type { DialogPreset } from '../../../shared/models/notification.model';
import type { Translator } from '../../../shared/models/translator.model';
import { escapeHtml } from '../../../shared/utils/format.utils';

export const deleteRoomDialogPreset = (t: Translator, roomId: string): DialogPreset => ({
	title: t.translate('ROOMS.DIALOGS.DELETE_ROOM_TITLE'),
	icon: 'delete',
	iconOutlined: true,
	message: t.translate('ROOMS.DIALOGS.DELETE_ROOM_MESSAGE', { roomId }),
	confirmText: t.translate('ROOMS.DIALOGS.DELETE'),
	cancelText: t.translate('ROOMS.COMMON.CANCEL'),
	destructive: true
});

export const bulkDeleteRoomsDialogPreset = (t: Translator, count: number): DialogPreset => ({
	title: t.translate('ROOMS.DIALOGS.DELETE_ROOMS_TITLE'),
	icon: 'delete',
	iconOutlined: true,
	message: t.translate('ROOMS.DIALOGS.DELETE_ROOMS_MESSAGE', { count }),
	confirmText: t.translate('ROOMS.DIALOGS.DELETE'),
	cancelText: t.translate('ROOMS.COMMON.CANCEL'),
	destructive: true
});

export const removeMemberDialogPreset = (
	t: Translator,
	memberName: string,
	showMeetingKickWarning: boolean
): DialogPreset => ({
	title: t.translate('ROOMS.DIALOGS.REMOVE_MEMBER_TITLE'),
	icon: 'person_remove',
	message: t.translate('ROOMS.DIALOGS.REMOVE_MEMBER_MESSAGE', { memberName: escapeHtml(memberName) }),
	showWarningBox: showMeetingKickWarning,
	warningTitle: t.translate('ROOMS.DIALOGS.MEETING_WARNING_TITLE'),
	warningMessage: t.translate('ROOMS.DIALOGS.REMOVE_MEMBER_WARNING'),
	confirmText: t.translate('ROOMS.DIALOGS.REMOVE'),
	cancelText: t.translate('ROOMS.COMMON.CANCEL'),
	destructive: true
});

export const regenerateMemberLinkDialogPreset = (t: Translator, memberName: string): DialogPreset => ({
	title: t.translate('ROOM_MEMBERS.DIALOGS.REGENERATE_LINK_TITLE'),
	icon: 'autorenew',
	message: t.translate('ROOM_MEMBERS.DIALOGS.REGENERATE_LINK_MESSAGE', { memberName: escapeHtml(memberName) }),
	confirmText: t.translate('ROOM_MEMBERS.DIALOGS.REGENERATE'),
	cancelText: t.translate('ROOM_MEMBERS.COMMON.CANCEL')
});

export const newMemberLinkDialogPreset = (t: Translator, memberName: string, accessUrl: string): DialogPreset => ({
	title: t.translate('ROOM_MEMBERS.DIALOGS.NEW_LINK_TITLE'),
	icon: 'link',
	message: `${t.translate('ROOM_MEMBERS.DIALOGS.NEW_LINK_MESSAGE', { memberName: escapeHtml(memberName) })}<br><br><code>${escapeHtml(accessUrl)}</code>`,
	confirmText: t.translate('ROOM_MEMBERS.DIALOGS.COPY_LINK'),
	cancelText: t.translate('ROOMS.COMMON.CLOSE')
});

export const bulkRemoveMembersDialogPreset = (
	t: Translator,
	count: number,
	showMeetingKickWarning: boolean
): DialogPreset => ({
	title: t.translate('ROOMS.DIALOGS.REMOVE_MEMBERS_TITLE'),
	icon: 'group_remove',
	message: t.translate(
		count === 1 ? 'ROOMS.DIALOGS.REMOVE_MEMBERS_MESSAGE_ONE' : 'ROOMS.DIALOGS.REMOVE_MEMBERS_MESSAGE_MANY',
		{ count }
	),
	showWarningBox: showMeetingKickWarning,
	warningTitle: t.translate('ROOMS.DIALOGS.MEETING_WARNING_TITLE'),
	warningMessage: t.translate('ROOMS.DIALOGS.REMOVE_MEMBERS_WARNING'),
	confirmText: t.translate('ROOMS.DIALOGS.REMOVE'),
	cancelText: t.translate('ROOMS.COMMON.CANCEL'),
	destructive: true
});

export const deleteRoomFilesDialogPreset = (t: Translator, locale: string, fileNames: string[]): DialogPreset => {
	const count = fileNames.length;
	const names = new Intl.ListFormat(locale, { type: 'conjunction' }).format(fileNames.map(escapeHtml));

	return {
		title: t.translate('ROOMS.DIALOGS.DELETE_FILES_TITLE', { count }),
		icon: 'delete',
		iconOutlined: true,
		message: t.translate(
			count === 1 ? 'ROOMS.DIALOGS.DELETE_FILES_MESSAGE_ONE' : 'ROOMS.DIALOGS.DELETE_FILES_MESSAGE_MANY',
			{ names }
		),
		confirmText: t.translate('ROOMS.DIALOGS.DELETE_FILES_CONFIRM', { count }),
		cancelText: t.translate('ROOMS.COMMON.CANCEL'),
		destructive: true
	};
};
