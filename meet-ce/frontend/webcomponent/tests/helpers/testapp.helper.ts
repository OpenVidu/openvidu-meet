import {
	EmbeddedEventName,
	MeetChatChannel,
	MeetParticipantModerationAction,
	MeetReaction,
	MeetRecordingStatus,
	MeetWebhookEventType
} from '@openvidu-meet/typings';
import { expect, Locator, Page } from '@playwright/test';
import { MEET_TESTAPP_URL } from '../config';
import { Integration, meetLocator } from './webcomponent.helper';
import { getRoom } from './meet-api.helper';

// ─── Headless WC harness ────────────────────────────────────────────────────
//
// The e2e suite previously drove a legacy Mustache testapp via its DOM (room
// list → role dropdown → buttons). The new model bypasses any testapp UI:
//
// - Rooms are created/destroyed through the OpenVidu Meet REST API.
// - Each Playwright page loads a minimal fixture (defined inline below) that
//   imports the `<openvidu-meet>` bundle, mounts the element with the right
//   attributes, and forwards `joined/left/closed/error` DOM events into
//   `.event-{name}` markers that the existing locator helpers consume.
// - Imperative commands (endMeeting / leaveRoom / kickParticipant) are
//   invoked directly on the element via `page.evaluate`.
//
// The Angular testapp on `MEET_TESTAPP_URL` is just the host page: it loads
// the `<openvidu-meet>` bundle from the backend (same-origin `/openvidu-meet.js`,
// proxied to `<MEET_API_URL>/v1/openvidu-meet.js` by `testapp/proxy.conf.js`).
// ────────────────────────────────────────────────────────────────────────────

const testappOrigin = (): string => MEET_TESTAPP_URL.replace(/\/$/, '');

/**
 * Navigates to the Angular testapp (kept visible during the test) and
 * augments it with `.event-{name}` DOM markers so the existing locator
 * helpers (`eventLocator`, `expectEvent`) keep working. The testapp's own UI
 * (controls panel, properties form, event log, etc.) stays interactive —
 * `openMeeting` then drives the form fields and "Apply config" button to
 * mount the WC.
 */
export const ensureFixture = async (page: Page): Promise<void> => {
	const alreadyLoaded = await page.evaluate(() => !!(window as any).__wcMarkersAttached).catch(() => false);

	if (alreadyLoaded) return;

	await page.goto(testappOrigin(), { waitUntil: 'load' });

	// Wait for the WC custom element + the testapp's controls panel.
	await page.evaluate(() => customElements.whenDefined('openvidu-meet'));
	await expect(page.getByTestId('controls-panel')).toBeVisible();

	// Inject hidden `.event-{name}` markers, driven by document-level listeners
	// that pick up the lifecycle CustomEvents the testapp re-dispatches on its
	// event sink. Both integrations (webcomponent + iframe) emit through that same
	// sink, so the markers are transport-agnostic. The names come from the typings,
	// so an event added there gets its marker without touching this fixture.
	await page.evaluate(
		(eventNames) => {
			const log = document.createElement('ul');
			log.id = '__wc-event-markers';
			// Positioned off-viewport (top:-9999px) but with real dimensions, so
			// Playwright's `toBeVisible()` passes on each `<li>` (it requires a
			// non-zero CSS box). `pointer-events:none` keeps it inert.
			log.style.cssText =
				'position:fixed;top:-9999px;left:0;width:auto;height:auto;pointer-events:none;margin:0;padding:0;list-style:none;';
			document.body.appendChild(log);

			eventNames.forEach((name) => {
				document.addEventListener(
					name,
					(ev) => {
						// Only react to events the testapp re-dispatches on its event sink,
						// not anything else that happens to share these names.
						const target = ev.target as Element | null;

						if (!target || target.getAttribute?.('data-testid') !== 'event-sink') return;

						const li = document.createElement('li');
						li.className = `event-${name}`;

						try {
							li.textContent = JSON.stringify((ev as CustomEvent).detail ?? {});
						} catch {
							li.textContent = '';
						}

						log.appendChild(li);
					},
					true // capture phase, in case anything stops propagation
				);
			});

			(window as any).__wcMarkersAttached = true;
		},
		[...Object.values(EmbeddedEventName), 'error']
	);
};

/** Tab of the testapp's controls panel a control lives in. */
export type ControlsPanel = 'setup' | 'commands';

/**
 * Opens a tab of the testapp's controls panel. Setup and Commands are tabs, so a
 * control is only in the DOM while its tab is open — every helper below opens the
 * one it needs first. The click is skipped when the tab is already selected.
 */
