// openvidu.io shots of the advanced room wizard. Each one is the wizard without the console bars, at the
// CSS size of the published asset: the viewport adds them and the shot clips them out.
const NAV_WIDTH = 250;
const TOOLBAR_HEIGHT = 50;

export default function wizardScenes(kit) {
	const { APP, TIMEOUT, newThemedPage, shotTo, highlight } = kit;

	async function withWizard(theme, { width, height, scale = 2 }, take) {
		const { context, page } = await newThemedPage(theme, {
			viewport: { width: width + NAV_WIDTH, height: height + TOOLBAR_HEIGHT },
			scale
		});
		try {
			await page.goto(`${APP}/rooms/new`, { waitUntil: 'domcontentloaded' });
			await page.click('#wizard-advanced-mode-btn');
			await page.waitForSelector('#room-feature-max-participants', { timeout: TIMEOUT });
			await page.waitForTimeout(800);
			const clip = { x: NAV_WIDTH, y: TOOLBAR_HEIGHT, width, height };
			await take(page, (rel, opts = {}) => shotTo(page, rel, { clip, ...opts }));
		} finally {
			await context.close();
		}
	}

	const openStep = async (page, step, waitFor) => {
		await page.click(`#wizard-step-${step}`);
		await page.waitForSelector(waitFor, { timeout: TIMEOUT });
		await page.waitForTimeout(800);
	};
	// Wheels the step until `selector` sits at `at` (0 top, 1 bottom) of the viewport, then parks the mouse.
	const scrollTo = async (page, selector, at) => {
		const { width, height } = page.viewportSize();
		const box = await page.locator(selector).boundingBox();
		await page.mouse.move(width - 40, height / 2);
		await page.mouse.wheel(0, box.y - height * at);
		await page.mouse.move(5, 5);
		await page.waitForTimeout(1200);
	};
	const toggle = async (page, row) => {
		await page.click(`${row} button[role="switch"]`);
		await page.waitForTimeout(400);
	};

	// The Meeting step with one feature row framed in green.
	const featureRow = (domain, name, row, size, at) => ({
		id: name,
		outputs: [`images/meet/meetings/${domain}/${name}`],
		scripted: (token, theme) =>
			withWizard(theme, size, async (page, shot) => {
				await scrollTo(page, row, at);
				await highlight(page, row);
				await shot(`images/meet/meetings/${domain}/${name}-${theme}`);
			})
	});

	const e2ee = {
		id: 'room-wizard-e2ee',
		outputs: ['images/meet/meetings/e2e-encryption/room-wizard-e2ee'],
		scripted: (token, theme) =>
			withWizard(theme, { width: 1120, height: 840 }, async (page, shot) => {
				await toggle(page, '#room-feature-e2ee');
				await scrollTo(page, '#room-feature-e2ee', 0.3);
				await shot(`images/meet/meetings/e2e-encryption/room-wizard-e2ee-${theme}`);
			})
	};

	const chat = {
		id: 'room-wizard-chat',
		outputs: ['images/meet/meetings/chat/room-wizard-chat'],
		scripted: (token, theme) =>
			withWizard(theme, { width: 1022, height: 850 }, async (page, shot) => {
				await scrollTo(page, '#room-feature-chat', 0.3);
				const top = await page.locator('#room-feature-chat').boundingBox();
				const bottom = await page.locator('#room-feature-chat-history').boundingBox();
				const clip = {
					x: top.x - 3,
					y: top.y - 3,
					width: top.width + 6,
					height: bottom.y + bottom.height - top.y + 9
				};
				await shot(`images/meet/meetings/chat/room-wizard-chat-${theme}`, { clip });
			})
	};

	const broadcast = {
		id: 'room-wizard-broadcast',
		outputs: ['images/meet/meetings/live-broadcast/room-wizard-broadcast'],
		scripted: (token, theme) =>
			withWizard(theme, { width: 1246, height: 798, scale: 1.5 }, async (page, shot) => {
				await openStep(page, 'broadcast', '#broadcast-enabled');
				await toggle(page, '#broadcast-enabled');
				const destinations = [
					['YouTube channel', 'rtmp://a.rtmp.youtube.com/live2/abcd-1234-efgh-5678'],
					['Twitch', 'rtmps://live.twitch.tv/app/live_123456789']
				];
				for (const [name, url] of destinations) {
					if (!(await page.locator('#broadcast-destination-name').isVisible()))
						await page.click('#broadcast-add-destination-btn');
					await page.fill('#broadcast-destination-name', name);
					await page.fill('#broadcast-destination-url', url);
					await page.click('#broadcast-destination-save-btn');
					await page.waitForTimeout(500);
				}
				await page.mouse.move(1000, 400);
				await page.mouse.wheel(0, -5000);
				await page.mouse.move(5, 5);
				await page.waitForTimeout(1200);
				await shot(`images/meet/meetings/live-broadcast/room-wizard-broadcast-${theme}`);
			})
	};

	const lockedRoom = {
		id: 'room-wizard-locked-room',
		outputs: ['images/meet/meetings/locked-room/room-wizard-locked-room'],
		scripted: (token, theme) =>
			withWizard(theme, { width: 1110, height: 705 }, async (page, shot) => {
				await openStep(page, 'roomAccess', '#room-access-locked-room');
				await toggle(page, '#room-access-locked-room');
				await page.fill('#room-locked-message', 'The class starts at 10:00. We will let you in shortly.');
				await page.evaluate(() => document.activeElement?.blur());
				await scrollTo(page, '#locked-room-section', 0.56);
				await shot(`images/meet/meetings/locked-room/room-wizard-locked-room-${theme}`);
			})
	};

	// The auto-deletion panel of the wizard header, with the date block or the policies framed.
	async function captureAutoDeletion(token, theme) {
		await withWizard(theme, { width: 1168, height: 876, scale: 1 }, async (page, shot) => {
			await page.click('#wizard-settings-chip');
			await page.click('#wizard-settings-date');
			await page.click('.mat-calendar-next-button');
			await page
				.locator('.mat-calendar-body-cell')
				.filter({ hasText: /^\s*29\s*$/ })
				.click();
			await page.fill('#wizard-settings-time', '23:59');
			await page.evaluate(() => document.activeElement?.blur());
			await page.mouse.move(5, 5);
			await page.waitForTimeout(800);
			const dir = 'images/meet/rooms/management';
			await highlight(page, '.settings-panel .datetime-row');
			await shot(`${dir}/room-auto-deletion-${theme}`, { format: 'png' });
			await highlight(page, '.settings-panel .policy-group');
			await shot(`${dir}/room-auto-deletion-policies-${theme}`, { format: 'png' });
		});
	}

	return [
		featureRow('raise-hand', 'room-wizard-hand', '#room-feature-hand', { width: 1062, height: 680 }, 0.47),
		featureRow('reactions', 'room-wizard-reactions', '#room-feature-reactions', { width: 1020, height: 680 }, 0.5),
		featureRow(
			'live-captions',
			'room-wizard-captions',
			'#room-feature-captions',
			{ width: 1120, height: 840 },
			0.58
		),
		featureRow(
			'virtual-background',
			'room-wizard-virtual-bg',
			'#room-feature-virtual-background',
			{ width: 1120, height: 840 },
			0.68
		),
		e2ee,
		chat,
		broadcast,
		lockedRoom,
		{
			id: 'room-auto-deletion',
			scripted: captureAutoDeletion,
			outputs: ['room-auto-deletion', 'room-auto-deletion-policies'].map(
				(n) => `images/meet/rooms/management/${n}`
			)
		}
	];
}
