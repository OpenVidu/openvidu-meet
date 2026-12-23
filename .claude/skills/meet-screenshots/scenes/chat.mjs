// The openvidu.io chat shots, all from one meeting seen by Emma: David (moderator) and Sarah (speaker) write,
// and the shots are taken as the conversation reaches each state.
const VIEWPORT = { width: 1280, height: 800 };
const DIR = 'images/meet/meetings/chat';
// The bottom right of the meeting: the videos beside the panel and the toolbar under it.
const PANEL_CLIP = { x: VIEWPORT.width - 774, y: 0, width: 774, height: VIEWPORT.height };
const NOTICE_CLIP = { x: VIEWPORT.width - 676, y: VIEWPORT.height - 449.333, width: 676, height: 449.333 };

export default function chatScenes(kit) {
	const { TIMEOUT, withRoom, newParticipant, joinMeeting, openChatPanel, sendChatMessage, shotTo } = kit;

	const bubble = (page, text) => page.locator('.chat-message', { hasText: text });
	const actionsOf = (page, text) => page.locator('ov-chat-message-actions').filter({ has: bubble(page, text) });
	const act = async (page, text, button) => {
		await bubble(page, text).hover();
		await actionsOf(page, text).locator(button).click();
	};
	const react = async (page, text, reaction) => {
		await act(page, text, '.react-button');
		await actionsOf(page, text).locator(`.picker-option[data-reaction="${reaction}"]`).click();
		await page.mouse.move(5, 5);
	};
	const toChatList = async (page) => {
		await page.click('#chat-container .panel-back-button');
		await page.waitForSelector('#chat-list', { timeout: TIMEOUT });
	};
	const openModerators = async (page) => {
		await page.click('#chat-row-moderators');
		await page.waitForSelector('#chat-input', { timeout: TIMEOUT });
	};

	async function captureChat(token, theme) {
		await withRoom(token, 'Team Meeting', async (room) => {
			const browsers = [];
			const join = async (url, file, name, scale) => {
				const { browser, page } = await newParticipant(theme, file, { viewport: VIEWPORT, scale });
				browsers.push(browser);
				await joinMeeting(page, url, { name });
				return page;
			};
			const shot = async (page, name, clip) => {
				await page.waitForTimeout(800);
				await shotTo(page, `${DIR}/${name}-${theme}`, { format: 'webp', clip });
			};
			const { moderator, speaker } = room.access.anonymous;
			try {
				const sarah = await join(speaker.url, 'girl-sample01.jpg', 'Sarah');
				const david = await join(moderator.url, 'guy-sample01.jpg', 'David');
				const emma = await join(moderator.url, 'female_doctor_sample.jpg', 'Emma', 1.5);
				await openChatPanel(david);
				await openChatPanel(sarah);
				await emma.waitForTimeout(3000);

				const agenda = 'Good morning! The agenda is ready';
				const demo = 'Great, can we start with the demo?';
				const share = 'could you share your screen?';
				await sendChatMessage(david, agenda);
				await bubble(sarah, agenda).waitFor({ timeout: TIMEOUT });
				await act(sarah, agenda, '.reply-button');
				await sendChatMessage(sarah, demo);
				await sarah.locator('#chat-input').pressSequentially('@Emm');
				await sarah.locator('#chat-mention-list').waitFor({ timeout: TIMEOUT });
				await sarah.keyboard.press('Enter');
				await sarah.locator('#chat-input').pressSequentially(share);
				await sarah.click('#send-btn');
				await emma.locator('.ov-notification', { hasText: 'mentioned you' }).waitFor({ timeout: TIMEOUT });
				await shot(emma, 'chat-mention-notice', NOTICE_CLIP);

				await openChatPanel(emma);
				const sure = 'Sure, give me two minutes';
				await react(emma, agenda, 'thumbs_up');
				await react(sarah, agenda, 'thumbs_up');
				await react(david, demo, 'clapping_hands');
				await sendChatMessage(emma, 'Sure, give me a minute');
				await bubble(emma, 'give me a minute').waitFor({ timeout: TIMEOUT });
				await emma.locator('#chat-input').press('ArrowUp');
				await sendChatMessage(emma, sure);
				await bubble(david, sure).waitFor({ timeout: TIMEOUT });
				await react(david, sure, 'thumbs_up');
				await emma.locator('#chat-input').focus();
				await shot(emma, 'chat-panel', PANEL_CLIP);

				const waiting = 'Two people are waiting to join. Shall we let them in?';
				const admit = 'Yes, I will admit them after the demo';
				await toChatList(emma);
				await toChatList(david);
				await openModerators(david);
				await sendChatMessage(sarah, 'No rush, I will go over the figures first');
				await sendChatMessage(david, waiting);
				await emma.locator('#chat-row-moderators', { hasText: 'Two people' }).waitFor({ timeout: TIMEOUT });
				await emma.locator('#chat-row-all', { hasText: 'No rush' }).waitFor({ timeout: TIMEOUT });
				await shot(emma, 'moderators-chat-list', PANEL_CLIP);

				await openModerators(emma);
				await sendChatMessage(emma, admit);
				await bubble(david, admit).waitFor({ timeout: TIMEOUT });
				await react(david, admit, 'thumbs_up');
				await actionsOf(emma, admit).locator('.reaction-chip').waitFor({ timeout: TIMEOUT });
				await emma.locator('#chat-input').focus();
				await shot(emma, 'moderators-chat', PANEL_CLIP);
			} finally {
				for (const b of browsers) await b.close();
			}
		});
	}

	const names = ['chat-panel', 'chat-mention-notice', 'moderators-chat', 'moderators-chat-list'];
	return [{ id: 'chat', scripted: captureChat, outputs: names.map((n) => `${DIR}/${n}`) }];
}