export const showControlsPanel = async (page: Page, panel: ControlsPanel): Promise<void> => {
	const tab = page.getByTestId(`tab-${panel}`);

	if ((await tab.getAttribute('aria-selected')) === 'true') return;

	await tab.click();
	await expect(tab).toHaveAttribute('aria-selected', 'true');
};

/**
 * Picks the embedding integration. The selector is a two-option button group, so
 * the value is chosen by clicking its option rather than through `selectOption`.
 */
export const selectIntegration = async (page: Page, integration: Integration): Promise<void> => {
	const option = page.getByTestId(`integration-${integration}`);

	if ((await option.getAttribute('aria-pressed')) === 'true') return;

	await option.click();
	await expect(option).toHaveAttribute('aria-pressed', 'true');
};

type OpenMeetingOptions = {
	integration?: Integration;
	role?: 'moderator' | 'speaker';
	name?: string;
	externalId?: string;
	metadata?: string;
	/** Sets the `e2ee-key` attribute/query param. Omitted by default (the participant types it). */
	e2eeKey?: string;
	/** Sets the `initial-audio-active` attribute/query param. Omitted by default (the room decides). */
	initialAudioActive?: boolean;
	/** Sets the `initial-video-active` attribute/query param. Omitted by default (the room decides). */
	initialVideoActive?: boolean;
	/** Sets the `language` attribute/query param. Omitted by default (the participant chooses). */
	language?: string;
	/** Sets the `show-language-selector` attribute/query param. Omitted by default (shown). */
	showLanguageSelector?: boolean;
};

type MountedMeeting = { meet: (selector: string) => Locator; participantName: string };

/**
 * Mounts `<openvidu-meet>` with the role's anonymous-access URL fetched from the
 * REST API and drives the join screen until the media-setup (prejoin) screen renders,
 * WITHOUT clicking "Join" — the room is not connected yet, so imperative commands
 * sent from this point on exercise the pre-connect path (`PrejoinTarget`, and the
 * iframe bridge's `isConnected()` guard). Returns the integration-scoped `meet`
 * locator factory so callers can keep driving the same page.
 *
 * `openMeeting` (below) is this same flow plus the "Join" click.
 */
export const openMeetingAtMediaSetup = async (
	page: Page,
	roomId: string,
	options?: OpenMeetingOptions
): Promise<MountedMeeting> => {
	const mounted = await submitJoinScreen(page, roomId, options);
	await expect(mounted.meet('ov-meeting-media-setup')).toBeVisible({ timeout: 15_000 });
	return mounted;
};

/**
 * Mounts the meeting like {@link openMeetingAtMediaSetup} in a locked room, where
 * submitting the join screen asks to join, and waits for the waiting screen.
 */
export const askToJoin = async (page: Page, roomId: string, options?: OpenMeetingOptions): Promise<MountedMeeting> => {
	const mounted = await submitJoinScreen(page, roomId, options);
	await expect(mounted.meet('#waiting-screen')).toBeVisible({ timeout: 15_000 });
	return mounted;
};

const submitJoinScreen = async (page: Page, roomId: string, options?: OpenMeetingOptions): Promise<MountedMeeting> => {
	const {
		integration = 'webcomponent',
		role = 'speaker',
		name,
		externalId,
		metadata,
		e2eeKey,
		initialAudioActive,
		initialVideoActive,
		language,
		showLanguageSelector
	} = options ?? {};
	const participantName = name ?? `pw-${Math.random().toString(36).substring(2, 9)}`;

	await ensureFixture(page);
	await showControlsPanel(page, 'setup');

	const room = await getRoom(roomId);
	const roomUrl = room.access?.anonymous?.[role]?.url;

	if (!roomUrl) {
		throw new Error(`No anonymous ${role} access URL on room ${roomId}`);
	}

	// Drive the Angular testapp's UI: pick the integration, fill the properties
	// form and click "Apply config" to mount the chosen transport with the
	// API-issued URL.
	await selectIntegration(page, integration);
	await page.getByTestId('input-roomUrl').fill(roomUrl);
	await page.getByTestId('input-participantName').fill(participantName);

	await page.getByTestId('input-participantExternalId').fill(externalId ?? '');
	await page.getByTestId('input-participantMetadata').fill(metadata ?? '');
	await page.getByTestId('input-e2eeKey').fill(e2eeKey ?? '');

	// Tri-state selectors: the empty option omits the attribute, which is not the same request as
	// setting it to `true` — only a value that is set outranks the room's own `config.initial*Active` default.
	const toSelectValue = (value: boolean | undefined) => (value === undefined ? '' : String(value));
	await page.getByTestId('select-initialAudioActive').selectOption(toSelectValue(initialAudioActive));
	await page.getByTestId('select-initialVideoActive').selectOption(toSelectValue(initialVideoActive));
	await page.getByTestId('input-language').fill(language ?? '');
	await page.getByTestId('select-showLanguageSelector').selectOption(toSelectValue(showLanguageSelector));

	await page.getByTestId('btn-apply-config').click();

	// Wait for the chosen transport to mount.
	const host = integration === 'iframe' ? page.getByTestId('meet-iframe') : page.locator('openvidu-meet');
	await expect(host).toBeVisible();

	const meet = (selector: string) => meetLocator(page, integration, selector);

	// The join screen renders a participant-name input. When the
	// `participant-name` attribute is supplied via applyConfig, the input is
	// pre-filled and disabled — only the submit click is required to advance.
	// Use `waitFor`, not `isVisible()` — the latter is a single-shot check
	// and races the app bootstrap.
	const nameInput = meet('#participant-name-input');

	try {
		await nameInput.waitFor({ state: 'visible', timeout: 10_000 });

		if (await nameInput.isEnabled().catch(() => false)) {
			await nameInput.fill(participantName);
		}

		await meet('#participant-name-submit').click();
	} catch {
		// Name screen skipped — proceed directly.
	}

	return { meet, participantName };
};

