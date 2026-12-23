import {
	MeetChatHistory,
	MeetRecordingAudioCodec,
	MeetRecordingAutoStartMode,
	MeetRecordingEncodingOptions,
	MeetRecordingEncodingPreset,
	MeetRecordingLayout,
	MeetRecordingVideoCodec,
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
	getRoom,
	getRoomAccess,
	getRoomConfig,
	getRoomMembers,
	getRoomRoles,
	MEET_BASE_URL
} from '../helpers/meet-api.helper';

type StepId = 'meeting' | 'recording' | 'broadcast' | 'roomAccess';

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
 * The wizard's step order is Meeting -> Recording -> Broadcast -> Room Access, so these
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
	 * Clicks a step of the step overview. Choosing it there instead of walking "next" avoids racing the
	 * navigation bar, which is re-rendered on every step change.
	 */
	const gotoStep = async (page: Page, stepId: StepId): Promise<void> => {
		const narrow = page.viewportSize()!.width < 1200;

		if (narrow) await page.locator('#wizard-steps-header').click();

		await page.locator(`#wizard-step-${stepId}`).click();

		if (narrow) await expect(page.locator('.ov-wizard-steps-sheet')).toHaveCount(0);
	};

	/** Opens the create wizard in advanced (multi-step) mode, which starts on the "Meeting" step. */
	const openAdvancedWizard = async (page: Page): Promise<void> => {
		await page.goto(`${MEET_BASE_URL}/rooms/new`, { waitUntil: 'domcontentloaded' });
		await page.locator('#wizard-advanced-mode-btn').click();
		await expect(page.locator('#room-feature-chat')).toBeVisible();
	};

	/** Names the room in the wizard header and keeps the name. */
	const setRoomName = async (page: Page, name: string): Promise<void> => {
		const input = page.locator('#wizard-room-name-input');

		await input.fill(name);
		await input.press('Enter');
	};

	/** Moves to the "Meeting" step. */
	const gotoMeeting = async (page: Page): Promise<void> => {
		await gotoStep(page, 'meeting');
		await expect(page.locator('#room-feature-chat')).toBeVisible();
	};

	/** The console content area, which scrolls the wizard as a page. */
	const mainContent = (page: Page) => page.locator('mat-sidenav-content#main-content');

	const pageScrollTop = (page: Page): Promise<number> => mainContent(page).evaluate((el) => el.scrollTop);

	const scrollPageToEnd = (page: Page): Promise<void> =>
		mainContent(page).evaluate((el) => el.scrollTo({ top: el.scrollHeight }));

	/** Moves to the "Room Access" step, the last one, where the create/update button lives. */
	const gotoRoomAccess = async (page: Page): Promise<void> => {
		await gotoStep(page, 'roomAccess');
		await expect(page.locator('#wizard-finish-btn')).toBeVisible();
		// The role-permission toggles live in (collapsed) expansion panels, so they are attached but
		// not visible — waiting for one confirms the Room Access step has rendered.
		await expect(page.locator('#moderator-permission-meetingJoin')).toBeAttached();
	};

	/** Returns the role-permission toggle switch for the given role and permission key. */
	const permissionSwitch = (page: Page, role: (typeof ROLES)[number], key: string) =>
		page.locator(`#${role}-permission-${key} button`);

	/** Opens the permission editor of a role, so its permission switches go from attached to clickable. */
	const openRolePermissions = async (page: Page, role: (typeof ROLES)[number]): Promise<void> => {
		await page.locator(`#${role}-customize-btn`).click();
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
		await gotoRoomAccess(page);

		await expect(permissionSwitch(page, 'moderator', 'chatAdmin')).toHaveAttribute('aria-checked', 'true');
		await expect(permissionSwitch(page, 'speaker', 'chatAdmin')).toHaveAttribute('aria-checked', 'false');
	});

	test('chatAdmin sits in the Chat group right after chatWrite, labelled as deleting others messages', async ({
		page
	}) => {
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);

		await expect(page.locator('#room-feature-files')).toContainText('Share files');
		await expect(page.locator('#room-feature-files button')).toHaveAttribute('aria-checked', 'true');
		await expect(page.locator('#room-feature-files button')).toBeEnabled();
		await expect(page.locator('#files-e2ee-warning')).toHaveCount(0);
	});

	test('files turned off: fileShare is disabled for both roles and keeps its value', async ({ page }) => {
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);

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
		await openAdvancedWizard(page);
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
		await setRoomName(page, 'wizard-files-create');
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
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

		await openAdvancedWizard(page);
		await gotoRoomAccess(page);

		for (const role of ROLES) {
			for (const key of RECORDING_PERMISSION_KEYS) {
				await expect(permissionSwitch(page, role, key)).toBeEnabled();
			}
		}
	});

	test('encryption turns live captions off with a warning, and turning it off restores them', async ({ page }) => {
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);

		await expectChatPersist(page, { enabled: true, on: true });
	});

	test('chat saving: turning chat off disables the toggle and keeps it on, turning chat on enables it again', async ({
		page
	}) => {
		await openAdvancedWizard(page);

		await setFeature(page, 'room-feature-chat', false);
		await expectChatPersist(page, { enabled: false, on: true });

		await setFeature(page, 'room-feature-chat', true);
		await expectChatPersist(page, { enabled: true, on: true });
	});

	test('chat saving: encryption disables the toggle, turns it off and lists that messages are not saved', async ({
		page
	}) => {
		await openAdvancedWizard(page);

		await setFeature(page, 'room-feature-e2ee', true);

		await expectChatPersist(page, { enabled: false, on: false });
		await expect(page.locator('#e2ee-restriction-features')).toContainText(
			'Recording, live captions and chat saving are unavailable while encryption is enabled.'
		);
	});

	test('chat saving: turning encryption off again restores the toggle', async ({ page }) => {
		await openAdvancedWizard(page);

		await setFeature(page, 'room-feature-e2ee', true);
		await setFeature(page, 'room-feature-e2ee', false);

		await expectChatPersist(page, { enabled: true, on: true });
	});

	test('chat saving: allowing recording turns encryption off and restores the toggle, disallowing it turns encryption back on', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await setFeature(page, 'room-feature-e2ee', true);

		await gotoStep(page, 'recording');
		await setFeature(page, 'recording-enabled', true);
		await gotoMeeting(page);

		await expect(page.locator('#room-feature-e2ee button')).toHaveAttribute('aria-checked', 'false');
		await expectChatPersist(page, { enabled: true, on: true });

		await gotoStep(page, 'recording');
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
		await openAdvancedWizard(page);

		await expectChatHistory(page, { answer: MeetChatHistory.CURRENT_MEETING, enabled: true });
		await expect(page.locator('#room-feature-chat-history')).toContainText('People who join the meeting see');
		await expect(page.locator('#room-feature-chat-history')).toContainText('No messages from before they joined');
		await expect(page.locator('#room-feature-chat-history')).toContainText('Messages from the current meeting');
		await expect(page.locator('#room-feature-chat-history')).toContainText('Messages from all meetings');
	});

	test('chat history: turning saving off disables the question and keeps its answer', async ({ page }) => {
		await openAdvancedWizard(page);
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
		await setRoomName(page, 'wizard-chat-history-create');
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
		await openAdvancedWizard(page);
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
		await openAdvancedWizard(page);
		await scrollPageToEnd(page);
		await expect.poll(() => pageScrollTop(page)).toBeGreaterThan(0);

		await gotoStep(page, 'recording');
		await expect(page.locator('#recording-enabled')).toBeVisible();

		expect(await pageScrollTop(page)).toBe(0);
	});

	// ── Step overview ───────────────────────────────────────────────────────────

	const step = (page: Page, stepId: StepId) => page.locator(`#wizard-step-${stepId}`);

	/** Sets the participant and duration limits of the Meeting step, which is the open one. */
	const setLimits = async (page: Page, limits: { participants?: string; minutes?: string }): Promise<void> => {
		if (limits.participants !== undefined) {
			await page.locator('#room-feature-max-participants input').fill(limits.participants);
		}

		if (limits.minutes !== undefined) {
			await page.locator('#room-feature-max-duration input').fill(limits.minutes);
		}
	};

	test('the overview summarizes each step of a new room', async ({ page }) => {
		await openAdvancedWizard(page);

		await expect(step(page, 'meeting')).toContainText('No participant limit · No time limit');
		await expect(step(page, 'recording')).toContainText('On · Manually · Grid Layout');
		await expect(step(page, 'broadcast')).toContainText('Off');
		await expect(step(page, 'roomAccess')).toContainText('Moderator and speaker links');
		await expect(page.locator('.step-item.warning')).toHaveCount(0);
	});

	test('the overview follows the form: the meeting limits are in the summary of the Meeting step', async ({
		page
	}) => {
		await openAdvancedWizard(page);

		await setLimits(page, { participants: '10', minutes: '60' });

		await expect(step(page, 'meeting')).toContainText('Up to 10 people · 60 min');
	});

	test('the overview says that the room is locked and which anonymous links it has', async ({ page }) => {
		await openAdvancedWizard(page);
		await gotoRoomAccess(page);

		await setFeature(page, 'room-access-locked-room', true);
		await page.locator('mat-slide-toggle[formcontrolname="anonymousModeratorEnabled"] button').click();

		await expect(step(page, 'roomAccess')).toContainText('Locked · Speaker link');
	});

	test('an unreachable recording trigger replaces the summaries of the Meeting and Recording steps', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await setLimits(page, { participants: '1' });
		await gotoStep(page, 'recording');
		await page.locator(`#recording-trigger-${MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS}`).click();

		for (const stepId of ['meeting', 'recording'] as const) {
			await expect(step(page, stepId)).toHaveClass(/warning/);
			await expect(step(page, stepId).locator('.step-dot mat-icon')).toHaveText('warning');
			await expect(step(page, stepId).locator('.step-summary')).toHaveText('Trigger unreachable');
		}
	});

	test('the overview asks for a destination while live broadcast is allowed without one', async ({ page }) => {
		await openAdvancedWizard(page);
		await gotoBroadcast(page);

		await setFeature(page, 'broadcast-enabled', true);

		await expect(step(page, 'broadcast')).toHaveClass(/warning/);
		await expect(step(page, 'broadcast').locator('.step-summary')).toHaveText('Add a destination');
	});

	test('the overview flags invalid fields, and names an unreachable trigger before them', async ({ page }) => {
		await openAdvancedWizard(page);

		await setLimits(page, { participants: '31' });

		await expect(step(page, 'meeting')).toHaveClass(/warning/);
		await expect(step(page, 'meeting').locator('.step-summary')).toHaveText('Invalid fields');

		await setLimits(page, { participants: '1' });
		await gotoStep(page, 'recording');
		await page.locator(`#recording-trigger-${MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS}`).click();
		await gotoMeeting(page);
		await setLimits(page, { participants: '31' });

		await expect(step(page, 'meeting').locator('.step-summary')).toHaveText('Trigger unreachable');
	});

	const blockReason = (page: Page) => page.locator('#wizard-block-reason');

	const currentStepIs = (page: Page, stepId: StepId) =>
		expect(page.locator('.wizard-step .step-title')).toHaveText(
			{
				meeting: 'Meeting',
				recording: 'Recording',
				broadcast: 'Live broadcast',
				roomAccess: 'Room Access'
			}[stepId]
		);

	test('Blocked action names its reason, and following it opens the step with the focus on the fix', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await gotoBroadcast(page);
		await setFeature(page, 'broadcast-enabled', true);
		await gotoRoomAccess(page);

		await expect(page.locator('#wizard-finish-btn')).toBeDisabled();
		await expect(blockReason(page)).toContainText('Live broadcast needs a destination. Add one');
		await expect(page.locator('#wizard-finish-btn')).toHaveAttribute('aria-describedby', 'wizard-block-reason');
		const bar = (await page.locator('.wizard-actions').boundingBox())!;
		const reason = (await blockReason(page).boundingBox())!;
		const finish = (await page.locator('#wizard-finish-btn').boundingBox())!;
		expect(bar.height).toBe(60);
		expect(reason.x + reason.width).toBeLessThanOrEqual(finish.x);

		await blockReason(page).click();

		await expect(step(page, 'broadcast')).toHaveAttribute('aria-current', 'step');
		await expect(page.locator('#broadcast-add-destination-btn')).toBeFocused();
		await expect(page.locator('#broadcast-add-destination-btn')).toBeInViewport();
		expect(
			await page.locator('#broadcast-destinations-section').evaluate((el) => el.getAnimations().length)
		).toBeGreaterThan(0);
		await expect(blockReason(page).locator('.blocked-text')).toHaveText('Add a destination above');
		await expect(blockReason(page).locator('xpath=self::button')).toHaveCount(0);
		await expect(page.locator('#wizard-quick-create-btn')).toHaveAttribute(
			'aria-describedby',
			'wizard-block-reason'
		);

		await addBroadcastDestination(page, 'YouTube', 'rtmp://a.rtmp.youtube.com/live2/abcd-1234');

		await expect(page.locator('#wizard-block-reason')).toHaveCount(0);
		await expect(page.locator('#wizard-quick-create-btn')).toBeEnabled();
	});

	test('Blocked action: invalid fields name their step and the link focuses the first invalid field', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await setLimits(page, { participants: '31' });
		await gotoStep(page, 'recording');

		await expect(blockReason(page)).toContainText('Meeting has invalid fields. Fix them');

		await blockReason(page).click();

		await currentStepIs(page, 'meeting');
		await expect(page.locator('#room-feature-max-participants input')).toBeFocused();
		await expect(blockReason(page).locator('.blocked-text')).toHaveText('Fix the invalid fields above');
	});

	test('Blocked action: an unreachable trigger sends the link to the trigger options of the Recording step', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await setLimits(page, { participants: '1' });
		await gotoStep(page, 'recording');
		await page.locator(`#recording-trigger-${MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS}`).click();
		await gotoMeeting(page);

		await expect(blockReason(page)).toContainText('The recording trigger can never start. Review it');

		await blockReason(page).click();

		await currentStepIs(page, 'recording');
		await expect(
			page.locator(`#recording-trigger-${MeetRecordingAutoStartMode.WHEN_SECOND_PARTICIPANT_JOINS} input`)
		).toBeFocused();
		await expect(blockReason(page).locator('.blocked-text')).toHaveText('Review the trigger above');
	});

	test('on a phone the reason is a strip across the bar above the buttons, and the progress bar marks the step', async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openAdvancedWizard(page);
		await setLimits(page, { participants: '31' });

		await gotoStep(page, 'recording');
		await expect(blockReason(page)).toContainText('Meeting has invalid fields. Fix them');
		const bar = (await page.locator('.wizard-actions').boundingBox())!;
		const strip = (await blockReason(page).boundingBox())!;
		const saveAndFinish = (await page.locator('#wizard-quick-create-btn').boundingBox())!;
		expect(strip.width).toBe(bar.width);
		expect(strip.y + strip.height).toBeLessThanOrEqual(saveAndFinish.y);
		await expect(page.locator('#wizard-steps-header .steps-bar-segment').first()).toHaveClass(/warning/);
		await expect(page.locator('#wizard-steps-header .steps-bar-segment').nth(1)).not.toHaveClass(/warning/);

		await blockReason(page).click();

		await expect(page.locator('#room-feature-max-participants input')).toBeFocused();
	});

	test('the actions stay in view on a long step, and the next step opens at its top', async ({ page }) => {
		await openAdvancedWizard(page);
		await scrollPageToEnd(page);
		await expect.poll(() => pageScrollTop(page)).toBeGreaterThan(0);

		await expect(page.locator('#wizard-next-btn')).toBeInViewport();

		await page.locator('#wizard-next-btn').click();
		await expect(page.locator('#recording-enabled')).toBeVisible();

		expect(await pageScrollTop(page)).toBe(0);
		await expect(page.locator('#wizard-previous-btn')).toBeInViewport();
		await expect(page.locator('#wizard-next-btn')).toBeInViewport();
	});

	test('the step is drawn on the page, not in a card, under no "Step N of M" eyebrow', async ({ page }) => {
		await openAdvancedWizard(page);

		await expect(page.locator('.step-content.ov-surface')).toHaveCount(0);
		await expect(page.locator('.wizard-step')).not.toContainText(/Step \d of \d/);
		await expect(page.locator('.wizard-step .step-title')).toHaveText('Meeting');
	});

	test('the header keeps the breadcrumb, the title with the room name and the room settings at the top, and shrinks to one line as the page scrolls', async ({
		page
	}) => {
		const room = await createRoom({ roomName: 'wizard-condensed-header' });
		createdRoomIds.push(room.roomId);
		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		const header = page.locator('.wizard-header');
		const scrollArea = page.locator('mat-sidenav-content#main-content');
		const headerHeight = async () => (await header.boundingBox())!.height;
		await page.locator('#wizard-step-recording').click();
		await expect(page.locator('#recording-trigger-section')).toBeVisible();
		await expect(page.locator('.wizard-title')).toContainText('Edit room');
		await expect(page.locator('.wizard-room-name')).toContainText('wizard-condensed-header');
		await expect(page.locator('.wizard-breadcrumb')).toContainText('Rooms');
		await expect(page.locator('.wizard-breadcrumb')).toContainText('wizard-condensed-header');
		await expect(page.locator('.wizard-settings')).toBeVisible();
		await expect(page.locator('.wizard-subtitle')).toHaveCount(0);
		expect(await headerHeight()).toBe(96);

		await scrollArea.evaluate((el) => el.scrollTo({ top: 40 }));

		await expect.poll(headerHeight).toBeLessThan(96);
		expect(await headerHeight()).toBeGreaterThan(56);

		await scrollPageToEnd(page);
		await expect.poll(() => pageScrollTop(page)).toBeGreaterThan(80);

		await expect.poll(headerHeight).toBe(56);
		await expect(page.locator('.wizard-room-name')).toContainText('wizard-condensed-header');
		await expect(page.locator('.wizard-settings')).toBeHidden();
		await expect(page.locator('.wizard-breadcrumb')).toBeHidden();
		await expect(header).toBeInViewport();
		await expect(page.locator('#wizard-cancel-btn')).toBeInViewport();

		await scrollArea.evaluate((el) => el.scrollTo({ top: 0 }));

		await expect.poll(headerHeight).toBe(96);
		await expect(page.locator('.wizard-settings')).toBeVisible();
	});

	test('the Rooms breadcrumb leads back to the rooms list', async ({ page }) => {
		await openAdvancedWizard(page);

		await page.locator('.wizard-breadcrumb .breadcrumb-link').click();

		await page.waitForURL('**/rooms');
	});

	test('create mode: Back to simple mode is in the header, and Cancel in edit mode', async ({ page }) => {
		await openAdvancedWizard(page);
		await expect(page.locator('#wizard-cancel-btn')).toHaveCount(0);
		await expect(page.locator('.wizard-actions #wizard-back-btn')).toHaveCount(0);

		await page.locator('.wizard-header #wizard-back-btn').click();

		await expect(page.locator('#wizard-advanced-mode-btn')).toBeVisible();
		await expect(page.locator('.wizard-actions')).toHaveCount(0);
	});

	test('the action bar spans the wizard, casts a shadow while content lies under it, and never hides content', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		const bar = page.locator('.wizard-actions');
		const container = page.locator('.wizard-container');

		await expect(bar).toHaveClass(/raised/);
		expect((await bar.boundingBox())!.width).toBe((await container.boundingBox())!.width);
		const barBox = (await bar.boundingBox())!;
		const navFooterTop = (await page.locator('#nav-separator').boundingBox())!.y;
		expect(barBox.height).toBe(64);
		expect(barBox.y).toBe(navFooterTop);
		const step = (await page.locator('.wizard-step').boundingBox())!;
		const content = (await page.locator('.wizard-content').boundingBox())!;
		expect(Math.round(step.x - content.x)).toBe(Math.round(content.x + content.width - (step.x + step.width)));

		await scrollPageToEnd(page);

		await expect(bar).not.toHaveClass(/raised/);
		const barTop = (await bar.boundingBox())!.y;
		const contentBottom =
			(await page.locator('.wizard-step').boundingBox())!.y +
			(await page.locator('.wizard-step').boundingBox())!.height;
		expect(contentBottom).toBeLessThanOrEqual(barTop);
		await expect(page.locator('#room-feature-virtual-background')).toBeInViewport();
	});

	test('on a tablet the steps are the progress header with the sheet, fixed at the top as the page scrolls', async ({
		page
	}) => {
		await page.setViewportSize({ width: 834, height: 1112 });
		await openAdvancedWizard(page);
		const header = page.locator('#wizard-steps-header');
		const sheet = page.locator('.ov-wizard-steps-sheet');
		await expect(header).toBeVisible();
		await expect(page.locator('.steps-nav')).toHaveCount(0);
		const barBox = (await page.locator('.wizard-actions').boundingBox())!;
		expect(barBox.height).toBe(64);
		expect(barBox.y).toBe((await page.locator('#nav-separator').boundingBox())!.y);

		await scrollPageToEnd(page);
		await expect.poll(() => pageScrollTop(page)).toBeGreaterThan(0);
		await expect(header).toBeInViewport();
		await expect(sheet).toHaveCount(0);

		await header.click();

		await expect(sheet.locator('button.step-item')).toHaveCount(4);
		await expect(sheet.locator('#wizard-step-meeting')).toContainText('No participant limit · No time limit');
		await expect(sheet.locator('#wizard-step-roomAccess')).toContainText('Moderator and speaker links');

		await sheet.locator('#wizard-step-recording').click();

		await expect(page.locator('#recording-enabled')).toBeVisible();
		await expect(header).toContainText('Step 2 of 4');
	});

	test('below 1200 px the header flags that a step has a warning, which is why Save and Finish is disabled', async ({
		page
	}) => {
		await page.setViewportSize({ width: 834, height: 1112 });
		await openAdvancedWizard(page);
		await expect(page.locator('#wizard-steps-header .steps-warning-icon')).toHaveCount(0);

		await setLimits(page, { participants: '31' });

		await expect(page.locator('#wizard-steps-header .steps-warning-icon')).toBeVisible();
		await expect(page.locator('#wizard-quick-create-btn')).toBeDisabled();
	});

	test('on a phone Previous is an icon that names itself in a tooltip', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openAdvancedWizard(page);
		await gotoStep(page, 'recording');

		await expect(page.locator('#wizard-previous-btn .button-label')).toBeHidden();
		await page.locator('#wizard-previous-btn').hover();

		await expect(page.locator('.mat-mdc-tooltip')).toHaveText('Previous');
	});

	/** Opens the auto-deletion panel of the header and sets the date to the given number of days ahead. */
	const setDeletionIn = async (page: Page, days: number): Promise<void> => {
		const date = new Date(Date.now() + days * 24 * 3_600_000);
		const label = date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });

		await page.locator('#wizard-settings-chip').click();
		await page.locator('#wizard-settings-date').click();

		if (date.getMonth() !== new Date().getMonth()) await page.locator('.mat-calendar-next-button').click();

		await page.locator(`.mat-calendar-body-cell[aria-label="${label}"]`).click();
	};

	test('Room settings in the header: the room is renamed and given an auto-deletion with its policies', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await expect(page.locator('#wizard-settings-chip')).toContainText('Auto-deletion: Never');

		await setRoomName(page, 'Product Team');
		await setDeletionIn(page, 2);
		await page.locator('.policy-option', { hasText: 'Keep the recordings' }).click();
		await expect(page.locator('#wizard-settings-done')).toBeEnabled();
		await page.locator('#wizard-settings-done').click();

		await expect(page.locator('#wizard-settings-chip')).toContainText('Deletes');
		await expect(page.locator('#wizard-settings-chip')).toBeFocused();
		await page.locator('#wizard-quick-create-btn').click();
		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		const room = await getRoom(roomId);

		expect(room.roomName).toBe('Product Team');
		expect(room.autoDeletionDate).toBeGreaterThan(Date.now() + 24 * 3_600_000);
		expect(room.autoDeletionPolicy?.withRecordings).toBe('close');
	});

	test('Room settings in the header: Escape keeps the name as it was, and an empty name becomes "Room"', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		const name = page.locator('#wizard-room-name-input');

		await name.fill('Discarded');
		await name.press('Escape');
		await expect(name).toHaveValue('Room');

		await name.fill('');
		await name.press('Enter');
		await expect(name).toHaveValue('Room');
	});

	test('Room settings in the header: Never delete clears the date, and no auto-deletion reaches the created room', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await setRoomName(page, 'wizard-cleared-deletion-date');
		await setDeletionIn(page, 2);
		await expect(page.locator('#wizard-settings-chip')).toContainText('Deletes');

		await page.locator('#wizard-settings-never').click();

		await expect(page.locator('#wizard-settings-chip')).toContainText('Auto-deletion: Never');

		await page.locator('#wizard-quick-create-btn').click();
		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		expect((await getRoom(roomId)).autoDeletionDate).toBeUndefined();
	});

	test('Room settings in the header: on a phone the panel is a bottom sheet under the title', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openAdvancedWizard(page);

		await page.locator('#wizard-settings-chip').click();

		await expect(page.locator('.ov-wizard-settings-sheet #wizard-settings-title')).toBeVisible();
		await page.locator('.ov-wizard-settings-sheet #wizard-settings-done').click();
		await expect(page.locator('.ov-wizard-settings-sheet')).toHaveCount(0);
		await expect(page.locator('#wizard-settings-chip')).toBeFocused();
	});

	test('on a phone the overview opens from the progress header, and choosing a step opens it at its top', async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openAdvancedWizard(page);
		const header = page.locator('#wizard-steps-header');
		const sheet = page.locator('.ov-wizard-steps-sheet');

		await header.click();
		await sheet.locator('#wizard-step-recording').click();
		await expect(page.locator('#recording-enabled')).toBeVisible();
		await expect(header).toContainText('Step 2 of 4');
		await expect(sheet).toHaveCount(0);

		await scrollPageToEnd(page);
		await header.click();

		await expect(sheet.locator('button.step-item')).toHaveCount(4);
		await expect(sheet.locator('#wizard-step-meeting')).toContainText('No participant limit · No time limit');
		await expect(sheet.locator('#wizard-step-broadcast')).toContainText('Off');

		await sheet.locator('#wizard-step-meeting').click();

		await expect(page.locator('#room-feature-chat')).toBeVisible();
		await expect(header).toContainText('Step 1 of 4');
		await expect(sheet).toHaveCount(0);
		expect(await pageScrollTop(page)).toBe(0);
	});

	test('on a phone Back to simple mode and Cancel are icon buttons of the header, not of the steps sheet', async ({
		page
	}) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await openAdvancedWizard(page);
		const sheet = page.locator('.ov-wizard-steps-sheet');

		await page.locator('#wizard-steps-header').click();
		await expect(sheet.locator('button:not(.step-item)')).toHaveCount(1);
		await page.locator('#wizard-steps-close-btn').click();
		await expect(sheet).toHaveCount(0);

		await expect(page.locator('#wizard-back-btn .exit-label')).toBeHidden();
		await expect(page.locator('#wizard-back-btn')).toHaveAccessibleName('Go back');
		await page.locator('#wizard-back-btn').click();

		await expect(page.locator('#wizard-advanced-mode-btn')).toBeVisible();

		const room = await createRoom({ roomName: 'wizard-header-cancel' });
		createdRoomIds.push(room.roomId);
		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await expect(page.locator('#wizard-back-btn')).toHaveCount(0);
		await page.locator('#wizard-cancel-btn').click();

		await page.waitForURL(`**/rooms/${room.roomId}`);
	});

	// ── Role permissions round-trip (wizard -> API) ─────────────────────────────

	// `participantMute` is a permission with no deprecated `can*` spelling and `recordingControl` is
	// one with an alias, so flipping both covers each half of the dual-naming wire.
	const FLIPPED_PERMISSIONS = ['participantMute', 'recordingControl'] as const;

	test('create mode: role permissions switched off reach the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await setRoomName(page, 'wizard-role-create');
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
		await setRoomName(page, 'wizard-initial-media-create');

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
		await setRoomName(page, 'wizard-locked-room-create');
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
		await setRoomName(page, 'wizard-recording-create');
		await gotoStep(page, 'recording');

		await page.locator(`#recording-trigger-${MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS}`).click();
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

	test('the recording trigger is chosen among cards that are all visible, the selected one marked', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await gotoStep(page, 'recording');
		const triggers = ['manual', ...Object.values(MeetRecordingAutoStartMode)];
		const card = (trigger: string) => page.locator(`#recording-trigger-${trigger}`);

		for (const trigger of triggers) {
			await expect(card(trigger)).toBeVisible();
		}

		await expect(page.locator('#recording-trigger-section mat-select')).toHaveCount(0);
		await expect(card('manual')).toHaveClass(/selected/);

		await card(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS).click();

		await expect(card(MeetRecordingAutoStartMode.WHEN_MODERATOR_JOINS)).toHaveClass(/selected/);
		await expect(page.locator('#recording-trigger-section .trigger-tile.selected')).toHaveCount(1);
		await expect(step(page, 'recording')).toContainText('On · A moderator joins · Grid Layout');
	});

	// ── Live broadcast round-trip (wizard -> API) ───────────────────────────────

	/** Moves to the "Broadcast" step, the fourth one. */
	const gotoBroadcast = async (page: Page): Promise<void> => {
		await gotoStep(page, 'broadcast');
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
		await setRoomName(page, 'wizard-broadcast-create');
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

	// ── Save and Finish ─────────────────────────────────────────────────────────

	const saveAndFinish = (page: Page) => page.locator('#wizard-quick-create-btn');

	test('create mode: Save and Finish creates the room from the Recording step with the defaults of the other steps', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await setRoomName(page, 'wizard-save-and-finish-create');
		await gotoStep(page, 'recording');
		await setFeature(page, 'recording-enabled', false);

		await saveAndFinish(page).click();

		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		expect((await getRoomConfig(roomId)).recording.enabled).toBe(false);

		const { anonymous, lock } = await getRoomAccess(roomId);

		expect(anonymous.moderator.enabled).toBe(true);
		expect(anonymous.speaker.enabled).toBe(true);
		expect(lock.enabled).toBe(false);
	});

	test('edit mode: Save and Finish saves the room from the Meeting step', async ({ page }) => {
		const room = await createRoom({ roomName: 'wizard-save-and-finish-edit' });
		createdRoomIds.push(room.roomId);
		expect((await getRoomConfig(room.roomId)).chat.enabled).toBe(true);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });
		await setFeature(page, 'room-feature-chat', false);

		await saveAndFinish(page).click();
		await page.waitForURL(`**/rooms/${room.roomId}`);

		expect((await getRoomConfig(room.roomId)).chat.enabled).toBe(false);
	});

	test('Save and Finish is disabled on every step while the wizard has an invalid field', async ({ page }) => {
		await openAdvancedWizard(page);
		await setLimits(page, { participants: '31' });

		for (const stepId of ['meeting', 'recording', 'broadcast', 'roomAccess'] as const) {
			await gotoStep(page, stepId);
			await expect(saveAndFinish(page)).toBeDisabled();
		}
	});

	test('Save and Finish is not offered on the last step, where Finish does the same', async ({ page }) => {
		await openAdvancedWizard(page);
		await expect(saveAndFinish(page)).toBeVisible();

		await gotoRoomAccess(page);

		await expect(saveAndFinish(page)).toHaveCount(0);
		await expect(page.locator('#wizard-finish-btn')).toBeVisible();
	});

	// ── Edit and creation guards, read-only properties, queued members ──────────

	test('edit mode: the room name and the auto-deletion settings are read-only', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-read-only',
			autoDeletionDate: Date.now() + 2 * 60 * 60 * 1000
		});
		createdRoomIds.push(room.roomId);

		await page.goto(`${MEET_BASE_URL}/rooms/${room.roomId}/edit`, { waitUntil: 'domcontentloaded' });

		await expect(page.locator('.wizard-room-name')).toContainText('wizard-read-only');
		await expect(page.locator('#wizard-room-name-input')).toHaveCount(0);
		await expect(page.locator('#wizard-settings-chip')).toContainText('Deletes');
		await expect(page.locator('button#wizard-settings-chip')).toHaveCount(0);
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
		await setRoomName(page, 'wizard-queued-members');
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

	// ── Format and quality ──────────────────────────────────────────────────────

	type EncodingContext = 'recording' | 'broadcast';
	type Format = [orientation: 'Landscape' | 'Portrait', resolution: '720p' | '1080p', frameRate: '30 fps' | '60 fps'];

	const FORMAT_CHOICES = ['orientation', 'resolution', 'frameRate'] as const;

	/** Options only the REST API can set, which no preset matches. */
	const CUSTOM_ENCODING: MeetRecordingEncodingOptions = {
		video: {
			width: 1920,
			height: 1080,
			framerate: 25,
			codec: MeetRecordingVideoCodec.H264_HIGH,
			bitrate: 5000,
			keyFrameInterval: 2,
			depth: 24
		},
		audio: { codec: MeetRecordingAudioCodec.OPUS, bitrate: 128, frequency: 48000 }
	};

	const formatRow = (page: Page, context: EncodingContext, choice: (typeof FORMAT_CHOICES)[number]) =>
		page.locator(`#${context}-encoding-${choice}`);

	const chooseFormat = async (page: Page, context: EncodingContext, format: Format): Promise<void> => {
		for (const [index, choice] of FORMAT_CHOICES.entries()) {
			await formatRow(page, context, choice).locator('label', { hasText: format[index] }).click();
		}
	};

	const expectFormat = async (page: Page, context: EncodingContext, format: Format): Promise<void> => {
		for (const [index, choice] of FORMAT_CHOICES.entries()) {
			await expect(formatRow(page, context, choice).getByRole('radio', { name: format[index] })).toBeChecked();
		}
	};

	const customCard = (page: Page, context: EncodingContext) =>
		page.locator(`#${context}-encoding-section .custom-encoding`);

	const expectCustomValues = async (page: Page, context: EncodingContext): Promise<void> => {
		const card = customCard(page, context);

		await expect(card.locator('dd')).toHaveText([
			'1920×1080 · Landscape',
			'25 fps',
			'H.264 High',
			'5000 kbps',
			'2 s',
			'24 bits',
			'Opus',
			'128 kbps',
			'48 kHz'
		]);
		await expect(card.locator('input')).toHaveCount(0);
	};

	/** Finishes the create wizard from its last step and returns the config of the created room. */
	const createAndGetConfig = async (page: Page) => {
		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(/\/room\/[^/?]+/);
		const roomId = /\/room\/([^/?]+)/.exec(page.url())![1];
		createdRoomIds.push(roomId);

		return getRoomConfig(roomId);
	};

	/** Saves the edited room from its last step and returns its config. */
	const saveAndGetConfig = async (page: Page, roomId: string) => {
		await gotoRoomAccess(page);
		await page.locator('#wizard-finish-btn').click();
		await page.waitForURL(`**/rooms/${roomId}`);

		return getRoomConfig(roomId);
	};

	const openRoomEditor = (page: Page, roomId: string) =>
		page.goto(`${MEET_BASE_URL}/rooms/${roomId}/edit`, { waitUntil: 'domcontentloaded' });

	const gotoRecording = async (page: Page): Promise<void> => {
		await gotoStep(page, 'recording');
		await expect(page.locator('#recording-enabled')).toBeVisible();
	};

	test('format: a new room starts in landscape 720p at 30 fps, with the size of an hour of recording', async ({
		page
	}) => {
		await openAdvancedWizard(page);
		await gotoRecording(page);

		await expectFormat(page, 'recording', ['Landscape', '720p', '30 fps']);
		await expect(page.locator('#recording-size-note')).toContainText(
			'Recordings are 1280×720 at 30 fps, about 1.3 GB per hour of meeting.'
		);
	});

	test('format: a vertical recording reaches the created room and is named in the overview', async ({ page }) => {
		await openAdvancedWizard(page);
		await setRoomName(page, 'wizard-format-vertical');
		await gotoRecording(page);

		await chooseFormat(page, 'recording', ['Portrait', '720p', '60 fps']);
		await expect(step(page, 'recording')).toContainText('On · Manually · Grid Layout · Portrait 720p 60 fps');
		await expect(page.locator('#recording-size-note')).toContainText('Recordings are 720×1280 at 60 fps');

		await chooseFormat(page, 'recording', ['Portrait', '1080p', '60 fps']);

		const { recording } = await createAndGetConfig(page);

		expect(recording.encoding).toBe(MeetRecordingEncodingPreset.PORTRAIT_H264_1080P_60);
	});

	test('format: an edited room starts on its preset', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-format-edit',
			config: { recording: { enabled: true, encoding: MeetRecordingEncodingPreset.H264_1080P_30 } }
		});
		createdRoomIds.push(room.roomId);

		await openRoomEditor(page, room.roomId);
		await gotoRecording(page);

		await expectFormat(page, 'recording', ['Landscape', '1080p', '30 fps']);
	});

	test('format: custom recording options are shown read-only and kept when the room is saved', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-format-custom',
			config: { recording: { enabled: true, encoding: CUSTOM_ENCODING } }
		});
		createdRoomIds.push(room.roomId);

		await openRoomEditor(page, room.roomId);
		await gotoRecording(page);
		await expectCustomValues(page, 'recording');
		await expect(customCard(page, 'recording')).toContainText('About 2.1 GB per hour');
		await expect(step(page, 'recording')).toContainText('Grid Layout · Custom');

		await gotoMeeting(page);
		await setFeature(page, 'room-feature-chat', false);
		const config = await saveAndGetConfig(page, room.roomId);

		expect(config.chat.enabled).toBe(false);
		expect(config.recording.encoding).toEqual(CUSTOM_ENCODING);
	});

	test('format: custom options are replaced by the closest preset', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-format-replace',
			config: { recording: { enabled: true, encoding: CUSTOM_ENCODING } }
		});
		createdRoomIds.push(room.roomId);

		await openRoomEditor(page, room.roomId);
		await gotoRecording(page);
		await customCard(page, 'recording').getByRole('button', { name: 'Use a preset instead' }).click();
		await expectFormat(page, 'recording', ['Landscape', '1080p', '30 fps']);

		const { recording } = await saveAndGetConfig(page, room.roomId);

		expect(recording.encoding).toBe(MeetRecordingEncodingPreset.H264_1080P_30);
	});

	test('format: a broadcast in 1080p reaches the created room', async ({ page }) => {
		await openAdvancedWizard(page);
		await setRoomName(page, 'wizard-format-broadcast');
		await gotoBroadcast(page);
		await setFeature(page, 'broadcast-enabled', true);
		await addBroadcastDestination(page, 'YouTube', 'rtmp://a.rtmp.youtube.com/live2/abcd-1234');

		await chooseFormat(page, 'broadcast', ['Landscape', '1080p', '30 fps']);

		const { broadcast } = await createAndGetConfig(page);

		expect(broadcast.encoding).toBe(MeetRecordingEncodingPreset.H264_1080P_30);
	});

	test('format: the one upload note of a broadcast follows its format', async ({ page }) => {
		await openAdvancedWizard(page);
		await gotoBroadcast(page);
		await setFeature(page, 'broadcast-enabled', true);
		await addBroadcastDestination(page, 'YouTube', 'rtmp://a.rtmp.youtube.com/live2/abcd-1234');
		await addBroadcastDestination(page, 'Twitch', 'rtmp://live.twitch.tv/app/live_secret');
		const note = page.locator('#broadcast-cost-note');
		await expect(note).toContainText('about 3.1 Mbps of upload each');

		await chooseFormat(page, 'broadcast', ['Landscape', '1080p', '60 fps']);

		await expect(note).toContainText('about 6.1 Mbps of upload each');
		await expect(note).toContainText('about 12.3 Mbps');
		await expect(page.locator('.broadcast-config-step').getByText('Mbps')).toHaveCount(1);
	});

	test('format: custom broadcast options are shown read-only and kept when the room is saved', async ({ page }) => {
		const room = await createRoom({
			roomName: 'wizard-format-broadcast-custom',
			config: {
				broadcast: {
					enabled: true,
					destinations: [{ name: 'Twitch', url: 'rtmp://live.twitch.tv/app/live_secret' }],
					encoding: CUSTOM_ENCODING
				}
			}
		});
		createdRoomIds.push(room.roomId);

		await openRoomEditor(page, room.roomId);
		await gotoBroadcast(page);
		await expectCustomValues(page, 'broadcast');
		await expect(page.locator('#broadcast-cost-note')).toContainText('about 5.1 Mbps of upload each');

		const { broadcast } = await saveAndGetConfig(page, room.roomId);

		expect(broadcast.encoding).toEqual(CUSTOM_ENCODING);
	});
});
