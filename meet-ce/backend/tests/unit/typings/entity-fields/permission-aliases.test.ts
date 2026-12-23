import { describe, expect, it } from '@jest/globals';
import type { MeetPermissionKey, MeetRoomMemberPermissions } from '@openvidu-meet/typings';
import {
	findPermissionAliasConflicts,
	MEET_DEPRECATED_PERMISSION_KEYS,
	MEET_PERMISSION_ALIASES,
	MEET_PERMISSION_DEPRECATED_ALIASES,
	MEET_PERMISSION_KEYS,
	MEET_ROOM_MEMBER_PERMISSIONS_FIELDS,
	MEET_UNALIASED_PERMISSION_KEYS,
	normalizePermissions,
	toDeprecatedPermissions
} from '@openvidu-meet/typings';
import { AssertReadonlyArrayCoversUnion } from '../type-assertions.utils.js';

describe('Permission alias map', () => {
	it('should cover every MeetRoomMemberPermissions property', () => {
		// Runtime check on top of the compile-time one: MEET_ROOM_MEMBER_PERMISSIONS_FIELDS is the
		// runtime mirror of the interface, so a key added there without an alias-map entry fails
		// here. The deprecated set stays frozen at 14 until it is removed in 3.12.0.
		expect([...MEET_PERMISSION_KEYS].sort()).toEqual([...MEET_ROOM_MEMBER_PERMISSIONS_FIELDS].sort());
		expect(MEET_DEPRECATED_PERMISSION_KEYS).toHaveLength(14);

		const assertPermissionKeysCoverage: AssertReadonlyArrayCoversUnion<
			keyof MeetRoomMemberPermissions,
			typeof MEET_PERMISSION_KEYS
		> = true;
		expect(assertPermissionKeysCoverage).toBe(true);
	});

	it('should never reuse a permission name across modules', () => {
		expect(new Set(MEET_PERMISSION_KEYS).size).toBe(MEET_PERMISSION_KEYS.length);
		// Every key except the ones born after the rename maps back to a deprecated spelling.
		expect(Object.keys(MEET_PERMISSION_DEPRECATED_ALIASES)).toHaveLength(
			MEET_PERMISSION_KEYS.length - MEET_UNALIASED_PERMISSION_KEYS.length
		);
	});

	it('should split recording retrieval into list, play and download', () => {
		expect(MEET_PERMISSION_ALIASES.canRetrieveRecordings).toEqual([
			'recordingList',
			'recordingPlay',
			'recordingDownload'
		]);
		expect(MEET_PERMISSION_ALIASES.canRecord).toEqual(['recordingControl']);
		expect(MEET_PERMISSION_ALIASES.canDeleteRecordings).toEqual(['recordingDelete']);
		// 14 deprecated flags become 16 current ones: only recording retrieval is split.
		expect(MEET_PERMISSION_KEYS).toHaveLength(16 + MEET_UNALIASED_PERMISSION_KEYS.length);
	});

	it('should keep the permissions born after the rename out of the deprecated surface', () => {
		// They are contract keys like any other, they simply have no `can*` spelling: a deployment
		// must never invent one, so they appear in neither direction of the alias map.
		expect(MEET_UNALIASED_PERMISSION_KEYS).toEqual([
			'meetingRead',
			'participantMute',
			'participantLowerHand',
			'participantSendReaction',
			'accessBypassLock',
			'waitingParticipantAdmin',
			'broadcastControl',
			'broadcastEdit',
			'chatAdmin',
			'fileShare'
		]);

		for (const permissionKey of MEET_UNALIASED_PERMISSION_KEYS) {
			expect(MEET_PERMISSION_KEYS).toContain(permissionKey);
			expect(MEET_PERMISSION_DEPRECATED_ALIASES[permissionKey]).toBeUndefined();
			expect(Object.values(MEET_PERMISSION_ALIASES).flat()).not.toContain(permissionKey);
		}

		// ...and therefore never travel back to a client that speaks the deprecated names.
		const deprecated = toDeprecatedPermissions(
			Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true])) as Record<MeetPermissionKey, boolean>
		);

		for (const permissionKey of MEET_UNALIASED_PERMISSION_KEYS) {
			expect(deprecated).not.toHaveProperty(permissionKey);
		}
	});

	it('should map every current key back to the deprecated key it replaces', () => {
		for (const deprecatedKey of MEET_DEPRECATED_PERMISSION_KEYS) {
			for (const replacementKey of MEET_PERMISSION_ALIASES[deprecatedKey]) {
				expect(MEET_PERMISSION_DEPRECATED_ALIASES[replacementKey]).toBe(deprecatedKey);
			}
		}
	});

	it('should never map a deprecated key onto another deprecated key', () => {
		const deprecatedKeys = new Set<string>(MEET_DEPRECATED_PERMISSION_KEYS);

		for (const permissionKey of MEET_PERMISSION_KEYS) {
			expect(deprecatedKeys.has(permissionKey)).toBe(false);
		}
	});

	it('should follow the naming rules: no `can` prefix, no `Manage` verb, module first', () => {
		const modules = [
			'recording',
			'meeting',
			'room',
			'participant',
			'media',
			'chat',
			'file',
			'reaction',
			'hand',
			'breakout',
			'notes',
			'whiteboard',
			'access',
			'waitingParticipant',
			'broadcast'
		];

		for (const permissionKey of MEET_PERMISSION_KEYS) {
			expect(permissionKey.startsWith('can')).toBe(false);
			expect(permissionKey).not.toContain('Manage');
			expect(modules.some((module) => permissionKey.startsWith(module))).toBe(true);
		}
	});
});