/**
 * Joins a room by mounting `<openvidu-meet>` directly with the role's
 * anonymous-access URL fetched from the REST API, then driving the WC's own
 * pre-join flow until the meeting is active.
 *
 * @param page - Playwright page.
 * @param roomId - Room ID to join (must already exist; create it with `createRoom`).
 * @param options.role - `'moderator'` or `'speaker'`. Defaults to `'speaker'`.
 * @param options.name - Participant display name (auto-generated when omitted).
 * @param options.externalId - Value for the `participant-external-id` attribute (app↔Meet correlation key).
 * @param options.metadata - Value for the `participant-metadata` attribute (opaque app payload).
 * @param options.e2eeKey - Value for the `e2ee-key` attribute.
 * @param options.initialAudioActive - Sets the `initial-audio-active` attribute/query param.
 * @param options.initialVideoActive - Sets the `initial-video-active` attribute/query param.
 * @param options.language - Sets the `language` attribute/query param.
 * @param options.showLanguageSelector - Sets the `show-language-selector` attribute/query param.
 */
export const openMeeting = async (page: Page, roomId: string, options?: OpenMeetingOptions): Promise<void> => {
	const { meet } = await openMeetingAtMediaSetup(page, roomId, options);

	await meet('#join-button').click();
	// Gate on the live stage, not on the host component: `ov-meeting-view` exists from the first
	// render (device setup, prejoin, …), so waiting for it would return before the room is
	// connected and any command sent right after would be dropped by the iframe bridge's
	// `isConnected()` guard. `#layout-container` only renders in the `live` phase — same marker the
	// SPA helper uses (`e2e/helpers/meeting-navigation.helper.ts`).
	await expect(meet('#layout-container')).toBeVisible({ timeout: 15_000 });
};

/**
 * Leaves the current meeting via the in-WC leave button. Moderators get a
 * secondary leave-option menu; the helper waits for it before clicking. If a
 * panel is open it is closed first — the panel uses `fixedInViewport` and
 * covers the toolbar leave button. Mirrors the working SPA-side helper at
 * `meet-ce/frontend/e2e/helpers/meeting-navigation.helper.ts`.
 *
 * The `role` option is ignored — the secondary dropdown is detected
 * dynamically rather than driven from the caller, since both moderator and
 * speaker may surface it depending on permissions.
 */
export const leaveMeeting = async (
	page: Page,
	options?: { integration?: Integration; role?: 'moderator' | 'speaker' }
): Promise<void> => {
	const integration = options?.integration ?? 'webcomponent';
	const meet = (selector: string) => meetLocator(page, integration, selector);

	const panelCloseButton = meet('.panel-close-button').first();

	if (await panelCloseButton.isVisible().catch(() => false)) {
		await panelCloseButton.click();
		await expect(meet('.sidenav-menu')).not.toBeVisible({ timeout: 5_000 });
	}

	await meet('#leave-btn').click();

	const leaveOption = meet('#leave-option');
	const leaveDropdownVisible = await Promise.race([
		leaveOption.waitFor({ state: 'visible', timeout: 10_000 }).then(
			() => true,
			() => false
		),
		meet('#layout-container')
			.waitFor({ state: 'detached', timeout: 10_000 })
			.then(
				() => false,
				() => false
			)
	]);

	if (leaveDropdownVisible) {
		await leaveOption.click();
	}

	await expect(eventLocator(page, EmbeddedEventName.LEFT).first()).toBeAttached({ timeout: 10_000 });
};

