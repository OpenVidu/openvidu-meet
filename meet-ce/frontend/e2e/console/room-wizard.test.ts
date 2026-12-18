import {
	MeetChatHistory,
	MeetRecordingAutoStartMode,
	MeetRecordingLayout,
	MeetRoomMemberRole,
	MeetUserRole
} from '@openvidu-meet/typings';
import { expect, test, type Page } from '@playwright/test';
import { authenticate, createReadyUser, type ReadyUser } from '../helpers/auth.helper';
import { asUser, gotoRoomDetail, startMeeting } from '../helpers/console.helper';
import {
	createRoom,
	createRoomMember,
	deleteRooms,
	deleteUsers,
	getRoomAccess,
	getRoomConfig,
	getRoomMembers,
	getRoomRoles,
	MEET_BASE_URL
} from '../helpers/meet-api.helper';

/**
 * Room-creation wizard E2E tests.
 *
 * Verifies that role permissions which only make sense when a room feature is enabled become
 * disabled (and cannot be toggled on) in the "Room Access" step when that feature is turned off in
 * the "Meeting" step — and are restored when the feature is turned back on ("keep as-is"):
 *   - Chat feature off        -> chatRead / chatWrite / chatAdmin disabled for both roles.
 *   - Virtual background off  -> mediaChangeVirtualBackground disabled for both roles.
 *   - Share files off or chat off -> fileShare disabled for both roles, keeping its value.
 * A permission that only takes effect with another one is disabled likewise while its role lacks that
 * other ones (chatWrite / chatRead, chatAdmin / chatRead and chatWrite, mediaChangeVirtualBackground /
 * mediaPublishVideo, broadcastEdit / broadcastControl).
 *
 * The wizard's step order is Room Details -> Meeting -> Recording -> Broadcast -> Room Access, so these
 * specs set a toggle in Meeting, then jump forward to Room Access to assert on the role-permission
 * switches.
 *
 * The round-trip specs at the end then finish the wizard — in create and in edit mode — and read the
 * room back through the API, which is what proves a value set in the UI actually reaches the stored
 * room instead of being dropped on the way.
 */