describe('normalizePermissions', () => {
	it('should rewrite deprecated keys to the current ones', () => {
		expect(normalizePermissions({ canRecord: true, canWriteChat: false })).toEqual({
			recordingControl: true,
			chatWrite: false
		});
	});

	it('should expand a split alias to its whole group', () => {
		expect(normalizePermissions({ canRetrieveRecordings: true })).toEqual({
			recordingList: true,
			recordingPlay: true,
			recordingDownload: true
		});
		expect(normalizePermissions({ canRetrieveRecordings: false })).toEqual({
			recordingList: false,
			recordingPlay: false,
			recordingDownload: false
		});
	});

	it('should let a current key override the group it belongs to', () => {
		// Resolution rule only: an input like this is a conflict and the API rejects it with a 422
		// (see findPermissionAliasConflicts). Normalizing it is what happens once the caller has been
		// told to pick one spelling — the finer-grained flag wins.
		expect(normalizePermissions({ canRetrieveRecordings: true, recordingDownload: false })).toEqual({
			recordingList: true,
			recordingPlay: true,
			recordingDownload: false
		});
	});

	it('should pass current keys through untouched', () => {
		expect(normalizePermissions({ recordingControl: true, mediaChangeVirtualBackground: false })).toEqual({
			recordingControl: true,
			mediaChangeVirtualBackground: false
		});
	});

	it('should merge a mixed input and let the current key win', () => {
		expect(normalizePermissions({ canRecord: false, recordingControl: true, canReadChat: true })).toEqual({
			recordingControl: true,
			chatRead: true
		});
	});

	it('should drop unknown keys and non-boolean values', () => {
		expect(normalizePermissions({ canRecord: 'yes', somethingElse: true, chatRead: true })).toEqual({
			chatRead: true
		});
	});

	it('should produce a complete permission set from a complete deprecated set', () => {
		const deprecatedInput = Object.fromEntries(MEET_DEPRECATED_PERMISSION_KEYS.map((key) => [key, true]));
		const normalized = normalizePermissions(deprecatedInput, { complete: true });
		expect(Object.keys(normalized).sort()).toEqual([...MEET_PERMISSION_KEYS].sort());
	});

	// Every key born after the rename that completes to a literal, at that literal.
	const literalDefaults = {
		participantMute: false,
		participantLowerHand: false,
		participantSendReaction: true,
		accessBypassLock: false,
		waitingParticipantAdmin: false,
		broadcastControl: false,
		broadcastEdit: false,
		chatAdmin: false,
		fileShare: false
	};

	// A complete input that predates the key keeps behaving as it did — joining gated reading — but
	// the two permissions are independent: nothing is derived outside that completion.
	it('should complete meetingRead from meetingJoin only in a complete set', () => {
		expect(normalizePermissions({ meetingJoin: true }, { complete: true })).toEqual({
			meetingJoin: true,
			meetingRead: true,
			...literalDefaults
		});
		expect(normalizePermissions({ meetingJoin: false }, { complete: true })).toEqual({
			meetingJoin: false,
			meetingRead: false,
			...literalDefaults
		});
		// The deprecated spelling cannot name it either, and reaches it through meetingJoin.
		expect(normalizePermissions({ canJoinMeeting: true }, { complete: true })).toEqual({
			meetingJoin: true,
			meetingRead: true,
			...literalDefaults
		});
	});

	// participantMute is implied by nothing: kicking someone and silencing them are different powers.
	it('should default participantMute to false, never take it from participantKick', () => {
		expect(normalizePermissions({ participantKick: true }, { complete: true })).toEqual({
			participantKick: true,
			...literalDefaults
		});
		expect(normalizePermissions({ participantMute: true }, { complete: true })).toEqual({
			...literalDefaults,
			participantMute: true
		});
	});

	// participantLowerHand is implied by nothing either: a moderation capability no earlier permission decided.
	it('should default participantLowerHand to false, never take it from participantMute', () => {
		expect(normalizePermissions({ participantMute: true }, { complete: true })).toEqual({
			...literalDefaults,
			participantMute: true
		});
		expect(normalizePermissions({ participantLowerHand: true }, { complete: true })).toEqual({
			...literalDefaults,
			participantLowerHand: true
		});
	});

	// Reacting is taking part, not a power over others, so a set that cannot name it keeps it.
	it('should default participantSendReaction to true, and keep an explicit false', () => {
		expect(normalizePermissions({ chatWrite: false }, { complete: true })).toEqual({
			chatWrite: false,
			...literalDefaults
		});
		expect(normalizePermissions({ participantSendReaction: false }, { complete: true })).toEqual({
			...literalDefaults,
			participantSendReaction: false
		});
	});

	// Joining a locked room without waiting and deciding who enters are powers of their own: a set that cannot name
	// them never opens a room that is locked.
	it('should default the locked room permissions to false, never take them from participantKick', () => {
		expect(normalizePermissions({ participantKick: true }, { complete: true })).toEqual({
			participantKick: true,
			...literalDefaults
		});
		expect(normalizePermissions({ accessBypassLock: true }, { complete: true })).toEqual({
			...literalDefaults,
			accessBypassLock: true
		});
		expect(normalizePermissions({ waitingParticipantAdmin: true }, { complete: true })).toEqual({
			...literalDefaults,
			waitingParticipantAdmin: true
		});
	});

	// Nor are the broadcast permissions implied by recording: keeping a copy and publishing live are
	// different powers.
	it('should default the broadcast permissions to false, never take them from recordingControl', () => {
		expect(normalizePermissions({ recordingControl: true }, { complete: true })).toEqual({
			recordingControl: true,
			...literalDefaults
		});
		expect(normalizePermissions({ broadcastControl: true }, { complete: true })).toEqual({
			...literalDefaults,
			broadcastControl: true
		});
	});

	it('should keep an explicit meetingRead that diverges from meetingJoin', () => {
		expect(normalizePermissions({ meetingJoin: true, meetingRead: false }, { complete: true })).toEqual({
			meetingJoin: true,
			meetingRead: false,
			...literalDefaults
		});
		expect(normalizePermissions({ meetingRead: true })).toEqual({ meetingRead: true });
	});

	// In a patch over stored permissions an absent key means "not touched": nothing is derived or
	// defaulted, or the patch would rewrite permissions the caller never mentioned.
	it('should leave every unnamed permission out of a patch', () => {
		expect(normalizePermissions({ meetingJoin: true })).toEqual({ meetingJoin: true });
		expect(normalizePermissions({ participantKick: true })).toEqual({ participantKick: true });
		expect(normalizePermissions({ chatRead: true })).toEqual({ chatRead: true });
	});
});