// ─── Imperative commands (driven through the testapp's buttons) ─────────────
//
// The testapp's Commands tab wires each button to the matching method on the WC
// reference, so clicking them exercises the same code path a real host would use.
// ────────────────────────────────────────────────────────────────────────────

/** Clicks the testapp's `leaveRoom()` button. */
export const leaveRoomCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-leave-room').click();
};

/** Clicks the testapp's `endMeeting()` button. */
export const endMeetingCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-end-meeting').click();
};

/** Sets the participant identity every command addressing one participant reads from. */
const fillParticipantIdentity = async (page: Page, participantIdentity: string): Promise<void> => {
	await page.getByTestId('input-participant-identity').fill(participantIdentity);
};

/** Fills the participant identity and clicks the testapp's `kickParticipant()` button. */
export const kickParticipantCommand = async (page: Page, participantIdentity: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await fillParticipantIdentity(page, participantIdentity);
	await page.getByTestId('btn-kick-participant').click();
};

/** Fills the participant identity and clicks the testapp's `participantUpdateRole()` button for `action`. */
export const participantUpdateRoleCommand = async (
	page: Page,
	participantIdentity: string,
	action: MeetParticipantModerationAction
): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await fillParticipantIdentity(page, participantIdentity);
	await page.getByTestId(`btn-participant-update-role-${action}`).click();
};

/** A device a moderation mute turns off. */
export type MuteMedia = 'audio' | 'video' | 'screenShare';

const MUTE_SWITCH_TESTID: Record<MuteMedia, string> = {
	audio: 'input-mute-audio',
	video: 'input-mute-video',
	screenShare: 'input-mute-screen-share'
};

/**
 * Leaves exactly the given devices selected in the shared mute switches the two
 * moderation-mute buttons below read from, so a single command can carry any combination.
 */
const selectMuteMedia = async (page: Page, media: MuteMedia | MuteMedia[]): Promise<void> => {
	const selected = new Set(Array.isArray(media) ? media : [media]);

	for (const device of Object.keys(MUTE_SWITCH_TESTID) as MuteMedia[]) {
		await page.getByTestId(MUTE_SWITCH_TESTID[device]).setChecked(selected.has(device));
	}
};

/** Fills the participant identity, picks the devices and clicks the testapp's `participantMute()` button. */
export const participantMuteCommand = async (
	page: Page,
	participantIdentity: string,
	media: MuteMedia | MuteMedia[]
): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await fillParticipantIdentity(page, participantIdentity);
	await selectMuteMedia(page, media);
	await page.getByTestId('btn-participant-mute').click();
};

/** Picks the devices and clicks the testapp's `participantMuteAll()` button. */
export const participantMuteAllCommand = async (page: Page, media: MuteMedia | MuteMedia[]): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await selectMuteMedia(page, media);
	await page.getByTestId('btn-participant-mute-all').click();
};

/** Sets the shared `active` selector the three media-toggle buttons below read from. */
const selectMediaActive = async (page: Page, active?: boolean): Promise<void> => {
	await page.getByTestId('select-media-active').selectOption(active === undefined ? '' : String(active));
};

/** Clicks the testapp's `mediaToggleAudio()` button. Omitted `active` = toggle. */
export const mediaToggleAudioCommand = async (page: Page, active?: boolean): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await selectMediaActive(page, active);
	await page.getByTestId('btn-media-toggle-audio').click();
};

/** Clicks the testapp's `mediaToggleVideo()` button. Omitted `active` = toggle. */
export const mediaToggleVideoCommand = async (page: Page, active?: boolean): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await selectMediaActive(page, active);
	await page.getByTestId('btn-media-toggle-video').click();
};

/** Clicks the testapp's `mediaToggleScreenShare()` button. Omitted `active` = toggle. */
export const mediaToggleScreenShareCommand = async (page: Page, active?: boolean): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await selectMediaActive(page, active);
	await page.getByTestId('btn-media-toggle-screen-share').click();
};

/** Clicks the testapp's `recordingStart()` button. */
export const recordingStartCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-recording-start').click();
};

/** Clicks the testapp's `recordingStop()` button. */
export const recordingStopCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-recording-stop').click();
};

/** Clicks the testapp's `participantRaiseHand()` button. */
export const participantRaiseHandCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-participant-raise-hand').click();
};

/** Clicks the testapp's `participantLowerHand()` button, naming `participantIdentity` or, left blank, the own hand. */
export const participantLowerHandCommand = async (page: Page, participantIdentity = ''): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await fillParticipantIdentity(page, participantIdentity);
	await page.getByTestId('btn-participant-lower-hand').click();
};

