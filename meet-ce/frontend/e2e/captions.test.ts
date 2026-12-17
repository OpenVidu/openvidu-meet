import { MeetRoomMemberRole } from '@openvidu-meet/typings';
import { expect, test, type Browser, type Page } from '@playwright/test';
import {
	enableCaptions,
	getCaptionsButton,
	getCaptionsButtonIcon,
	joinSpeechAgent,
	mockCaptionsBackend,
	type SpeechAgent
} from './helpers/captions.helper';
import { receivedDataChannelText, recordDataChannelMessages } from './helpers/chat.helper';
import {
	createRoomAndGetAnonymousAccessUrl,
	createRoomMember,
	deleteRooms,
	updateRoomMemberPermissions
} from './helpers/meet-api.helper';
import { clickJoinMeeting, openMeeting, reopenPrejoin } from './helpers/meeting-navigation.helper';
import { tapSignalling } from './helpers/participant-management.helper';
import { getElementBoundingBox } from './helpers/ui-utils.helper';

const ASSISTANTS_ROUTE = '**/internal-api/*/ai/assistants';
const CAPTION = '.captions-container .caption-item';

test.describe('Captions E2E Tests', () => {
	const createdRoomIds: string[] = [];
	const agents: SpeechAgent[] = [];

	const createCaptionsRoom = async (enabled = true) => {
		const { room, accessUrl } = await createRoomAndGetAnonymousAccessUrl(
			{ config: { captions: { enabled } } },
			'speaker'
		);
		createdRoomIds.push(room.roomId);
		return { roomId: room.roomId, accessUrl };
	};

	const gridBottomGap = async (page: Page): Promise<number> => {
		const layout = (await getElementBoundingBox(page, '#layout-container'))!;
		const grid = (await getElementBoundingBox(page, '#layout'))!;
		return layout.y + layout.height - (grid.y + grid.height);
	};

	test.afterEach(async () => {
		await Promise.all(agents.splice(0).map((agent) => agent.leave()));
	});

	test.afterAll(async () => {
		await deleteRooms(createdRoomIds);
	});

	test('should hide captions button when captions are disabled in room config', async ({ page }) => {
		const { accessUrl } = await createCaptionsRoom(false);

		await openMeeting(page, accessUrl);
		await expect(page.locator('#captions-button')).toHaveCount(0);
	});

	test('should show the captions button disabled, with a note, when the deployment has captions off', async ({
		page
	}) => {
		await mockCaptionsBackend(page, { deploymentEnabled: false });
		const { accessUrl } = await createCaptionsRoom();

		await openMeeting(page, accessUrl);
		await expect(getCaptionsButton(page)).toBeDisabled();
		await expect(getCaptionsButtonIcon(page)).toHaveText('subtitles_off');

		await getCaptionsButton(page).hover();
		await expect(page.locator('.mat-mdc-tooltip')).toHaveText('Live captions are disabled by admin');
	});

	test('should let a participant without moderation permissions turn captions on and off', async ({ page }) => {
		await mockCaptionsBackend(page);
		const { accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);
		const fullHeightGap = await gridBottomGap(page);

		await enableCaptions(page);
		await expect(getCaptionsButton(page)).toHaveClass(/active/);
		await expect.poll(() => gridBottomGap(page)).toBeGreaterThan(fullHeightGap + 50);

		let answerStop!: () => void;
		const stopAnswered = new Promise<void>((resolve) => (answerStop = resolve));
		await page.route(`${ASSISTANTS_ROUTE}/*`, async (route) => {
			await stopAnswered;
			await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
		});

		// The button ignores clicks for half a second after each toggle.
		await expect(async () => {
			await getCaptionsButton(page).click();
			await expect(page.locator('.captions-container')).toHaveCount(0, { timeout: 100 });
		}).toPass();
		await expect(getCaptionsButton(page)).not.toHaveClass(/active/);
		await expect.poll(() => gridBottomGap(page)).toBeLessThan(fullHeightGap + 2);
		answerStop();
	});

	test('should leave captions off when the server refuses to start them', async ({ page }) => {
		await mockCaptionsBackend(page);
		await page.route(ASSISTANTS_ROUTE, (route) =>
			route.fulfill({ status: 403, contentType: 'application/json', body: '{"message":"refused"}' })
		);
		const { accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);

		const refused = page.waitForResponse((response) => response.url().endsWith('/ai/assistants'));
		await getCaptionsButton(page).click();
		await refused;

		await expect(page.locator('.captions-container')).toHaveCount(0);
		await expect(getCaptionsButton(page)).not.toHaveClass(/active/);
	});

	test('should ignore a second click while captions are still turning on', async ({ page }) => {
		await mockCaptionsBackend(page);
		let starts = 0;
		await page.route(ASSISTANTS_ROUTE, async (route) => {
			starts++;
			await new Promise((resolve) => setTimeout(resolve, 1000));
			await route.fulfill({
				status: 201,
				contentType: 'application/json',
				body: JSON.stringify({ id: 'e2e-fake-captions-assistant', status: 'active' })
			});
		});
		const { accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);

		await getCaptionsButton(page).click();
		await getCaptionsButton(page).click();

		await expect(page.locator('.captions-container')).toBeVisible();
		await expect(getCaptionsButton(page)).toHaveClass(/active/);
		expect(starts).toBe(1);
	});

	test('should update a caption in place while it is transcribed', async ({ page, browser }) => {
		const { roomId, accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);
		const agent = await joinSpeechAgent(browser, roomId, 'Speaker', [page]);
		agents.push(agent);
		await enableCaptions(page);

		await agent.transcribe('the quick', { final: false, segmentId: 'SG_1' });
		await expect(page.locator(`${CAPTION} .caption-interim`)).toContainText('the quick');

		await agent.transcribe('the quick brown', { final: false, segmentId: 'SG_1' });
		await agent.transcribe('the quick brown fox', { segmentId: 'SG_1' });

		await expect(page.locator(`${CAPTION} .caption-final`)).toHaveText('the quick brown fox');
		await expect(page.locator(CAPTION)).toHaveCount(1);
	});

	const captionLines = (page: Page) =>
		page.locator('.captions-wrapper').evaluate((wrapper) => {
			const style = getComputedStyle(wrapper);
			const lineHeight = parseFloat(style.lineHeight);
			const column = wrapper.getBoundingClientRect();
			const captions = wrapper.querySelectorAll('.caption-item');
			const lastCaption = captions[captions.length - 1].getBoundingClientRect();
			return {
				lineHeight,
				clips: style.overflowY === 'hidden',
				faded: wrapper.classList.contains('overflowing'),
				shownLines: Math.round(wrapper.clientHeight / lineHeight),
				lastCaptionLines: Math.round(lastCaption.height / lineHeight),
				lastCaptionBottomGap: column.bottom - lastCaption.bottom,
				firstCaptionTopGap: captions[0].getBoundingClientRect().top - column.top
			};
		});

	test('should size the captions band for three caption lines and fill it from the top', async ({
		page,
		browser
	}) => {
		const { roomId, accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);
		const fullHeightGap = await gridBottomGap(page);
		const agent = await joinSpeechAgent(browser, roomId, 'Speaker', [page]);
		agents.push(agent);
		await enableCaptions(page);
		await agent.transcribe('hello');
		await expect(page.locator(CAPTION)).toHaveCount(1);

		const band = (await getElementBoundingBox(page, '.captions-container'))!;
		const { lineHeight, shownLines } = await captionLines(page);

		expect(shownLines).toBe(3);
		expect(band.height).toBeGreaterThan(3 * lineHeight);
		const { firstCaptionTopGap, faded } = await captionLines(page);
		expect(Math.abs(firstCaptionTopGap)).toBeLessThan(2);
		expect(faded).toBe(false);
		expect(band.height).toBeLessThan(250);
		await expect
			.poll(async () => Math.round((await gridBottomGap(page)) - fullHeightGap))
			.toBe(Math.round(band.height));
	});

	test('should show the last three lines of a long sentence', async ({ page, browser }) => {
		const { roomId, accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);
		const agent = await joinSpeechAgent(browser, roomId, 'Speaker', [page]);
		agents.push(agent);
		await enableCaptions(page);

		await agent.transcribe(Array.from({ length: 80 }, (_, i) => `word${i}`).join(' '));
		await expect(page.locator(CAPTION)).toContainText('word79');

		const { clips, faded, shownLines, lastCaptionLines, lastCaptionBottomGap, firstCaptionTopGap } =
			await captionLines(page);
		expect(clips).toBe(true);
		expect(faded).toBe(true);
		expect(shownLines).toBe(3);
		expect(lastCaptionLines).toBeGreaterThan(3);
		expect(Math.abs(lastCaptionBottomGap)).toBeLessThan(2);
		expect(firstCaptionTopGap).toBeLessThan(0);
	});

	test('should push the oldest line out when the newest caption grows a line', async ({ page, browser }) => {
		const { roomId, accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);
		const ana = await joinSpeechAgent(browser, roomId, 'Ana', [page]);
		const carlos = await joinSpeechAgent(browser, roomId, 'Carlos', [page]);
		agents.push(ana, carlos);
		await enableCaptions(page);
		const speakers = page.locator(`${CAPTION} .caption-speaker`);

		await ana.transcribe('Hi.');
		await expect(speakers).toHaveText(['Ana:']);
		await carlos.transcribe('Hello.');
		await expect(speakers).toHaveText(['Ana:', 'Carlos:']);
		await ana.transcribe('Short.', { final: false, segmentId: 'SG_1' });
		await expect(speakers).toHaveText(['Ana:', 'Carlos:', 'Ana:']);
		expect((await captionLines(page)).firstCaptionTopGap).toBeGreaterThanOrEqual(0);

		const twoLines = Array.from({ length: 16 }, (_, i) => `word${i}`).join(' ');
		await ana.transcribe(twoLines, { final: false, segmentId: 'SG_1' });
		await expect(page.locator(CAPTION).last()).toContainText('word15');

		const { shownLines, lastCaptionLines, lastCaptionBottomGap, firstCaptionTopGap } = await captionLines(page);
		expect(shownLines).toBe(3);
		expect(lastCaptionLines).toBeGreaterThanOrEqual(2);
		expect(Math.abs(lastCaptionBottomGap)).toBeLessThan(2);
		expect(firstCaptionTopGap).toBeLessThan(0);
	});

	test('should name the speaker once per turn and keep three captions', async ({ page, browser }) => {
		const { roomId, accessUrl } = await createCaptionsRoom();
		await openMeeting(page, accessUrl);
		const ana = await joinSpeechAgent(browser, roomId, 'Ana', [page]);
		const carlos = await joinSpeechAgent(browser, roomId, 'Carlos', [page]);
		agents.push(ana, carlos);
		await enableCaptions(page);
		const speakers = page.locator(`${CAPTION} .caption-speaker`);

		await ana.transcribe('Hi.', { segmentId: 'SG_1' });
		await ana.transcribe('How are you?', { segmentId: 'SG_2' });
		await expect(page.locator(CAPTION)).toHaveText([/Ana:\s*Hi\. How are you\?$/]);

		await carlos.transcribe('Fine.', { segmentId: 'SG_3' });
		await expect(speakers).toHaveText(['Ana:', 'Carlos:']);
		await ana.transcribe('Good.', { segmentId: 'SG_4' });
		await expect(speakers).toHaveText(['Ana:', 'Carlos:', 'Ana:']);

		await carlos.transcribe('Bye.', { segmentId: 'SG_5' });
		await expect(speakers).toHaveText(['Carlos:', 'Ana:', 'Carlos:']);
		await expect(page.locator(CAPTION).last()).toHaveText(/Carlos:\s*Bye\.$/);
	});

	test.describe('Who receives the transcription', () => {
		const MEMBER_UPDATED = 'Your permissions have been updated';

		const pages: Page[] = [];

		/** A participant in a browser of its own, whose page records what the media server delivers to it. */
		const join = async (browser: Browser, url: string, name: string, before?: (page: Page) => Promise<unknown>) => {
			const page = await browser.newPage();
			pages.push(page);
			await before?.(page);
			await recordDataChannelMessages(page);
			await openMeeting(page, url, { name });

			return page;
		};

		/** The speech agent, once every page shows it. */
		const startAgent = async (browser: Browser, roomId: string, ...meetingPages: Page[]) => {
			const agent = await joinSpeechAgent(browser, roomId, 'Speaker', meetingPages);
			agents.push(agent);

			return agent;
		};

		/** Alice and Bob in a captions room, with the speech agent. */
		const joinPair = async (browser: Browser) => {
			const { roomId, accessUrl } = await createCaptionsRoom();
			const alice = await join(browser, accessUrl, 'Alice');
			const bob = await join(browser, accessUrl, 'Bob');

			return { alice, bob, agent: await startAgent(browser, roomId, alice, bob) };
		};

		const disableCaptions = async (page: Page) => {
			const stopped = page.waitForResponse(
				(response) => response.request().method() === 'DELETE' && response.url().includes('/ai/assistants/')
			);
			// The button ignores clicks for half a second after each toggle.
			await expect(async () => {
				await getCaptionsButton(page).click();
				await expect(page.locator('.captions-container')).toHaveCount(0, { timeout: 100 });
			}).toPass();
			await stopped;
		};

		test.afterEach(async () => {
			await Promise.all(pages.splice(0).map((page) => page.close().catch(() => undefined)));
		});

		test('should deliver the transcription only to the participant with captions on', async ({ browser }) => {
			const { alice, bob, agent } = await joinPair(browser);
			await enableCaptions(alice);

			await agent.transcribe('hello from the meeting');

			await expect(alice.locator(CAPTION)).toHaveCount(1);
			await expect(alice.locator(`${CAPTION} .caption-speaker`)).toHaveText('Speaker:');
			await expect(alice.locator(CAPTION)).toContainText('hello from the meeting');
			await expect.poll(() => receivedDataChannelText(alice)).toContain('hello from the meeting');
			await expect(bob.locator('.captions-container')).toHaveCount(0);
			expect(await receivedDataChannelText(bob)).not.toContain('hello from the meeting');
		});

		test('should deliver the transcription to a participant from the moment they turn captions on', async ({
			browser
		}) => {
			const { alice, bob, agent } = await joinPair(browser);
			await enableCaptions(alice);
			await agent.transcribe('before Bob');
			await expect(alice.locator(CAPTION)).toHaveCount(1);

			await enableCaptions(bob);
			await agent.transcribe('now for both');

			await expect(bob.locator(CAPTION)).toHaveCount(1);
			await expect(bob.locator(CAPTION)).toContainText('now for both');
			await expect(alice.locator(CAPTION).last()).toContainText('now for both');
			expect(await receivedDataChannelText(bob)).not.toContain('before Bob');
		});

		test('should stop delivering the transcription to a participant who turns captions off, and keep it for the others', async ({
			browser
		}) => {
			const { alice, bob, agent } = await joinPair(browser);
			await enableCaptions(alice);
			await enableCaptions(bob);
			await disableCaptions(bob);

			await agent.transcribe('after Bob turned them off');

			await expect(alice.locator(CAPTION).last()).toContainText('after Bob turned them off');
			expect(await receivedDataChannelText(bob)).not.toContain('after Bob turned them off');
		});

		test('should keep delivering the transcription to a member whose permissions change', async ({ browser }) => {
			const { roomId } = await createCaptionsRoom();
			const member = await createRoomMember(roomId, { name: 'Mia', baseRole: MeetRoomMemberRole.SPEAKER });
			const mia = await join(browser, member.accessUrl, 'Mia');
			const agent = await startAgent(browser, roomId, mia);
			await enableCaptions(mia);

			await updateRoomMemberPermissions(roomId, member.memberId, { customPermissions: { chatWrite: false } });
			await expect(mia.getByText(MEMBER_UPDATED)).toBeVisible({ timeout: 10_000 });
			await agent.transcribe('after the change');

			await expect(mia.locator(CAPTION).last()).toContainText('after the change');
		});

		test('should deliver the transcription again after a full reconnection, without turning captions on', async ({
			browser
		}) => {
			test.setTimeout(90_000);
			const { roomId, accessUrl } = await createCaptionsRoom();
			let signalling!: Awaited<ReturnType<typeof tapSignalling>>;
			const alice = await join(browser, accessUrl, 'Alice', async (page) => {
				signalling = await tapSignalling(page);
			});
			const agent = await startAgent(browser, roomId, alice);
			await enableCaptions(alice);

			const asked = alice.waitForResponse(
				(response) => response.request().method() === 'POST' && response.url().endsWith('/ai/assistants')
			);
			await signalling.requestFullReconnect();
			signalling.completeReconnect();
			await asked;
			await expect(alice.locator('#participant-name', { hasText: 'Speaker' }).first()).toBeVisible();
			await agent.transcribe('after the reconnection');

			await expect(alice.locator(CAPTION).last()).toContainText('after the reconnection');
			await expect(getCaptionsButton(alice)).toHaveClass(/active/);
		});

		test('should show captions off and deliver no transcription to a participant who reloads the page', async ({
			browser
		}) => {
			const { roomId, accessUrl } = await createCaptionsRoom();
			const alice = await join(browser, accessUrl, 'Alice');
			const agent = await startAgent(browser, roomId, alice);
			await enableCaptions(alice);

			await reopenPrejoin(alice, accessUrl);
			await clickJoinMeeting(alice);
			await expect(alice.locator('#participant-name', { hasText: 'Speaker' }).first()).toBeVisible();
			await agent.transcribe('after the reload');

			await expect(getCaptionsButton(alice)).not.toHaveClass(/active/);
			await expect(alice.locator('.captions-container')).toHaveCount(0);
			await alice.waitForTimeout(1_000);
			expect(await receivedDataChannelText(alice)).not.toContain('after the reload');
		});
	});
});