describe('toDeprecatedPermissions', () => {
	it('should rewrite current keys back to the deprecated ones', () => {
		expect(toDeprecatedPermissions({ recordingControl: true, chatWrite: false })).toEqual({
			canRecord: true,
			canWriteChat: false
		});
	});

	it('should collapse a split group with AND', () => {
		expect(toDeprecatedPermissions({ recordingList: true, recordingPlay: true, recordingDownload: true })).toEqual({
			canRetrieveRecordings: true
		});
		// "play but no download" cannot be expressed by the old flag: the safe reading is false, so an
		// old client hides the feature instead of offering a button that would be rejected.
		expect(toDeprecatedPermissions({ recordingList: true, recordingPlay: true, recordingDownload: false })).toEqual(
			{
				canRetrieveRecordings: false
			}
		);
	});

	it('should omit a split group when part of it is missing', () => {
		expect(toDeprecatedPermissions({ recordingList: true, recordingPlay: true })).toEqual({});
	});

	// A round trip through the frozen deprecated surface loses whatever that surface cannot name: an
	// implied key comes back through the permission that implies it, a defaulted one only as its
	// default.
	it('should round-trip a complete set except the keys with no deprecated spelling', () => {
		const current = Object.fromEntries(MEET_PERMISSION_KEYS.map((key) => [key, true])) as Record<
			MeetPermissionKey,
			boolean
		>;
		expect(normalizePermissions(toDeprecatedPermissions(current), { complete: true })).toEqual({
			...current,
			participantMute: false,
			participantLowerHand: false,
			accessBypassLock: false,
			waitingParticipantAdmin: false,
			broadcastControl: false,
			broadcastEdit: false,
			chatAdmin: false,
			fileShare: false
		});
	});

	it('should omit keys with no boolean value', () => {
		expect(toDeprecatedPermissions({ recordingControl: undefined, chatRead: true })).toEqual({
			canReadChat: true
		});
	});
});