/** Clicks the testapp's `participantLowerAllHands()` button. */
export const participantLowerAllHandsCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-participant-lower-all-hands').click();
};

/** Clicks the testapp's `participantSendReaction()` button of `reaction`. */
export const participantSendReactionCommand = async (page: Page, reaction: MeetReaction): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page
		.getByTestId('btn-participant-send-reaction')
		.and(page.locator(`[data-reaction="${reaction}"]`))
		.click();
};

/** A file the testapp hands to `chatSendMessage()`. */
export interface CommandFile {
	name: string;
	mimeType: string;
	buffer: Buffer;
}

/** A PDF of `size` bytes that starts as one, which the server accepts as `name`. */
export const pdfFile = (name: string, size = 2048): CommandFile => ({
	name,
	mimeType: 'application/pdf',
	buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(size - 9)])
});

/**
 * Fills the text, where `@participantIdentity` mentions a participant, and, when given, the chat to send it to (any
 * text, so that an unknown one can be tried), the message to reply to and the files to send (a path for one too large
 * to hand over in memory), and clicks the testapp's `chatSendMessage()` button.
 */
export const chatSendMessageCommand = async (
	page: Page,
	text: string,
	replyToMessageId = '',
	channel = '',
	files: CommandFile[] | string[] = []
): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-chat-text').fill(text);
	await page.getByTestId('input-chat-channel').fill(channel);
	await page.getByTestId('input-chat-reply-message-id').fill(replyToMessageId);
	await page.getByTestId('input-chat-files').setInputFiles(files);
	await page.getByTestId('btn-chat-send-message').click();
};

const reactionCommand =
	(button: 'add' | 'remove') =>
	async (page: Page, messageId: string, reaction: string): Promise<void> => {
		await showControlsPanel(page, 'commands');
		await page.getByTestId('input-chat-react-message-id').fill(messageId);
		await page.getByTestId('input-chat-react-reaction').fill(reaction);
		await page.getByTestId(`btn-chat-${button}-reaction`).click();
	};

/** Fills the message id and the reaction and clicks the testapp's `chatAddReaction()` button. */
export const chatAddReactionCommand = reactionCommand('add');

/** Fills the message id and the reaction and clicks the testapp's `chatRemoveReaction()` button. */
export const chatRemoveReactionCommand = reactionCommand('remove');

/** Fills the message id and the text, where `@participantIdentity` mentions a participant, and clicks the testapp's `chatEditMessage()` button. */
export const chatEditMessageCommand = async (page: Page, messageId: string, text: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-chat-edit-message-id').fill(messageId);
	await page.getByTestId('input-chat-edit-text').fill(text);
	await page.getByTestId('btn-chat-edit-message').click();
};

/** Fills the message id and clicks the testapp's `chatDeleteMessage()` button. */
export const chatDeleteMessageCommand = async (page: Page, messageId: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-chat-delete-message-id').fill(messageId);
	await page.getByTestId('btn-chat-delete-message').click();
};

/**
 * Opens the chat panel when it is closed and goes into the chat `channel`: a participant who reads both chats gets
 * the list of chats first, one who reads only the chat with everyone gets that chat.
 */
export const openChatPanel = async (
	page: Page,
	integration: Integration,
	channel: MeetChatChannel = 'all'
): Promise<void> => {
	const container = meetLocator(page, integration, '#chat-container');

	if (!(await container.isVisible())) await meetLocator(page, integration, '#chat-panel-btn').click();

	const list = meetLocator(page, integration, '#chat-list');
	const conversation = meetLocator(page, integration, 'ov-chat-conversation');

	await expect(list.or(conversation)).toBeVisible();

	const shown = meetLocator(page, integration, '.panel-header-container .chat-icon[data-channel]');

	if (await conversation.isVisible()) {
		if (!(await shown.count()) || (await shown.getAttribute('data-channel')) === channel) return;

		await meetLocator(page, integration, '.panel-back-button').click();
	}

	await meetLocator(page, integration, `#chat-row-${channel}`).click();
	await expect(conversation).toBeVisible();
};

/** Sends `text` in the chat `channel` of the meeting, opening the panel on it when it is not, the way a participant does. */
export const sendChatFromPanel = async (
	page: Page,
	integration: Integration,
	text: string,
	channel: MeetChatChannel = 'all'
): Promise<void> => {
	await openChatPanel(page, integration, channel);

	const input = meetLocator(page, integration, '#chat-input');

	await input.fill(text);
	await meetLocator(page, integration, '#send-btn').click();
};