test.describe('Room wizard E2E Tests', () => {
	const createdUserIds: string[] = [];
	const createdRoomIds: string[] = [];
	let admin: ReadyUser;

	const ROLES = ['moderator', 'speaker'] as const;

	test.beforeAll(async () => {
		// The wizard's create route (/rooms/new) is gated to ADMIN / ROOM_MANAGER; createReadyUser
		// defaults to an admin whose first-login password change is already done.
		admin = (await createReadyUser('Wizard Admin')).user;
		createdUserIds.push(admin.userId);
	});

	test.afterAll(async () => {
		await Promise.all([deleteRooms(createdRoomIds), deleteUsers(createdUserIds)]);
	});

	test.beforeEach(async ({ page }) => {
		await authenticate(page, { userId: admin.userId, password: admin.password });
	});

	// ── Wizard navigation helpers ──────────────────────────────────────────────

	/**
	 * Clicks a step in the stepper header. Clicking the header instead of walking "next" avoids racing
	 * the navigation bar, which is re-rendered on every step change.
	 */
	const gotoStep = async (page: Page, index: number): Promise<void> => {
		await page.locator('.wizard-stepper .mat-step-header').nth(index).click();
	};

	/** Opens the create wizard in advanced (multi-step) mode, on the "Room Details" step. */
	const openAdvancedWizard = async (page: Page): Promise<void> => {
		await page.goto(`${MEET_BASE_URL}/rooms/new`, { waitUntil: 'domcontentloaded' });
		await page.locator('#wizard-advanced-mode-btn').click();
	};

	/** Moves to the "Meeting" step, the second one. */
	const gotoMeeting = async (page: Page): Promise<void> => {
		await gotoStep(page, 1);
		await expect(page.locator('#room-feature-chat')).toBeVisible();
	};

	/** Opens the create wizard on the "Meeting" step. */
	const openWizardAtMeeting = async (page: Page): Promise<void> => {
		await openAdvancedWizard(page);
		await gotoMeeting(page);
	};

	/** Moves to the "Room Access" step, the last one, where the create/update button lives. */
	const gotoRoomAccess = async (page: Page): Promise<void> => {
		await page.locator('.wizard-stepper .mat-step-header').last().click();
		await expect(page.locator('#wizard-finish-btn')).toBeVisible();
		// The role-permission toggles live in (collapsed) expansion panels, so they are attached but
		// not visible — waiting for one confirms the Room Access step has rendered.
		await expect(page.locator('#moderator-permission-meetingJoin')).toBeAttached();
	};

	/** Returns the role-permission toggle switch for the given role and permission key. */
	const permissionSwitch = (page: Page, role: (typeof ROLES)[number], key: string) =>
		page.locator(`#${role}-permission-${key} button`);

	/** Expands a role's accordion panel, so its permission switches go from attached to clickable. */
	const openRolePermissions = async (page: Page, role: (typeof ROLES)[number]): Promise<void> => {
		await page.locator(`#${role}-permissions-panel mat-expansion-panel-header`).click();
		await expect(permissionSwitch(page, role, 'meetingJoin')).toBeVisible();
	};

	/** Sets a role-permission switch to the desired state, clicking only when it needs to change. */
	const setPermission = async (
		page: Page,
		role: (typeof ROLES)[number],
		key: string,
		enabled: boolean
	): Promise<void> => {
		const toggle = permissionSwitch(page, role, key);
		const isChecked = (await toggle.getAttribute('aria-checked')) === 'true';

		if (isChecked !== enabled) {
			await toggle.click();
		}

		await expect(toggle).toHaveAttribute('aria-checked', String(enabled));
	};

	/** Sets a room-feature toggle to the desired state, clicking only when it needs to change. */
	const setFeature = async (page: Page, featureId: string, enabled: boolean): Promise<void> => {
		const toggle = page.locator(`#${featureId} button`);
		const isChecked = (await toggle.getAttribute('aria-checked')) === 'true';

		if (isChecked !== enabled) {
			await toggle.click();
		}

		await expect(toggle).toHaveAttribute('aria-checked', String(enabled));
	};

	// ── Tests ───────────────────────────────────────────────────────────────────

	test('features enabled: dependent role permissions are interactive', async ({ page }) => {
		await openWizardAtMeeting(page);
		// Chat and virtual background are enabled by default.
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'chatRead')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'chatWrite')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'chatAdmin')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'mediaChangeVirtualBackground')).toBeEnabled();
		}
	});

	test('chatAdmin defaults: on for the moderator role and off for the speaker role', async ({ page }) => {
		await openWizardAtMeeting(page);
		await gotoRoomAccess(page);

		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toHaveAttribute('aria-checked', 'true');
		await expect(permissionSwitch(page, 'speaker', 'chatAdmin')).toHaveAttribute('aria-checked', 'false');
	});

	test('chatAdmin sits in the Chat group right after chatWrite, labelled as deleting others messages', async ({
		page
	}) => {
		await openWizardAtMeeting(page);
		await gotoRoomAccess(page);
		await openRolePermissions(page, 'moderator');

		const chatGroupKeys = page
			.locator('#moderator-permissions-panel .permission-group', { hasText: 'Chat' })
			.locator('.permission-row');

		await expect(chatGroupKeys).toHaveCount(4);
		await expect(chatGroupKeys.nth(2)).toHaveAttribute('id', 'moderator-permission-chatAdmin');
		await expect(chatGroupKeys.nth(2)).toContainText("Delete others' messages");
		await expect(chatGroupKeys.nth(3)).toHaveAttribute('id', 'moderator-permission-fileShare');
		await expect(chatGroupKeys.nth(3)).toContainText('Share files');
	});

	test('chat disabled: chat role permissions are disabled and cannot be enabled', async ({ page }) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-chat', false);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'chatRead')).toBeDisabled();
			await expect(permissionSwitch(page, role, 'chatWrite')).toBeDisabled();
			await expect(permissionSwitch(page, role, 'chatAdmin')).toBeDisabled();
			// Unrelated features stay interactive.
			await expect(permissionSwitch(page, role, 'mediaChangeVirtualBackground')).toBeEnabled();
		}
	});

	test('chat turned off and on again: chatAdmin keeps the value each role had', async ({ page }) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-chat', false);
		await gotoRoomAccess(page);
		await gotoMeeting(page);
		await setFeature(page, 'room-feature-chat', true);
		await gotoRoomAccess(page);

		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toBeEnabled();
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toHaveAttribute('aria-checked', 'true');
		await expect(permissionSwitch(page, 'speaker', 'chatAdmin')).toHaveAttribute('aria-checked', 'false');
	});

	// ── Sharing files ───────────────────────────────────────────────────────────

	test('files: "Share files" starts on in a new room and sits under the chat', async ({ page }) => {
		await openWizardAtMeeting(page);

		await expect(page.locator('#room-feature-files')).toContainText('Share files');
		await expect(page.locator('#room-feature-files button')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('#room-feature-files button')).toBeEnabled();
		await expect(page.locator('#files-e2ee-warning')).toHaveCount(0);
	});

	test('files turned off: fileShare is disabled for both roles and keeps its value', async ({ page }) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-files', false);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'fileShare')).toBeDisabled();
			await expect(permissionSwitch(page, role, 'fileShare')).toHaveAttribute('aria-checked', 'true');
			// Chat stays interactive.
			await expect(permissionSwitch(page, role, 'chatWrite')).toBeEnabled();
		}

		await gotoMeeting(page);
		await setFeature(page, 'room-feature-files', true);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'fileShare')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'fileShare')).toHaveAttribute('aria-checked', 'true');
		}
	});

	test('chat turned off: "Share files" and fileShare are disabled, keeping their values', async ({ page }) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-chat', false);

		await expect(page.locator('#room-feature-files button')).toBeDisabled();
		await expect(page.locator('#room-feature-files button')).toHaveAttribute('aria-checked', 'true');

		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'fileShare')).toBeDisabled();
			await expect(permissionSwitch(page, role, 'fileShare')).toHaveAttribute('aria-checked', 'true');
		}
	});

	test('encryption on: "Share files" and fileShare stay available, and the restrictions list the files', async ({
		page
	}) => {
		await openWizardAtMeeting(page);

		await setFeature(page, 'room-feature-e2ee', true);

		await expect(page.locator('#room-feature-files button')).toBeEnabled();
		await expect(page.locator('#room-feature-files button')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('#files-e2ee-warning')).toHaveCount(0);
		await expect(page.locator('#e2ee-restriction-files-encrypted')).toContainText(
			'Files shared in the chat are encrypted too: the server stores them without being able to see them'
		);
		await expect(page.locator('#e2ee-restriction-files-deleted')).toContainText(
			'Files shared in the chat are deleted when the meeting ends'
		);

		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'fileShare')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'fileShare')).toHaveAttribute('aria-checked', 'true');
		}

		await gotoMeeting(page);
		await setFeature(page, 'room-feature-e2ee', false);

		await expect(page.locator('#room-feature-files button')).toBeEnabled();
		await expect(page.locator('#room-feature-files button')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('#e2ee-restriction-files-encrypted')).toHaveCount(0);
		await expect(page.locator('#e2ee-restriction-files-deleted')).toHaveCount(0);
	});

	test('fileShare needs both chatRead and chatWrite: it is disabled while either is off, keeping its value', async ({
		page
	}) => {
		await openWizardAtMeeting(page);
		await gotoRoomAccess(page);
		await openRolePermissions(page, 'speaker');

		for (const parent of ['chatWrite', 'chatRead'] as const) {
			await setPermission(page, 'speaker', parent, false);
			await expect(permissionSwitch(page, 'speaker', 'fileShare')).toBeDisabled();
			await expect(permissionSwitch(page, 'speaker', 'fileShare')).toHaveAttribute('aria-checked', 'true');
			await expect(permissionSwitch(page, 'moderator', 'fileShare')).toBeEnabled();

			await setPermission(page, 'speaker', parent, true);
			await expect(permissionSwitch(page, 'speaker', 'fileShare')).toBeEnabled();
		}
	});

	test('files: what is chosen reaches the created room, with fileShare in both roles', async ({ page }) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-files-create');
		await gotoMeeting(page);
		await setFeature(page, 'room-feature-files', false);

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		expect((await getRoomConfig(roomId)).file.enabled).toBe(false);

		const roles = await getRoomRoles(roomId);

		expect(roles.moderator.permissions.fileShare).toBe(true);
		expect(roles.speaker.permissions.fileShare).toBe(true);
	});

	test('files: editing a room that does not share files shows the toggle off', async ({ page }) => {
		const room = await createRoom({ roomName: 'wizard-files-edit', config: { file: { enabled: false } } });
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoMeeting(page);

		await expect(page.locator('#room-feature-files button')).toBeEnabled();
		await expect(page.locator('#room-feature-files button')).toHaveAttribute('aria-checked', 'false');
	});

	test('virtual background disabled: its role permission is disabled', async ({ page }) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-virtual-background', false);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'mediaChangeVirtualBackground')).toBeDisabled();
			// Chat stays interactive.
			await expect(permissionSwitch(page, role, 'chatRead')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'chatWrite')).toBeEnabled();
			await expect(permissionSwitch(page, role, 'chatAdmin')).toBeEnabled();
		}
	});

	test('chatAdmin needs both chatRead and chatWrite: it is disabled while either is off, keeping its value', async ({
		page
	}) => {
		await openWizardAtMeeting(page);
		await gotoRoomAccess(page);
		await openRolePermissions(page, 'moderator');

		await setPermission(page, 'moderator', 'chatWrite', false);
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toBeDisabled();
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toHaveAttribute('aria-checked', 'true');

		await setPermission(page, 'moderator', 'chatWrite', true);
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toBeEnabled();

		await setPermission(page, 'moderator', 'chatRead', false);
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toBeDisabled();
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toHaveAttribute('aria-checked', 'true');

		await setPermission(page, 'moderator', 'chatRead', true);
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toBeEnabled();
		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toHaveAttribute('aria-checked', 'true');
	});

	test('dependent permissions: writing in the chat follows reading it, the virtual background follows the camera', async ({
		page
	}) => {
		await openWizardAtMeeting(page);
		await gotoRoomAccess(page);
		await openRolePermissions(page, 'speaker');

		for (const [dependent, parent] of [
			['chatWrite', 'chatRead'],
			['mediaChangeVirtualBackground', 'mediaPublishVideo']
		] as const) {
			await setPermission(page, 'speaker', parent, false);
			await expect(permissionSwitch(page, 'speaker', dependent)).toBeDisabled();
			await expect(permissionSwitch(page, 'speaker', dependent)).toHaveAttribute('aria-checked', 'true');
			await expect(permissionSwitch(page, 'moderator', dependent)).toBeEnabled();

			await setPermission(page, 'speaker', parent, true);
			await expect(permissionSwitch(page, 'speaker', dependent)).toBeEnabled();
			await expect(permissionSwitch(page, 'speaker', dependent)).toHaveAttribute('aria-checked', 'true');
		}
	});

	test('recording split: the five recording permission switches are present and interactive', async ({ page }) => {
		// The old canRetrieveRecordings checkbox became three (list / play / download); this pins the
		// full five-switch group so a permission dropped from PERMISSION_GROUPS loses its checkbox
		// loudly here instead of silently in production.
		const RECORDING_PERMISSION_KEYS = [
			'recordingControl',
			'recordingList',
			'recordingPlay',
			'recordingDownload',
			'recordingDelete'
		] as const;

		await openWizardAtMeeting(page);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			for (const key of RECORDING_PERMISSION_KEYS) {
				await expect(permissionSwitch(page, role, key)).toBeEnabled();
			}
		}
	});

	test('encryption turns live captions off with a warning, and turning it off restores them', async ({ page }) => {
		await openWizardAtMeeting(page);
		const captions = page.locator('#room-feature-captions button');
		const e2eeRestrictions = page
			.locator('.feature-row-wrapper', { has: page.locator('#room-feature-e2ee') })
			.locator('.restrictions-list');
		await expect(captions).toHaveAttribute('aria-checked', 'true');

		await setFeature(page, 'room-feature-e2ee', true);

		await expect(captions).toHaveAttribute('aria-checked', 'false');
		await expect(captions).toBeDisabled();
		await expect(e2eeRestrictions).toContainText(
			'Recording, live captions and chat saving are unavailable while encryption is enabled.'
		);
		await expect(page.locator('#captions-e2ee-warning')).toContainText(
			'Live captions are unavailable while end-to-end encryption is enabled.'
		);

		await setFeature(page, 'room-feature-e2ee', false);

		await expect(captions).toHaveAttribute('aria-checked', 'true');
		await expect(captions).toBeEnabled();
		await expect(page.locator('#captions-e2ee-warning')).toHaveCount(0);
	});

	// ── Saving the room's chat ──────────────────────────────────────────────────

	const chatPersist = (page: Page) => page.locator('#room-feature-chat-persist button');

	const expectChatPersist = async (page: Page, state: { enabled: boolean; on: boolean }): Promise<void> => {
		if (state.enabled) {
			await expect(chatPersist(page)).toBeEnabled();
		} else {
			await expect(chatPersist(page)).toBeDisabled();
		}

		await expect(chatPersist(page)).toHaveAttribute('aria-checked', String(state.on));
	};

	test('chat saving: a new room saves its chat by default', async ({ page }) => {
		await openWizardAtMeeting(page);

		await expectChatPersist(page, { enabled: true, on: true });
	});

	test('chat saving: turning chat off disables the toggle and keeps it on, turning chat on enables it again', async ({
		page
	}) => {
		await openWizardAtMeeting(page);

		await setFeature(page, 'room-feature-chat', false);
		await expectChatPersist(page, { enabled: false, on: true });

		await setFeature(page, 'room-feature-chat', true);
		await expectChatPersist(page, { enabled: true, on: true });
	});

	test('chat saving: encryption disables the toggle, turns it off and lists that messages are not saved', async ({
		page
	}) => {
		await openWizardAtMeeting(page);

		await setFeature(page, 'room-feature-e2ee', true);

		await expectChatPersist(page, { enabled: false, on: false });
		await expect(page.locator('#e2ee-restriction-features')).toContainText(
			'Recording, live captions and chat saving are unavailable while encryption is enabled.'
		);
	});

	test('chat saving: turning encryption off again restores the toggle', async ({ page }) => {
		await openWizardAtMeeting(page);

		await setFeature(page, 'room-feature-e2ee', true);
		await setFeature(page, 'room-feature-e2ee', false);

		await expectChatPersist(page, { enabled: true, on: true });
	});

	test('chat saving: allowing recording turns encryption off and restores the toggle, disallowing it turns encryption back on', async ({
		page
	}) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-e2ee', true);

		await gotoStep(page, 2);
		await setFeature(page, 'recording-enabled', true);
		await gotoMeeting(page);

		await expect(page.locator('#room-feature-e2ee button')).toHaveAttribute('aria-checked', 'false');
		await expectChatPersist(page, { enabled: true, on: true });

		await gotoStep(page, 2);
		await setFeature(page, 'recording-enabled', false);
		await gotoMeeting(page);

		await expect(page.locator('#room-feature-e2ee button')).toHaveAttribute('aria-checked', 'true');
		await expectChatPersist(page, { enabled: false, on: false });
	});

	test('chat saving: editing a room that does not save its chat shows the toggle off', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-chat-persist-edit',
			config: { chat: { enabled: true, persist: false } }
		});
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoMeeting(page);

		await expectChatPersist(page, { enabled: true, on: false });
	});

	// ── What people who join the meeting see ────────────────────────────────────

	const historyAnswer = (page: Page, history: MeetChatHistory) =>
		page.locator(`#room-feature-chat-history input[type="radio"][value="${history}"]`);

	const expectChatHistory = async (
		page: Page,
		state: { answer: MeetChatHistory; enabled: boolean }
	): Promise<void> => {
		for (const history of Object.values(MeetChatHistory)) {
			const radio = historyAnswer(page, history);

			if (history === state.answer) {
				await expect(radio).toBeChecked();
			} else {
				await expect(radio).not.toBeChecked();
			}

			if (state.enabled) {
				await expect(radio).toBeEnabled();
			} else {
				await expect(radio).toBeDisabled();
			}
		}
	};

	test('chat history: a new room answers messages from the current meeting', async ({ page }) => {
		await openWizardAtMeeting(page);

		await expectChatHistory(page, { answer: MeetChatHistory.CURRENT_MEETING, enabled: true });
		await expect(page.locator('#room-feature-chat-history')).toContainText('People who join the meeting see');
		await expect(page.locator('#room-feature-chat-history')).toContainText('No messages from before they joined');
		await expect(page.locator('#room-feature-chat-history')).toContainText('Messages from the current meeting');
		await expect(page.locator('#room-feature-chat-history')).toContainText('Messages from all meetings');
	});

	test('chat history: turning saving off disables the question and keeps its answer', async ({ page }) => {
		await openWizardAtMeeting(page);
		await historyAnswer(page, MeetChatHistory.ALL_MEETINGS).check();

		await expect(page.locator('#chat-persist-off-note')).toHaveCount(0);

		await setFeature(page, 'room-feature-chat-persist', false);

		await expectChatHistory(page, { answer: MeetChatHistory.ALL_MEETINGS, enabled: false });
		await expect(page.locator('#chat-persist-off-note')).toContainText(
			'people who join later do not see earlier messages'
		);
		await expect(page.locator('#chat-persist-off-note')).toContainText(
			'people who reconnect miss what changed while they were away'
		);

		await setFeature(page, 'room-feature-chat-persist', true);

		await expectChatHistory(page, { answer: MeetChatHistory.ALL_MEETINGS, enabled: true });
		await expect(page.locator('#chat-persist-off-note')).toHaveCount(0);
	});

	test('chat history: editing a room shows its saved answer, disabled while the room does not save its chat', async ({
		page
	}) => {
		const room = await createRoom({
			roomName: 'wizard-chat-history-edit',
			config: { chat: { enabled: true, persist: false, history: MeetChatHistory.ALL_MEETINGS } }
		});
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoMeeting(page);

		await expectChatPersist(page, { enabled: true, on: false });
		await expectChatHistory(page, { answer: MeetChatHistory.ALL_MEETINGS, enabled: false });
	});

	test('chat history: the answer chosen reaches the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-chat-history-create');
		await gotoMeeting(page);
		await historyAnswer(page, MeetChatHistory.NONE).check();

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		expect((await getRoomConfig(roomId)).chat.history).toBe(MeetChatHistory.NONE);
	});

	test('re-enabling a feature restores its role permissions', async ({ page }) => {
		await openWizardAtMeeting(page);
		await setFeature(page, 'room-feature-chat', false);

		await gotoRoomAccess(page);
		await expect(permissionSwitch(page, 'moderator', 'chatWrite')).toBeDisabled();
		await expect(permissionSwitch(page, 'speaker', 'chatWrite')).toBeDisabled();

		// Back to Meeting and turn chat on.
		await gotoMeeting(page);
		await setFeature(page, 'room-feature-chat', true);

		await gotoRoomAccess(page);
		await expect(permissionSwitch(page, 'moderator', 'chatWrite')).toBeEnabled();
		await expect(permissionSwitch(page, 'speaker', 'chatWrite')).toBeEnabled();
	});

	test('every step opens at its top, wherever the previous one was scrolled to', async ({ page }) => {
		await openWizardAtMeeting(page);
		const card = page.locator('section.step-content');
		await card.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
		await expect.poll(() => card.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

		await gotoStep(page, 2);
		await expect(page.locator('#recording-enabled')).toBeVisible();

		expect(await card.evaluate((el) => el.scrollTop)).toBe(0);
	});

	// ── Role permissions round-trip (wizard -> API) ─────────────────────────────

	// `participantMute` is a permission with no deprecated `can*` spelling and `recordingControl` is
	// one with an alias, so flipping both covers each half of the dual-naming wire.
	const FLIPPED_PERMISSIONS = ['participantMute', 'recordingControl'] as const;

	test('create mode: role permissions switched off reach the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-role-create');
		await gotoRoomAccess(page);

		await openRolePermissions(page, 'moderator');

		for (const key of FLIPPED_PERMISSIONS) {
			await setPermission(page, 'moderator', key, false);
		}

		await page.locator('#wizard-finish-btn').click();

		// Creating redirects to the new room's join screen, which is where its id becomes readable.
		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		const roles = await getRoomRoles(roomId);

		for (const key of FLIPPED_PERMISSIONS) {
			expect(roles.moderator.permissions[key], key).toBe(false);
		}
	});

	test('edit mode: role permissions switched off reach the existing room', async ({ page }) => {
		const room = await createRoom({ roomName: 'wizard-role-edit' });
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoRoomAccess(page);
		await openRolePermissions(page, 'moderator');

		for (const key of FLIPPED_PERMISSIONS) {
			await setPermission(page, 'moderator', key, false);
		}

		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(`**/rooms/${room.roomId}`);

		const roles = await getRoomRoles(room.roomId);

		for (const key of FLIPPED_PERMISSIONS) {
			expect(roles.moderator.permissions[key], key).toBe(false);
		}
	});

	// ── Initial media state round-trip (wizard -> API) ──────────────────────────

	test('create mode: initial media toggled off reaches the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-initial-media-create');
		await gotoMeeting(page);

		await setFeature(page, 'room-feature-initial-audio', false);
		await setFeature(page, 'room-feature-initial-video', false);

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		const config = await getRoomConfig(roomId);

		expect(config.initialAudioActive).toBe(false);
		expect(config.initialVideoActive).toBe(false);
	});

	test('edit mode: the stored initial media state prefills the toggles and can be flipped back', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-initial-media-edit',
			config: { initialAudioActive: false, initialVideoActive: false }
		});
		createdRoomIds.push(room.roomId);

		// An edited room opens on the Meeting step.
		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });

		await expect(page.locator('#room-feature-initial-audio button')).toHaveAttribute('aria-checked', 'false');
		await expect(page.locator('#room-feature-initial-video button')).toHaveAttribute('aria-checked', 'false');

		await setFeature(page, 'room-feature-initial-audio', true);
		await setFeature(page, 'room-feature-initial-video', true);

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(`**/rooms/${room.roomId}`);

		const config = await getRoomConfig(room.roomId);

		expect(config.initialAudioActive).toBe(true);
		expect(config.initialVideoActive).toBe(true);
	});

	// ── Locked room round-trip (wizard -> API) ─────────────────────────────────

	test('create mode: the locked room and its message reach the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-locked-room-create');
		await gotoRoomAccess(page);

		await setFeature(page, 'room-access-locked-room', true);
		await page.locator('#room-locked-message').fill('The host will let you in');
		await page.locator('#wizard-finish-btn').click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		const { lock } = await getRoomAccess(roomId);

		expect(lock).toEqual({ enabled: true, message: 'The host will let you in' });
	});

	test('edit mode: a cleared locked room message is removed from the room', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-locked-room-edit',
			access: { lock: { enabled: true, message: 'Welcome' } }
		});
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoRoomAccess(page);

		await expect(page.locator('#room-access-locked-room button')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('#room-locked-message')).toHaveValue('Welcome');

		await page.locator('#room-locked-message').fill('');
		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(`**/rooms/${room.roomId}`);

		const { lock } = await getRoomAccess(room.roomId);

		expect(lock).toEqual({ enabled: true });
	});

	// ── Recording round-trip (wizard -> API) ────────────────────────────────────

	test('create mode: the recording trigger and layout reach the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-recording-create');
		await gotoStep(page, 2);

		// Trigger and layout are sections of the Recording step; their options keep a fixed order.
		await page.locator('#recording-trigger-section mat-select').click();
		await page.locator('mat-option').nth(3).click(); // A moderator joins
		await page.locator('#recording-layout-section .layout-tile').nth(1).click(); // Speaker

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		const { recording } = await getRoomConfig(roomId);

		expect(recording.autoStart).toBe(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS);
		expect(recording.layout).toBe(MeetRecordingLayout.SPEAKER);
	});

	// ── Live broadcast round-trip (wizard -> API) ───────────────────────────────

	/** Moves to the "Broadcast" step, the fourth one. */
	const gotoBroadcast = async (page: Page): Promise<void> => {
		await gotoStep(page, 3);
		await expect(page.locator('#broadcast-enabled')).toBeVisible();
	};

	/** Adds a destination on the Broadcast step through its inline editor. */
	const addBroadcastDestination = async (page: Page, name: string, url: string): Promise<void> => {
		await page.locator('#broadcast-add-destination-btn').click();
		await page.locator('#broadcast-destination-name').fill(name);
		await page.locator('#broadcast-destination-url').fill(url);
		await page.locator('#broadcast-destination-save-btn').click();
	};

	test('broadcast: its two role permissions follow the feature', async ({ page }) => {
		await openAdvancedWizard(page);
		await gotoRoomAccess(page);

		// A new room starts without live broadcast, which takes its role permissions with it.
		for (const role of ROLES) {
			await expect(permissionSwitch(page, role, 'broadcastControl')).toBeDisabled();
			await expect(permissionSwitch(page, role, 'broadcastEdit')).toBeDisabled();
		}

		await gotoBroadcast(page);
		await setFeature(page, 'broadcast-enabled', true);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			await expect(page.locator(`[id^="${role}-permission-broadcast"]`)).toHaveCount(2);
			await expect(permissionSwitch(page, role, 'broadcastControl')).toBeEnabled();
		}

		// Adding a destination needs going live, which the speaker lacks by default.
		await expect(permissionSwitch(page, 'moderator', 'broadcastEdit')).toBeEnabled();
		await expect(permissionSwitch(page, 'speaker', 'broadcastEdit')).toBeDisabled();
	});

	test('create mode: the broadcast destinations and layout reach the created room, the stream keys hidden', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-broadcast-create');
		await gotoBroadcast(page);

		await setFeature(page, 'broadcast-enabled', true);
		await addBroadcastDestination(page, 'YouTube', 'rtmp://a.rtmp.youtube.com/live2/abcd-1234');
		await expect(page.locator('#broadcast-destination-0')).toContainText('YouTube');
		await page.locator('#broadcast-layout-section .layout-tile').nth(1).click(); // Speaker

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		const { broadcast } = await getRoomConfig(roomId);

		expect(broadcast.enabled).toBe(true);
		expect(broadcast.layout).toBe(MeetRecordingLayout.SPEAKER);
		expect(broadcast.destinations).toEqual([
			expect.objectContaining({ name: 'YouTube', url: 'rtmp://a.rtmp.youtube.com/live2/********' })
		]);
	});

	test('edit mode: the stored destinations prefill the step with their keys hidden, and a rename keeps the destination', async ({
		page
	}) => {
		const room = await createRoom({
			roomName: 'wizard-broadcast-edit',
			config: {
				broadcast: {
					enabled: true,
					destinations: [{ name: 'Twitch', url: 'rtmp://live.twitch.tv/app/live_secret' }]
				}
			}
		});
		createdRoomIds.push(room.roomId);
		const [stored] = (await getRoomConfig(room.roomId)).broadcast.destinations;

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoBroadcast(page);

		await expect(page.locator('#broadcast-destination-0')).toContainText('rtmp://live.twitch.tv/app/********');
		await page.locator('#broadcast-destination-0 button').first().click();
		await page.locator('#broadcast-destination-name').fill('Twitch main');
		await page.locator('#broadcast-destination-save-btn').click();

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(`**/rooms/${room.roomId}`);

		const { broadcast } = await getRoomConfig(room.roomId);

		expect(broadcast.destinations).toEqual([
			{ id: stored.id, name: 'Twitch main', url: 'rtmp://live.twitch.tv/app/********' }
		]);
	});

	test('edit mode: the editor keeps the destination it was opened on while other rows are removed', async ({
		page
	}) => {
		const room = await createRoom({
			roomName: 'wizard-broadcast-remove-while-editing',
			config: {
				broadcast: {
					enabled: true,
					destinations: [
						{ name: 'Alpha', url: 'rtmp://a.rtmp.youtube.com/live2/alpha-key' },
						{ name: 'Bravo', url: 'rtmp://a.rtmp.youtube.com/live2/bravo-key' },
						{ name: 'Charlie', url: 'rtmp://live.twitch.tv/app/charlie_key' },
						{ name: 'Delta', url: 'rtmp://live.twitch.tv/app/delta_key' }
					]
				}
			}
		});
		createdRoomIds.push(room.roomId);
		const [, , charlie, delta] = (await getRoomConfig(room.roomId)).broadcast.destinations;
		const row = (name: string) => page.locator('.destination-row', { hasText: name });
		const editor = page.locator('#broadcast-destination-editor');

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoBroadcast(page);

		await row('Charlie').locator('button').first().click();
		await page.locator('#broadcast-destination-name').fill('Charlie main');
		await row('Alpha').locator('button').nth(1).click();
		await page.locator('#broadcast-destination-save-btn').click();

		await row('Delta').locator('button').first().click();
		await row('Bravo').locator('button').nth(1).click();
		await expect(editor).toBeVisible();
		await expect(page.locator('#broadcast-destination-name')).toHaveValue('Delta');
		await page.locator('#broadcast-destination-save-btn').click();
		await expect(editor).toBeHidden();
		await expect(page.locator('#broadcast-add-destination-btn')).toBeVisible();

		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(`**/rooms/${room.roomId}`);

		expect((await getRoomConfig(room.roomId)).broadcast.destinations).toEqual([
			{ ...charlie, name: 'Charlie main' },
			delta
		]);
	});

	// ── Edit and creation guards, read-only properties, queued members ──────────

	test('edit mode: the room name and the auto-deletion settings are read-only', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-read-only',
			autoDeletionDate: Date.now() + 2 * 60 * 60 * 1000
		});
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await gotoStep(page, 0);

		await expect(page.locator('input[formcontrolname="roomName"]')).toHaveValue('wizard-read-only');
		await expect(page.locator('input[formcontrolname="roomName"]')).toBeDisabled();
		await expect(page.locator('input[formcontrolname="autoDeletionDate"]')).toBeDisabled();
		await expect(page.locator('.clear-date-button')).toBeDisabled();
	});

	test('the edit URL of a room with a meeting redirects to the Rooms page', async ({ page, browser }) => {
		const room = await createRoom({ roomName: 'wizard-edit-in-meeting' });
		createdRoomIds.push(room.roomId);
		const meeting = await startMeeting(browser, room);

		try {
			await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });

			await expect(page).toHaveURL(/\/rooms$/, { timeout: 20_000 });
			await expect(page.locator('ov-rooms-lists')).toBeVisible({ timeout: 20_000 });
		} finally {
			await meeting.end();
		}
	});

	test('the edit URL of a room the user does not own redirects to the Rooms page', async ({ browser }) => {
		const { user: manager } = await createReadyUser('Wizard manager', MeetUserRole.ROOM_MANAGER);
		createdUserIds.push(manager.userId);
		const room = await createRoom({ roomName: 'wizard-edit-not-owner' });
		createdRoomIds.push(room.roomId);
		await createRoomMember(room.roomId, { userId: manager.userId, baseRole: MeetRoomMemberRole.MODERATOR });

		await asUser(browser, manager, async (page) => {
			await gotoRoomDetail(page, room.roomId);
			await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });

			await expect(page).toHaveURL(/\/rooms$/, { timeout: 20_000 });
			await expect(page.locator('ov-rooms-lists')).toBeVisible({ timeout: 20_000 });
		});
	});

	test('create mode: the members queued in the Room Access step are added once the room is created', async ({
		page
	}) => {
		const { user: member } = await createReadyUser('Queued member', MeetUserRole.ROOM_MEMBER);
		createdUserIds.push(member.userId);
		const dialog = page.locator('mat-dialog-container');
		await openAdvancedWizard(page);
		await page.locator('input[formcontrolname="roomName"]').fill('wizard-queued-members');
		await gotoRoomAccess(page);

		await page.getByRole('button', { name: 'Add Member' }).click();
		await dialog.getByRole('radio', { name: 'Identified Guest' }).click();
		await dialog.locator('input[formcontrolname="memberName"]').fill('Queued guest');
		await dialog.locator('.submit-button').click();
		await expect(dialog).toHaveCount(0);

		await page.getByRole('button', { name: 'Add Member' }).click();
		await dialog.locator('input[formcontrolname="userId"]').fill(member.userId);
		await page.getByRole('option', { name: new RegExp(member.userId) }).click();
		await dialog.locator('.submit-button').click();
		await expect(dialog).toHaveCount(0);
		await expect(page.locator('.pending-member-row')).toHaveCount(2);

		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		expect((await getRoomMembers(roomId)).map(({ name }) => name).sort()).toEqual(
			['Queued guest', member.name].sort()
		);
		await page.goto(`${MEET_BASE_URL}/rooms/${roomId}?tab=members`, { waitUntil: 'domcontentloaded' });
		await expect(page.locator('ov-room-members-list')).toContainText('Queued guest', { timeout: 20_000 });
		await expect(page.locator('ov-room-members-list')).toContainText(member.name);
	});
});