describe('findPermissionAliasConflicts', () => {
	it('should report nothing when only one spelling is used', () => {
		expect(findPermissionAliasConflicts({ canRecord: true, chatRead: false })).toEqual([]);
	});

	it('should report nothing when both spellings agree', () => {
		expect(findPermissionAliasConflicts({ canRecord: true, recordingControl: true })).toEqual([]);
	});

	it('should report the contradicting pair', () => {
		expect(findPermissionAliasConflicts({ canRecord: false, recordingControl: true })).toEqual([
			{
				deprecatedKey: 'canRecord',
				replacementKey: 'recordingControl',
				deprecatedValue: false,
				replacementValue: true
			}
		]);
	});

	it('should check a split alias against every key of its group', () => {
		const conflicts = findPermissionAliasConflicts({
			canRetrieveRecordings: true,
			recordingList: true,
			recordingDownload: false
		});
		expect(conflicts).toEqual([
			{
				deprecatedKey: 'canRetrieveRecordings',
				replacementKey: 'recordingDownload',
				deprecatedValue: true,
				replacementValue: false
			}
		]);
	});

	it('should accept a split alias that matches the AND of its complete group', () => {
		// The shape the server itself serializes for a partial recording grant: the alias is
		// redundant, and rejecting it would 422 the echo of a served response.
		expect(
			findPermissionAliasConflicts({
				canRetrieveRecordings: false,
				recordingList: true,
				recordingPlay: true,
				recordingDownload: false
			})
		).toEqual([]);
	});

	it('should still report a split alias that contradicts the AND of its complete group', () => {
		// A legacy revoke echoing a stale all-true group: resolving it silently (current keys win in
		// normalizePermissions) would keep granted a permission the caller believes revoked.
		expect(
			findPermissionAliasConflicts({
				canRetrieveRecordings: false,
				recordingList: true,
				recordingPlay: true,
				recordingDownload: true
			})
		).toHaveLength(3);

		// The grant direction stays loud too: the alias asks for the whole group.
		expect(
			findPermissionAliasConflicts({
				canRetrieveRecordings: true,
				recordingList: true,
				recordingPlay: true,
				recordingDownload: false
			})
		).toEqual([
			{
				deprecatedKey: 'canRetrieveRecordings',
				replacementKey: 'recordingDownload',
				deprecatedValue: true,
				replacementValue: false
			}
		]);
	});

	it('should report every contradicting pair', () => {
		const conflicts = findPermissionAliasConflicts({
			canRecord: false,
			recordingControl: true,
			canReadChat: true,
			chatRead: false
		});
		expect(conflicts).toHaveLength(2);
		expect(conflicts.map((conflict) => conflict.replacementKey).sort()).toEqual(['chatRead', 'recordingControl']);
	});
});