/** The message of the open chat panel that says `text`, with its actions and its reactions. */
export const chatPanelRow = (page: Page, integration: Integration, text: string): Locator =>
	meetLocator(page, integration, 'ov-chat-message-actions').filter({ hasText: text });

/** Edits the own message of the open chat panel that says `text` to `newText`, from its menu and its input. */
export const editFromChatPanel = async (
	page: Page,
	integration: Integration,
	text: string,
	newText: string
): Promise<void> => {
	const row = chatPanelRow(page, integration, text);

	await row.hover();
	await row.locator('.more-button').click();
	await meetLocator(page, integration, '.edit-action').click();

	const input = meetLocator(page, integration, '#chat-input');

	await expect(input).toHaveValue(text);
	await input.fill(newText);
	await input.press('Enter');
};

/** Replies to the message of the open chat panel that says `text` from its bar, with `replyText`. */
export const replyFromChatPanel = async (
	page: Page,
	integration: Integration,
	text: string,
	replyText: string
): Promise<void> => {
	const row = chatPanelRow(page, integration, text);

	await row.hover();
	await row.locator('.reply-button').click();

	const input = meetLocator(page, integration, '#chat-input');

	await input.fill(replyText);
	await input.press('Enter');
};

/** The quote above the reply of the open chat panel that says `replyText`, which its original does not say. */
export const chatReplyQuote = (page: Page, integration: Integration, replyText: string): Locator =>
	chatPanelRow(page, integration, replyText).locator('.reply-quote');

/** Deletes the message of the open chat panel that says `text` from its menu, confirming the question in the panel. */
export const deleteFromChatPanel = async (page: Page, integration: Integration, text: string): Promise<void> => {
	const row = chatPanelRow(page, integration, text);

	await row.hover();
	await row.locator('.more-button').click();
	await meetLocator(page, integration, '.delete-action').click();
	await meetLocator(page, integration, '#chat-container .delete-confirm .confirm-button').click();
	await expect(meetLocator(page, integration, '#chat-container .delete-confirm')).toHaveCount(0);
};

/** The deleted lines of the open chat panel. */
export const deletedChatLines = (page: Page, integration: Integration): Locator =>
	meetLocator(page, integration, '.deleted-message span');

/** Reacts to the message of the open chat panel that says `text` from its action bar. */
export const reactFromChatPanel = async (
	page: Page,
	integration: Integration,
	text: string,
	reaction: string
): Promise<void> => {
	const row = chatPanelRow(page, integration, text);

	await row.hover();
	await row.locator('.react-button').click();
	await row.locator(`.picker-option[data-reaction="${reaction}"]`).click();
};

/** The `messageId` of the first `chatMessageReceived` marker whose message says `text`. */
export const chatMessageId = async (page: Page, text: string): Promise<string> => {
	const received = chatMessageReceivedLocator(page, text);
	await expect(received).toHaveCount(1, { timeout: 15_000 });

	return eventPayloadField(received, 'messageId');
};

/** What an element's command resolved with, as the testapp's console logs it. */
export type CommandResult =
	{ success: true; data?: any } | { success: false; error: { code: string; message: string } };

/** The console's lines with the result of `command`, newest first. */
export const commandResultLocator = (page: Page, command: string): Locator =>
	page.getByTestId('event-log-entry').filter({
		has: page.locator('.ta-log-entry__name', { hasText: new RegExp(`^${command} result$`) })
	});

/** Runs `run`, which calls `command` through the testapp, and returns the result the element resolved with. */
export const resultOf = async (page: Page, command: string, run: () => Promise<void>): Promise<CommandResult> => {
	const lines = commandResultLocator(page, command);
	const before = await lines.count();

	await run();
	await expect(lines).toHaveCount(before + 1, { timeout: 15_000 });

	return JSON.parse((await lines.first().locator('.ta-log-entry__detail').textContent()) ?? '{}');
};

/** The `.event-chatMessageReactionsChanged` markers about the message `messageId`. */
export const chatMessageReactionsChangedLocator = (page: Page, messageId: string): Locator =>
	eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_REACTIONS_CHANGED).filter({
		hasText: `"messageId":"${messageId}"`
	});

/** The `.event-chatMessageUpdated` markers about the message `messageId`. */
export const chatMessageUpdatedLocator = (page: Page, messageId: string): Locator =>
	eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_UPDATED).filter({ hasText: `"messageId":"${messageId}"` });

/** The `.event-chatMessageDeleted` markers about the message `messageId`. */
export const chatMessageDeletedLocator = (page: Page, messageId: string): Locator =>
	eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_DELETED).filter({ hasText: `"messageId":"${messageId}"` });

/** The `.event-chatMessageReceived` markers whose message says `text`. */
export const chatMessageReceivedLocator = (page: Page, text: string): Locator =>
	eventLocator(page, EmbeddedEventName.CHAT_MESSAGE_RECEIVED).filter({ hasText: `"text":${JSON.stringify(text)}` });

/**
 * Clicks the testapp's `broadcastStart()` button without options: one broadcast per destination saved
 * in the room and not streamed to yet.
 */
export const broadcastStartCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-broadcast-pick-destinations').uncheck();
	await page.getByTestId('btn-broadcast-start').click();
};

/** Clicks the testapp's `broadcastStart()` naming in `destinationIds` the room destinations called `names`. */
export const broadcastStartToCommand = async (page: Page, names: string[]): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-broadcast-pick-destinations').check();

	for (const name of names) {
		await page.getByTestId('btn-broadcast-destination-target').filter({ hasText: name }).click();
	}

	await page.getByTestId('btn-broadcast-start').click();
};

/** Clicks the testapp's `broadcastStop()` naming the broadcast to the destination called `name`. */
export const broadcastStopCommand = async (page: Page, name: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-broadcast-stop-target').filter({ hasText: name }).click();
	await page.getByTestId('btn-broadcast-stop').click();
};

/** Clicks the testapp's `broadcastStopAll()` button. */
export const broadcastStopAllCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-broadcast-stop-all').click();
};

/** Clicks the testapp's `waitingParticipantAdmit()` button naming `participantIdentity` as the target participant. */
export const waitingParticipantAdmitCommand = async (page: Page, participantIdentity: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-participant-identity').fill(participantIdentity);
	await page.getByTestId('btn-waiting-participant-admit').click();
};

/** Clicks the testapp's `waitingParticipantAdmitAll()` button. */
export const waitingParticipantAdmitAllCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-waiting-participant-admit-all').click();
};

/** Clicks the testapp's `waitingParticipantReject()` button naming `participantIdentity` as the target participant. */
export const waitingParticipantRejectCommand = async (page: Page, participantIdentity: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-participant-identity').fill(participantIdentity);
	await page.getByTestId('btn-waiting-participant-reject').click();
};

/** Clicks the testapp's `waitingParticipantRejectAll()` button. */
export const waitingParticipantRejectAllCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-waiting-participant-reject-all').click();
};

/** Removes the embedded meeting from the host page, the element or the iframe, as a host application would. */
export const removeEmbeddedMeeting = async (page: Page, integration: Integration): Promise<void> => {
	const host = integration === 'iframe' ? page.getByTestId('meet-iframe') : page.locator('openvidu-meet');
	await host.evaluate((element) => element.remove());
};

/** Clicks the testapp's deprecated `leaveRoom()` button. Removed in 3.12.0. */
export const leaveRoomLegacyCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-legacy-leave-room').click();
};

/** Clicks the testapp's deprecated `endMeeting()` button. Removed in 3.12.0. */
export const endMeetingLegacyCommand = async (page: Page): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('btn-legacy-end-meeting').click();
};

/** Fills the participant identity and clicks the testapp's deprecated `kickParticipant()` button. Removed in 3.12.0. */
export const kickParticipantLegacyCommand = async (page: Page, participantIdentity: string): Promise<void> => {
	await showControlsPanel(page, 'commands');
	await page.getByTestId('input-participant-identity').fill(participantIdentity);
	await page.getByTestId('btn-legacy-kick-participant').click();
};

// ─── Event & webhook DOM markers ────────────────────────────────────────────
//
// The fixture above writes a `.event-{name}` `<li>` for every public WC event.
// Webhook markers (`.webhook-{name}`) are written by the testapp's
// WebhookBridgeService, which mirrors webhooks broadcast over socket.io by the
// local webhook-bridge server (`testapp/scripts/webhook-bridge.js`).
// ────────────────────────────────────────────────────────────────────────────

/** Locator for a `.event-{name}` DOM marker. */
export const eventLocator = (page: Page, eventName: EmbeddedEventName): Locator => page.locator(`.event-${eventName}`);

const HOST_EVENTS_KEY = '__hostEvents';

/**
 * Records the name of every lifecycle event the testapp receives from now on in its `sessionStorage`, which
 * outlives a leave redirect to the testapp itself. A Playwright binding would not: the redirect destroys the
 * page's execution context before Playwright reads a call the page made just before it, and drops that call.
 *
 * @returns A function reading the names recorded so far, oldest first.
 */
export const recordHostEvents = async (page: Page): Promise<() => Promise<string[]>> => {
	await ensureFixture(page);
	await page.evaluate(
		({ eventNames, key }) => {
			sessionStorage.setItem(key, '[]');
			eventNames.forEach((name) => {
				document.addEventListener(
					name,
					(ev) => {
						if ((ev.target as Element | null)?.getAttribute?.('data-testid') === 'event-sink') {
							sessionStorage.setItem(
								key,
								JSON.stringify([...JSON.parse(sessionStorage.getItem(key)!), name])
							);
						}
					},
					true
				);
			});
		},
		{ eventNames: Object.values(EmbeddedEventName), key: HOST_EVENTS_KEY }
	);
	return () => page.evaluate((key) => JSON.parse(sessionStorage.getItem(key) ?? '[]') as string[], HOST_EVENTS_KEY);
};

/** The names of the events the page has received, in the order they arrived. */
export const eventSequence = (page: Page): Promise<string[]> =>
	page
		.locator('#__wc-event-markers li')
		.evaluateAll((markers) => markers.map((marker) => marker.className.slice('event-'.length)));

/** Locator for a `.webhook-{name}` DOM marker. */
export const webhookLocator = (page: Page, webhookName: MeetWebhookEventType): Locator =>
	page.locator(`.webhook-${webhookName}`);

/**
 * Asserts that exactly `count` `.event-{name}` markers exist, then returns the locator.
 */
export const expectEvent = async (
	page: Page,
	eventName: EmbeddedEventName,
	options: { count?: number; timeout?: number } = {}
): Promise<Locator> => {
	const { count = 1, timeout = 10_000 } = options;
	const locator = eventLocator(page, eventName);
	await expect(locator).toHaveCount(count, { timeout });
	return locator;
};

/**
 * Reads the participant identity out of the page's `joined` event marker — the value the moderation
 * commands address a participant by, which is derived from the display name rather than equal to it.
 */
export const joinedParticipantIdentity = async (page: Page): Promise<string> =>
	eventPayloadField(await expectEvent(page, EmbeddedEventName.JOINED), 'participantIdentity');

/**
 * Reads a string field out of an event marker's JSON payload.
 */
export const eventPayloadField = async (event: Locator, field: string): Promise<string> => {
	const payload = (await event.textContent()) ?? '';
	const value = payload.match(new RegExp(`"${field}"\\s*:\\s*"([^"]+)"`))?.[1];

	if (!value) {
		throw new Error(`No ${field} in the event payload: ${payload}`);
	}

	return value;
};

/** The payloads of every `.event-{name}` marker, in the order the events arrived. */
export const eventPayloads = <T = Record<string, unknown>>(page: Page, eventName: EmbeddedEventName): Promise<T[]> =>
	eventLocator(page, eventName).evaluateAll((markers) =>
		markers.map((marker) => JSON.parse(marker.textContent || '{}'))
	);

/** The `.event-participantHandChanged` markers about `participantIdentity` reporting the hand `raised` or not. */
export const participantHandChangedLocator = (page: Page, participantIdentity: string, raised: boolean): Locator =>
	eventLocator(page, EmbeddedEventName.PARTICIPANT_HAND_CHANGED)
		.filter({ hasText: `"participantIdentity":"${participantIdentity}"` })
		.filter({ hasText: `"handRaised":${raised}` });

/** The `.event-participantReactionSent` markers about `participantIdentity` sending `reaction`. */
export const participantReactionSentLocator = (
	page: Page,
	participantIdentity: string,
	reaction: MeetReaction
): Locator =>
	eventLocator(page, EmbeddedEventName.PARTICIPANT_REACTION_SENT)
		.filter({ hasText: `"participantIdentity":"${participantIdentity}"` })
		.filter({ hasText: `"reaction":"${reaction}"` });

/** The markers of a recording event (`recordingStarted`, `recordingUpdated` or `recordingEnded`) carrying the given status. */
export const recordingEventLocator = (
	page: Page,
	eventName:
		EmbeddedEventName.RECORDING_STARTED | EmbeddedEventName.RECORDING_UPDATED | EmbeddedEventName.RECORDING_ENDED,
	status: MeetRecordingStatus
): Locator => eventLocator(page, eventName).filter({ hasText: `"status":"${status}"` });

/**
 * Asserts that exactly `count` `.webhook-{name}` markers exist, then returns the locator.
 */
export const expectWebhook = async (
	page: Page,
	webhookName: MeetWebhookEventType,
	options: { count?: number; timeout?: number } = {}
): Promise<Locator> => {
	const { count = 1, timeout = 10_000 } = options;
	const locator = webhookLocator(page, webhookName);
	await expect(locator).toHaveCount(count, { timeout });
	return locator;
};
