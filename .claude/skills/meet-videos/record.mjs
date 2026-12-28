#!/usr/bin/env node
/**
 * meet-videos — record cursor-guided demo videos of the OpenVidu Meet frontend for openvidu.io.
 *
 * Each flow writes <out>/<flow.out>/<flow.id>-<theme>.mp4. Docs flows use the openvidu.io asset path
 * as flow.out and the asset name as flow.id, so `--out <openvidu.io>/docs` overwrites the asset in
 * place (see the meet-docs-sync skill).
 *
 * A synthetic DOM cursor (installCursor) follows real mouse events, because Playwright video does not
 * record the OS pointer. Playwright writes WebM per page; ffmpeg transcodes it (mp4 by default).
 *
 * Run from the repo root, against an isolated, empty stack:
 *   ./meet.sh stack up docs
 *   ./meet.sh stack run docs -- node .claude/skills/meet-videos/record.mjs --flows delete-room --out ../openvidu.io/docs
 *
 * SAFETY: flows with seeded data refuse to run unless the backend has no rooms and only the admin user,
 * and every run removes only the rooms and users that appeared during it.
 */
import { chromium } from 'playwright';
import { mkdir } from 'node:fs/promises';
import { unlinkSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

// ---------- CLI args ----------
const argv = process.argv.slice(2);
const flag = (name, def) => {
	const i = argv.indexOf(`--${name}`);
	if (i === -1) return def;
	const v = argv[i + 1];
	return v && !v.startsWith('--') ? v : true;
};
const has = (name) => argv.includes(`--${name}`);

// `./meet.sh stack run <name> -- ...` exports MEET_API_URL, so the stack is the default target.
const STACK_URL = process.env.MEET_API_URL ? new URL(process.env.MEET_API_URL) : null;
const ORIGIN = String(flag('origin', STACK_URL?.origin ?? 'http://localhost:6080'));
const BASE_PATH = String(flag('base', STACK_URL?.pathname.replace(/\/$/, '') || '/meet'));
const APP = `${ORIGIN}${BASE_PATH}`;
const API = `${APP}/api/v1`;
const INTERNAL = `${APP}/internal-api/v1`;
const OUT = String(flag('out', `${process.cwd()}/videos`));
const USER = String(flag('user', 'admin'));
const PASSWORD = String(flag('password', 'admin'));
const WIDTH = Number(flag('width', 1920));
const HEIGHT = Number(flag('height', 1080));
const SCALE = Number(flag('scale', 1));
const TIMEOUT = Number(flag('timeout', 30000));
const THEMES = String(flag('themes', 'light,dark')).split(',').map((t) => t.trim()).filter(Boolean);
const CLEANUP = !has('no-cleanup');
const HEADED = has('headed');
// Output format: mp4 (default, universal) | webm | gif | webp. Playwright records WebM; ffmpeg
// transcodes to the chosen format. PACE scales every move/pause (>1 slower, <1 faster).
const FORMAT = String(flag('format', 'mp4')).toLowerCase();
const EXT = { mp4: 'mp4', webm: 'webm', gif: 'gif', webp: 'webp' }[FORMAT] || 'mp4';
const CRF = Number(flag('crf', 23)); // mp4/webm quality (lower = better/larger)
const QUALITY = Number(flag('quality', 80)); // gif/webp quality
const FPS = Number(flag('fps', 30));
const GIFW = Number(flag('gif-width', 1000)); // downscale width for gif/webp (full res is huge)
const PACE = Number(flag('pace', 1)); // motion/pause speed multiplier
// Fake-camera sample tuning for VIDEO assets (see resolveAsset/sampleY4mFor). Videos are decoded
// to a raw Y4M that Chromium loops, so keep the clip modest — width×fps×seconds drives its size.
const ASSET_WIDTH = Number(flag('asset-width', 960));
const ASSET_FPS = Number(flag('asset-fps', 12));
const ASSET_SECONDS = Number(flag('asset-seconds', 8)); // max looped length of a video asset
// A flow's own `pace` multiplies the global one: the short console clips read best faster.
let flowPace = 1;
const P = (ms) => Math.max(0, Math.round(ms * PACE * flowPace));

const SKILL_DIR = fileURLToPath(new URL('.', import.meta.url));
const VIDEO_TMP = `${tmpdir()}/meet-videos-raw`;
const CREATE_ROOM_NAME = 'Product Demo Room';

// Distinct sample portraits fed into the fake webcam so every meeting tile shows a different
// realistic person (mirrors meet-screenshots). Order: [0] is the recorded viewer.
const SAMPLE_ROSTER = [
	{ file: 'girl-01.mp4', name: 'Emma' },
	{ file: 'guy-01.mp4', name: 'David' },
	{ file: 'girl-02.mp4', name: 'Sarah' },
	{ file: 'guy-02.mp4', name: 'James' },
	{ file: 'girl-03.mp4', name: 'Zoe' }
];
const OVERFLOW_NAMES = ['Nina', 'Lucas', 'Mia', 'Omar'];
function rosterFor(count) {
	return Array.from({ length: count }, (_, i) =>
		i < SAMPLE_ROSTER.length
			? SAMPLE_ROSTER[i]
			: { file: SAMPLE_ROSTER[i % SAMPLE_ROSTER.length].file, name: OVERFLOW_NAMES[i - SAMPLE_ROSTER.length] || `Guest ${i + 1}` }
	);
}
const DEMO_ROOM_NAMES = ['Sales Sync', 'Engineering Standup', 'Design Review'];

// ---------- Flow catalog ----------
// UI flows run in a shared logged-in browser (reused storageState); live flows spin up their own
// per-participant fake-camera browsers. drive() is the cursor-guided script for the recorded page.
const ALL_FLOWS = [
	// --- openvidu.io assets: out = asset folder under docs, id = asset name ---
	{ id: 'login', kind: 'ui', anon: true, out: 'media/meet/users/overview', pace: 0.6, drive: driveLogin },
	{ id: 'create-room-basic', kind: 'ui', out: 'media/meet/rooms/management', pace: 0.6, seed: () => seed({ rooms: DEMO_ROOM_NAMES }), drive: driveCreateRoom },
	{ id: 'create-room-wizard', kind: 'ui', out: 'media/meet/rooms/management', pace: 0.85, seed: () => seed({ rooms: DEMO_ROOM_NAMES }), drive: driveCreateRoomWizard },
	{ id: 'delete-room', kind: 'ui', out: 'media/meet/rooms/management', pace: 0.6, seed: () => seed({ rooms: ['Old Project Room'] }), drive: driveDeleteRoom },
	{ id: 'update-room-status', kind: 'ui', out: 'media/meet/rooms/management', pace: 0.6, seed: () => seed({ rooms: ['Product Demo'] }), drive: driveUpdateRoomStatus },
	{ id: 'share-link', kind: 'ui', out: 'media/meet/rooms/access', pace: 0.6, seed: () => seed({ rooms: ['Product Demo'] }), drive: driveShareLink },
	{ id: 'remove-member', kind: 'ui', out: 'media/meet/room-members/management', pace: 0.6,
		seed: () => seed({ rooms: ['Weekly Team Sync'], members: [{ name: 'Bob Martin', baseRole: 'moderator' }, { name: 'Alice Turner', baseRole: 'speaker' }] }),
		drive: driveRemoveMember },
	{ id: 'create-user', kind: 'ui', out: 'media/meet/users/management', pace: 0.6, seed: () => seed({}), drive: driveCreateUser },
	{ id: 'delete-user', kind: 'ui', out: 'media/meet/users/management', pace: 0.6, seed: () => seed({ users: [['ava_morgan', 'Ava Morgan']] }), drive: driveDeleteUser },
	{ id: 'reset-user-password', kind: 'ui', out: 'media/meet/users/management', pace: 0.6, seed: () => seed({ users: [['noah_bennett', 'Noah Bennett']] }), drive: driveResetUserPassword },
	{ id: 'update-user-role', kind: 'ui', out: 'media/meet/users/management', pace: 0.6, seed: () => seed({ users: [['liam_walker', 'Liam Walker']] }), drive: driveUpdateUserRole },
	{ id: 'join-meeting', kind: 'live', out: 'media/meet/getting-started', pace: 0.6, roomName: 'Weekly Sync', count: 3, drive: driveJoinMeeting },
	// The logged-in admin opens a room from the list while David is already in its meeting.
	{ id: 'access-room', kind: 'live', authed: true, out: 'media/meet/meetings/overview', pace: 0.6, roomName: 'Product Demo', count: 2, drive: driveAccessRoom },
	// Live captions are gated by MEET_CAPTIONS_ENABLED: the room enables them, the filmed page stubs the captions
	// endpoints (like the e2e mockCaptionsBackend) and caption text is injected through window.ng, so this flow
	// needs the non-optimized development build on the backend.
	{ id: 'enable-captions', kind: 'live', out: 'media/meet/meetings/live-captions', roomName: 'Live Captions Demo', count: 2,
		roomConfig: { captions: { enabled: true } }, drive: driveEnableCaptions },
	{ id: 'own-video', kind: 'live', out: 'media/meet/meetings/smart-layout', pace: 0.8, roomName: 'Product Demo', count: 2, drive: driveOwnVideo },
	// Starts inside the meeting and zooms onto More options and Start recording.
	{ id: 'start-recording', kind: 'live', out: 'media/meet/recordings/management', roomName: 'Product Demo', count: 2, drive: driveStartRecording },
	{ id: 'add-member', kind: 'ui', out: 'media/meet/room-members/management', pace: 0.6,
		seed: () => seed({ rooms: ['Weekly Team Sync'], members: [{ name: 'Bob Martin', baseRole: 'moderator' }] }),
		drive: driveAddMember },
	{ id: 'generate-api-key', kind: 'ui', out: 'media/meet/embedded/reference', pace: 0.6, seed: () => freshEmbeddedPage(), drive: driveGenerateApiKey },
	// One file for both site themes, cropped to the request panel of the API reference.
	{ id: 'rest-api-test', kind: 'ui', anon: true, themeless: true, out: 'media/meet/embedded/reference', pace: 0.6, seed: () => seed({}), drive: driveRestApiTest },
	// A link of a web page opens the room in a tab of its own; the browser bar is drawn over the take.
	{ id: 'embed-url', kind: 'ui', anon: true, themeless: true, theme: 'dark', out: 'media/meet/embedded', pace: 0.6, seed: () => seed({ rooms: ['Daily'] }),
		viewport: { width: 1918, height: 994 }, drive: driveEmbedUrl },

	// --- demo clips no openvidu.io page uses ---
	{ id: 'live-meeting', kind: 'live', out: 'extra/meeting', roomName: 'Team Standup', count: 4, drive: driveLiveMeeting },
	{ id: 'console-tour', kind: 'ui', out: 'extra/console', seed: () => seed({ rooms: DEMO_ROOM_NAMES }), drive: driveConsoleTour },
	// One authed take (create -> join -> record) split into 3 clips; needs an empty room list.
	{ id: 'room-lifecycle', kind: 'lifecycle', out: 'extra/meeting', segments: ['create', 'join', 'record'],
		hostVideo: 'girl-03.mp4', guestVideo: 'guy-01.mp4', guestName: 'David', drive: driveRoomLifecycle }
];

if (has('list')) {
	console.log(ALL_FLOWS.map((f) => `${f.id}\t${f.out}/${f.id}`).join('\n'));
	process.exit(0);
}
const flowFilter = flag('flows', null);
const FLOWS = flowFilter ? ALL_FLOWS.filter((f) => String(flowFilter).split(',').includes(f.id)) : ALL_FLOWS;
if (FLOWS.length === 0) {
	console.error(`No flows matched "--flows ${flowFilter}". Available: ${ALL_FLOWS.map((f) => f.id).join(', ')}`);
	process.exit(1);
}

// ---------- REST API helpers (seeding) ----------
async function apiLogin() {
	const res = await fetch(`${INTERNAL}/auth/login`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify({ userId: USER, password: PASSWORD })
	});
	if (!res.ok) throw new Error(`API login failed: ${res.status} ${await res.text()}`);
	return (await res.json()).accessToken;
}
async function listRooms(token) {
	const res = await fetch(`${API}/rooms?maxItems=100`, { headers: { Authorization: `Bearer ${token}` } });
	if (!res.ok) throw new Error(`listRooms failed: ${res.status}`);
	return (await res.json()).rooms ?? [];
}
async function createRoom(token, roomName, config) {
	const body = { roomName };
	if (config) body.config = config; // e.g. { captions: { enabled: true } } for the enable-captions flow
	const res = await fetch(`${API}/rooms`, {
		method: 'POST',
		headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
		body: JSON.stringify(body)
	});
	if (!res.ok) throw new Error(`createRoom('${roomName}') failed: ${res.status} ${await res.text()}`);
	return await res.json();
}
// Deletes ONLY the room ids passed in (rooms this script created). force/force (lowercase enum
// values) removes meeting-less, recording-less demo rooms immediately.
async function deleteRooms(token, ids) {
	const failed = [];
	for (const id of ids) {
		const res = await fetch(`${API}/rooms/${encodeURIComponent(id)}?withMeeting=force&withRecordings=force`, {
			method: 'DELETE',
			headers: { Authorization: `Bearer ${token}` }
		});
		if (!res.ok) failed.push(`${id} (HTTP ${res.status})`);
	}
	return failed;
}
async function waitForRoomCount(token, n) {
	for (let i = 0; i < 40; i++) {
		if ((await listRooms(token)).length >= n) return;
		await new Promise((r) => setTimeout(r, 250));
	}
}
// Full room (incl. access.anonymous.{moderator,speaker}.url) — used to let a guest join a room the
// UI created, since the anonymous URLs aren't returned by the list endpoint.
async function getRoom(token, id) {
	const res = await fetch(`${API}/rooms/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${token}` } });
	if (!res.ok) throw new Error(`getRoom(${id}) failed: ${res.status}`);
	return await res.json();
}
async function listRecordings(token) {
	const res = await fetch(`${API}/recordings?maxItems=100`, { headers: { Authorization: `Bearer ${token}` } });
	if (!res.ok) return [];
	return (await res.json()).recordings ?? [];
}
async function deleteRecordings(token, ids) {
	for (const id of ids) {
		await fetch(`${API}/recordings/${encodeURIComponent(id)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } }).catch(() => {});
	}
}
// Deletes tool-created rooms + recordings (not in the pre-existing snapshots), polling until the
// slate is clean. Run before AND after each lifecycle theme so light and dark start identical (no
// leftover room or recording) — the key to coherent split clips across themes.
async function cleanToolData(token, preRoomIds, preRecIds) {
	for (let i = 0; i < 40; i++) {
		const rooms = (await listRooms(token)).filter((r) => !preRoomIds.has(r.roomId));
		const recs = (await listRecordings(token)).filter((r) => !preRecIds.has(r.recordingId));
		if (!rooms.length && !recs.length) return;
		if (rooms.length) await deleteRooms(token, rooms.map((r) => r.roomId));
		if (recs.length) await deleteRecordings(token, recs.map((r) => r.recordingId));
		await new Promise((r) => setTimeout(r, 400));
	}
	console.warn('  … clean-slate wait timed out; proceeding');
}

// ---------- Synthetic cursor (injected into every page via addInitScript) ----------
// Playwright video records the page compositor, not the OS pointer, so we draw our own arrow
// cursor that tracks real mouse events and flashes a ripple on click. Survives SPA navigation
// (body persists) and is re-installed on full page loads (window flag resets).
function installCursor() {
	if (window.__ovCursorInstalled) return;
	window.__ovCursorInstalled = true;
	const ID = '__ov_demo_cursor__';
	const build = () => {
		if (!document.body || document.getElementById(ID)) return;
		// Angular Material dialogs/menus/selects render in the browser TOP LAYER, which paints above
		// ALL z-index content — so a plain high-z cursor is hidden behind them. We put the cursor (and
		// the click ripple) in the top layer too via the Popover API, and re-promote the cursor to the
		// top of the top layer whenever a new overlay opens. z-index is a fallback where popover is
		// unsupported.
		const style = document.createElement('style');
		style.textContent = [
			'#' + ID + '{position:fixed;left:0;top:0;inset:auto;margin:0;padding:0;border:0;background:transparent;overflow:visible;width:26px;height:26px;z-index:2147483647;pointer-events:none;will-change:transform;}',
			'#' + ID + '::backdrop{background:transparent;display:none;}',
			'#' + ID + ' svg{display:block;filter:drop-shadow(0 2px 3px rgba(0,0,0,.5));transition:transform .09s ease;}',
			'#' + ID + '.down svg{transform:scale(.8);}',
			'.__ov_ripple__{position:fixed;inset:auto;margin:0;padding:0;background:transparent;z-index:2147483646;pointer-events:none;border-radius:50%;border:2px solid rgba(96,165,250,.95);transform:translate(-50%,-50%);}',
			'.__ov_ripple__::backdrop{background:transparent;display:none;}',
			'@keyframes __ov_ripple_kf{from{width:6px;height:6px;opacity:.85;}to{width:56px;height:56px;opacity:0;}}'
		].join('');
		(document.head || document.documentElement).appendChild(style);
		const c = document.createElement('div');
		c.id = ID;
		c.setAttribute('aria-hidden', 'true');
		c.innerHTML =
			'<svg width="26" height="26" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" style="margin-left:-5px;margin-top:-3px">' +
			'<path d="M5 3 L5 20 L9.5 15.8 L12.6 22.4 L15.1 21.2 L12 14.9 L18 14.9 Z" fill="#ffffff" stroke="#111827" stroke-width="1.4" stroke-linejoin="round"/></svg>';
		c.style.transform = 'translate(-100px,-100px)';
		const canPopover = typeof c.showPopover === 'function';
		if (canPopover) c.setAttribute('popover', 'manual');
		document.body.appendChild(c);
		const promote = () => { if (!canPopover) return; try { c.hidePopover(); } catch (e) {} try { c.showPopover(); } catch (e) {} };
		promote();
		const setPos = (x, y) => { c.style.transform = 'translate(' + x + 'px,' + y + 'px)'; };
		window.addEventListener('mousemove', (e) => setPos(e.clientX, e.clientY), true);
		window.addEventListener('mousedown', (e) => {
			c.classList.add('down');
			const r = document.createElement('div');
			r.className = '__ov_ripple__';
			r.style.left = e.clientX + 'px';
			r.style.top = e.clientY + 'px';
			r.style.animation = '__ov_ripple_kf .5s ease-out forwards';
			if (canPopover) r.setAttribute('popover', 'manual');
			document.body.appendChild(r);
			if (canPopover) { try { r.showPopover(); } catch (e) {} }
			promote(); // keep the arrow above the ripple
			setTimeout(() => { try { r.remove(); } catch (e) {} }, 520);
		}, true);
		window.addEventListener('mouseup', () => c.classList.remove('down'), true);
		// Re-promote the cursor above any newly-opened overlay (dialog / menu / select panel / native <dialog>).
		if (canPopover) {
			const OVSEL = '.cdk-overlay-pane,.cdk-overlay-backdrop,.cdk-overlay-container,mat-dialog-container,.mat-mdc-dialog-container,.mat-mdc-menu-panel,.mat-mdc-select-panel,dialog';
			let scheduled = false;
			const schedule = () => { if (scheduled) return; scheduled = true; requestAnimationFrame(() => { scheduled = false; promote(); }); };
			const mo = new MutationObserver((muts) => {
				for (const m of muts) for (const n of m.addedNodes) {
					if (n.nodeType === 1 && (n.matches?.(OVSEL) || n.querySelector?.(OVSEL))) { schedule(); return; }
				}
			});
			mo.observe(document.documentElement, { childList: true, subtree: true });
		}
	};
	if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build, { once: true });
	else build();
}

// ---------- Focus effect state ----------
// Playwright's WebM starts when the filmed page is created, so a wall-clock stamp taken just before
// that (videoT0) turns Date.now() into a position in the take. Flows that opt in with
// clickSelector({ zoom: true }) leave their clicks here for the post-processing step.
let videoT0 = 0;
let videoTrimStart = 0;
const focusClicks = [];
const elapsed = () => (Date.now() - videoT0) / 1000;
const startVideoHere = (lead = 0.3) => { videoTrimStart = Math.max(0, elapsed() - lead); };

// ---------- Cursor motion helpers ----------
let cursorPos = { x: Math.round(WIDTH / 2), y: Math.round(HEIGHT / 2) };
const easeInOutQuad = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);

// Parks the cursor at screen centre so it is visible before the first interaction.
async function parkCursor(page) {
	cursorPos = { x: Math.round(WIDTH / 2), y: Math.round(HEIGHT / 2) };
	await page.mouse.move(cursorPos.x, cursorPos.y);
	await page.waitForTimeout(P(150));
}
// Eased glide from the tracked position to (x,y); many small mouse.move steps make the injected
// cursor follow smoothly. Duration scales with distance (and PACE) and is kept by the clock, because a
// busy meeting page answers each mouse.move late.
async function moveCursor(page, x, y, { duration } = {}) {
	x = Math.round(x);
	y = Math.round(y);
	const from = cursorPos;
	const dist = Math.hypot(x - from.x, y - from.y);
	if (dist < 1) { cursorPos = { x, y }; return; }
	const dur = P(duration ?? Math.max(260, Math.min(1100, dist * 1.15)));
	const startedAt = Date.now();
	for (let progress = 0; progress < 1; ) {
		await page.waitForTimeout(10);
		progress = Math.min(1, (Date.now() - startedAt) / dur);
		const t = easeInOutQuad(progress);
		await page.mouse.move(Math.round(from.x + (x - from.x) * t), Math.round(from.y + (y - from.y) * t));
	}
	cursorPos = { x, y };
}
// Presses the mouse at one point, glides to another and releases it there.
async function dragCursor(page, from, to) {
	await moveCursor(page, from.x, from.y);
	await page.waitForTimeout(P(350));
	await page.mouse.down();
	await moveCursor(page, to.x, to.y, { duration: 1500 });
	await page.mouse.up();
}
// Glides to an element's centre, then performs a real click (dispatches the mouse events the
// injected cursor animates). Uses locator.click for actionability so the click is reliable.
// `zoom: true` also logs the click for the focus effect (zoom + soft background blur, applied in
// post by renderFocusVideo); `focusOn` is a selector of a larger region to keep sharp instead of
// the target itself (e.g. the whole menu a menu item belongs to).
async function clickSelector(page, selector, { zoom = false, focusOn, ...motion } = {}) {
	const el = page.locator(selector).first();
	await el.waitFor({ state: 'visible', timeout: TIMEOUT });
	await el.scrollIntoViewIfNeeded().catch(() => {});
	const box = await el.boundingBox();
	const glideAt = elapsed();
	if (box) await moveCursor(page, box.x + box.width / 2, box.y + box.height / 2, motion);
	await page.waitForTimeout(P(120));
	const focusBox = focusOn ? await page.locator(focusOn).first().boundingBox() : null;
	await el.click({ delay: 70 });
	if (zoom && box) focusClicks.push({ glideAt, clickAt: elapsed(), box: focusBox ?? box });
	await page.waitForTimeout(P(220));
}
// Glides to a field and focuses it, clears any prefilled value (e.g. the room wizard defaults to
// "Room"), then types with a per-key delay for a natural typing effect. Uses a force click: an
// EMPTY Material form field renders its floating label over the input's centre, so a normal click
// hit-tests the label (a non-descendant) and never lands — force dispatches the real mouse events
// the cursor animates while still focusing the input.
async function typeText(page, selector, text) {
	const el = page.locator(selector).first();
	await el.waitFor({ state: 'visible', timeout: TIMEOUT });
	await el.scrollIntoViewIfNeeded().catch(() => {});
	const box = await el.boundingBox();
	if (box) await moveCursor(page, box.x + box.width / 2, box.y + box.height / 2);
	await page.waitForTimeout(P(120));
	await el.click({ delay: 70, force: true });
	await page.keyboard.press('ControlOrMeta+a');
	await page.keyboard.press('Delete');
	await page.keyboard.type(text, { delay: 55 });
	await page.waitForTimeout(P(200));
}

// ---------- Shared meeting helpers (mirror meet-screenshots) ----------
const FAKE_MEDIA_ARGS = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const ASSET_VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v', 'mkv'];
const ASSET_IMAGE_EXTS = ['jpg', 'jpeg', 'png', 'webp'];
// Resolves a roster file name to the best asset on disk by BASENAME, PREFERRING a video (real
// movement) over a static image — so dropping `<name>.mp4` into assets/ upgrades a portrait
// automatically, and a missing video falls back to the image. Returns { path, isVideo } or null.
function resolveAsset(file) {
	const base = file.replace(/\.[^.]+$/, '');
	const dir = `${SKILL_DIR}assets/`;
	for (const ext of ASSET_VIDEO_EXTS) {
		if (existsSync(`${dir}${base}.${ext}`)) return { path: `${dir}${base}.${ext}`, isVideo: true };
	}
	for (const ext of [file.split('.').pop().toLowerCase(), ...ASSET_IMAGE_EXTS]) {
		if (existsSync(`${dir}${base}.${ext}`)) return { path: `${dir}${base}.${ext}`, isVideo: false };
	}
	return null;
}
// Builds (and caches) the Y4M fed to Chromium's fake camera. A VIDEO asset is decoded frame-by-frame
// (capped by ASSET_* flags) so the tile shows real motion — Chromium loops the Y4M at its end. A
// static image loops a 1s still, as before. Y4M is raw/uncompressed, hence the modest video caps.
const y4mCache = new Map();
function sampleY4mFor(file) {
	if (y4mCache.has(file)) return y4mCache.get(file);
	const asset = resolveAsset(file);
	if (!asset) {
		console.warn(`Sample asset for '${file}' not found in assets/; using default fake camera.`);
		y4mCache.set(file, null);
		return null;
	}
	const out = `${tmpdir()}/meet-sample-${file.replace(/[^a-z0-9]/gi, '_')}.y4m`;
	let result = null;
	try {
		const args = asset.isVideo
			? ['-y', '-i', asset.path, '-an', '-t', String(ASSET_SECONDS), '-r', String(ASSET_FPS),
				'-vf', `scale=${ASSET_WIDTH}:-2,format=yuv420p`, '-pix_fmt', 'yuv420p', out]
			: ['-y', '-loop', '1', '-i', asset.path, '-t', '1', '-r', '10',
				'-vf', 'scale=1280:-2,format=yuv420p', '-pix_fmt', 'yuv420p', out];
		execFileSync('ffmpeg', args, { stdio: 'ignore' });
		result = out;
	} catch (e) {
		console.warn(`Sample asset '${asset.path}' could not be transcoded (${String(e.message || e).split('\n')[0]}); using default fake camera.`);
	}
	y4mCache.set(file, result);
	return result;
}
async function launchCamBrowser(file) {
	const y4m = sampleY4mFor(file);
	const args = [...FAKE_MEDIA_ARGS, ...(y4m ? [`--use-file-for-fake-video-capture=${y4m}`] : [])];
	return chromium.launch({ headless: !HEADED, args });
}
// A meeting participant in its own browser+context. record/cursor turn on video capture + the
// synthetic cursor for the one participant whose view we film; authed reuses the logged-in session
// (for flows that act as an admin AND publish a camera, e.g. the room-lifecycle flow).
async function newParticipant(theme, file, { record = false, cursor = false, authed = false } = {}) {
	const browser = await launchCamBrowser(file);
	const context = await browser.newContext({
		viewport: { width: WIDTH, height: HEIGHT },
		deviceScaleFactor: SCALE,
		colorScheme: theme,
		permissions: ['camera', 'microphone'],
		...(record ? { recordVideo: { dir: VIDEO_TMP, size: { width: WIDTH, height: HEIGHT } } } : {}),
		...(authed && storageState ? { storageState } : {})
	});
	await context.addInitScript((t) => { try { localStorage.setItem('ovMeet-theme', t); } catch {} }, theme);
	if (cursor) await context.addInitScript(installCursor);
	const createdAt = Date.now();
	return { browser, context, page: await context.newPage(), createdAt };
}
// Fast (non-filmed) join used for background participants: fill lobby name, then join.
async function joinMeeting(page, url, { name } = {}) {
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#participant-name-input', { state: 'visible', timeout: TIMEOUT });
	await page.fill('#participant-name-input', name);
	await page.click('#participant-name-submit');
	await page.waitForSelector('#join-button', { state: 'visible', timeout: TIMEOUT });
	await page.click('#join-button');
	await page.waitForSelector('#layout-container', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('#media-buttons-container', { state: 'visible', timeout: TIMEOUT });
}
const remoteTiles = (page, n) =>
	page.waitForFunction((k) => document.querySelectorAll('.OV_stream_video.remote').length >= k, n, { timeout: TIMEOUT });

// ---------- Live captions helpers (enable-captions flow) ----------
// Live captions are gated by the backend global flag (MEET_CAPTIONS_ENABLED) and an AI captions
// assistant. This stubs the three internal-API endpoints on the FILMED page so the captions button
// renders ENABLED (not DISABLED_WITH_WARNING) and enable() resolves without a real AI backend —
// exactly the seam the e2e captions.helper.ts uses. MUST run before the page navigates (the global
// captions config is fetched during app bootstrap).
async function mockCaptionsBackend(page) {
	await page.route('**/internal-api/*/config/captions', async (route) => {
		if (route.request().method() !== 'GET') return route.continue();
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ enabled: true }) });
	});
	await page.route('**/internal-api/*/ai/assistants', async (route) => {
		if (route.request().method() !== 'POST') return route.continue();
		await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ id: 'demo-captions-assistant', status: 'active' }) });
	});
	await page.route('**/internal-api/*/ai/assistants/*', async (route) => {
		if (route.request().method() !== 'DELETE') return route.continue();
		await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
	});
}

// The fake camera publishes a tone, not speech, so no real transcription is ever produced. Instead we
// push caption entries straight into the singleton MeetingCaptionsService's `_captions` signal via
// the Angular debug API (window.ng, present because the served bundle is a non-optimized development
// build with unmangled identifiers). The <ov-meeting-captions> footer renders them for real —
// including the enter/active animations keyed by caption id.
async function setCaptions(page, captions) {
	await page.evaluate((caps) => {
		const ng = window.ng;
		if (!ng?.getComponent) return false;
		let svc = null, comp = null;
		for (const sel of ['ov-meeting-custom-layout', 'ov-meeting']) {
			const el = document.querySelector(sel);
			if (!el) continue;
			const c = ng.getComponent(el);
			if (c?.captionsService?._captions) { svc = c.captionsService; comp = c; break; }
		}
		if (!svc) return false;
		svc._captions.set(caps);
		try { ng.applyChanges(comp); } catch (e) {}
		return true;
	}, captions);
}
// Plays a scripted monologue as if one participant were speaking: each sentence is revealed word by word
// as the interim segment of the speaker's caption, then finalized, as the captions service does.
async function playCaptionScript(page, sentences, speakerName, color) {
	const speaker = { id: 'demo-caption', participantIdentity: speakerName, participantName: speakerName, participantColor: color, trackId: 'demo-track' };
	const segments = [];
	const show = (segment) => setCaptions(page, [{ ...speaker, segments: [...segments, segment] }]);
	for (const [s, sentence] of sentences.entries()) {
		const words = sentence.split(' ');
		for (let w = 1; w <= words.length; w++) {
			await show({ id: `segment-${s}`, text: words.slice(0, w).join(' '), isFinal: false });
			await page.waitForTimeout(P(150));
		}
		const segment = { id: `segment-${s}`, text: sentence, isFinal: true };
		await show(segment);
		segments.push(segment);
		await page.waitForTimeout(P(1100));
	}
}

// ---------- Focus effect: zoom in on a click, softly blurring everything around it ----------
const FOCUS_ZOOM = 1.7; // magnification at the peak
const FOCUS_IN = 0.8; // seconds to ease in, from the moment the cursor starts gliding to the target
const FOCUS_OUT = 0.9; // seconds to ease back out
const FOCUS_HOLD = 1.5; // seconds to stay zoomed after the last click
const FOCUS_BLUR = 4; // gaussian sigma of the background at the peak
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// A span eases a zoom onto `box` between `start` and `end` (seconds into the clip) while the rest of
// the frame softly blurs. The clicks a flow logged become one span covering all of them.
function spansFromClicks(clicks, trimStart) {
	if (!clicks.length) return [];
	const x0 = Math.min(...clicks.map((c) => c.box.x));
	const y0 = Math.min(...clicks.map((c) => c.box.y));
	const x1 = Math.max(...clicks.map((c) => c.box.x + c.box.width));
	const y1 = Math.max(...clicks.map((c) => c.box.y + c.box.height));
	return [{
		start: Math.max(0, clicks[0].glideAt - trimStart - 0.15),
		end: clicks.at(-1).clickAt - trimStart + FOCUS_HOLD,
		zoom: FOCUS_ZOOM,
		box: { x: x0, y: y0, width: x1 - x0, height: y1 - y0 }
	}];
}

// Re-encodes a video from `trimStart` on, applying the focus spans one after another (they must not
// overlap). Each span fades a blurred copy of the frame in everywhere except a feathered window on
// its box, so the target stays sharp, and eases the zoom with the same smoothstep ramp, so the two
// move together. Times in the filters are seconds into the trimmed clip.
function renderFocusVideo(src, outPath, trimStart, spans, crop) {
	const encode = ['-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', String(CRF), '-pix_fmt', 'yuv420p',
		'-r', String(FPS), '-movflags', '+faststart', '-an'];
	if (!spans.length) {
		const vf = crop ? `crop=${crop.width}:${crop.height}:${crop.x}:${crop.y}` : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
		execFileSync('ffmpeg', ['-y', '-ss', String(trimStart), '-i', src, '-vf', vf, ...encode, outPath], { stdio: 'ignore' });
		return;
	}
	spans = [...spans].sort((a, b) => a.start - b.start);
	const duration = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', src]).toString()) - trimStart;
	const ramp = (t, span, n) => {
		const [r, sm] = [2 * n, 2 * n + 1];
		return `st(${r},clip(min((${t}-${span.start})/${FOCUS_IN},(${span.end}-${t})/${FOCUS_OUT}),0,1));st(${sm},ld(${r})*ld(${r})*(3-2*ld(${r})))`;
	};
	const inputs = ['-ss', String(trimStart), '-i', src];
	const graph = [`[0:v]fps=${FPS},setpts=PTS-STARTPTS,format=gbrp[v0]`];
	const centers = [];

	spans.forEach((span, n) => {
		const { x, y, width, height } = span.box;
		const [fx, fy] = [x + width / 2, y + height / 2];
		const [rx, ry] = [width / 2 + 120, height / 2 + 100];
		// The zoom window stays inside the frame, so a target near an edge sits off-centre rather than cropped.
		centers.push([clamp(fx, WIDTH / (2 * span.zoom), WIDTH - WIDTH / (2 * span.zoom)), clamp(fy, HEIGHT / (2 * span.zoom), HEIGHT - HEIGHT / (2 * span.zoom))]);

		const mask = `${VIDEO_TMP}/focus-mask-${n}.png`;
		const superellipse = `pow(pow(abs((X-${fx})/${rx}),4)+pow(abs((Y-${fy})/${ry}),4),0.25)`;
		execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', `color=c=black:s=${WIDTH}x${HEIGHT},format=gray,geq=lum='255*clip((1.3-${superellipse})/0.5,0,1)'`,
			'-frames:v', '1', mask], { stdio: 'ignore' });
		inputs.push('-loop', '1', '-framerate', String(FPS), '-t', String(duration), '-i', mask);

		graph.push(
			`[v${n}]split=3[a${n}][b${n}][c${n}]`,
			`[b${n}]gblur=sigma=${FOCUS_BLUR}:steps=2[blur${n}]`,
			`[a${n}][blur${n}]blend=all_expr='${ramp('T', span, 0)};A*(1-ld(1))+B*ld(1)'[dim${n}]`,
			`[${n + 1}:v]format=gbrp[mask${n}]`,
			`[dim${n}][c${n}][mask${n}]maskedmerge[v${n + 1}]`
		);
	});

	// Between two spans the zoom is back at 1, so switching the centre at their midpoint is invisible.
	const at = (axis) => centers.reduceRight((rest, c, n) => (rest === null ? `${c[axis] * 2}` : `if(lt(on/${FPS},${(spans[n].end + spans[n + 1].start) / 2}),${c[axis] * 2},${rest})`), null);
	const zoomExpr = spans.map((span, n) => ramp(`on/${FPS}`, span, n)).join(';') + ';1' + spans.map((span, n) => `+(${span.zoom}-1)*ld(${2 * n + 1})`).join('');
	graph.push(`[v${spans.length}]format=yuv420p,scale=${WIDTH * 2}:${HEIGHT * 2}:flags=bicubic,zoompan=` +
		`z='${zoomExpr}':x='clip(${at(0)}-iw/zoom/2,0,iw-iw/zoom)':y='clip(${at(1)}-ih/zoom/2,0,ih-ih/zoom)':` +
		`d=1:s=${WIDTH}x${HEIGHT}:fps=${FPS}[out]`);

	execFileSync('ffmpeg', ['-y', ...inputs, '-filter_complex', graph.join(';'), '-map', '[out]', '-t', String(duration), ...encode, outPath], { stdio: 'ignore' });
}

// ---------- ffmpeg transcode (WebM -> requested format) ----------
function transcodeVideo(srcWebm, relNoExt, { trimStart = 0, clicks = [], crop } = {}) {
	const outPath = `${OUT}/${relNoExt}.${EXT}`;
	if (FORMAT === 'mp4' && (trimStart > 0 || clicks.length || crop)) {
		renderFocusVideo(srcWebm, outPath, trimStart, spansFromClicks(clicks, trimStart), crop);
		return `${relNoExt}.${EXT}`;
	}
	let args;
	if (FORMAT === 'webm') {
		args = ['-y', '-i', srcWebm, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String(CRF), '-r', String(FPS), '-an', outPath];
	} else if (FORMAT === 'gif') {
		args = ['-y', '-i', srcWebm, '-vf',
			`fps=${Math.min(FPS, 18)},scale=${GIFW}:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer`,
			outPath];
	} else if (FORMAT === 'webp') {
		args = ['-y', '-i', srcWebm, '-vf', `fps=${FPS},scale=${GIFW}:-1:flags=lanczos`, '-c:v', 'libwebp_anim', '-loop', '0', '-q:v', String(QUALITY), '-an', outPath];
	} else {
		// mp4 (H.264): yuv420p + even dimensions + faststart = plays inline everywhere.
		args = ['-y', '-i', srcWebm, '-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', String(CRF),
			'-pix_fmt', 'yuv420p', '-r', String(FPS), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-movflags', '+faststart', '-an', outPath];
	}
	execFileSync('ffmpeg', args, { stdio: 'ignore' });
	return `${relNoExt}.${EXT}`;
}

// ---------- Seeded flows: an empty backend, seeded per take and emptied after it ----------
// The lists in the docs clips show only what the flow seeds, so these flows run on an empty stack
// (checked by assertEmptyBackend before anything runs) and resetBackend may delete everything new.
async function listUsers() {
	const res = await fetch(`${API}/users?maxItems=100`, { headers: { Authorization: `Bearer ${token}` } });
	if (!res.ok) throw new Error(`listUsers failed: ${res.status}`);
	return (await res.json()).users ?? [];
}
async function assertEmptyBackend() {
	const rooms = await listRooms(token);
	const users = (await listUsers()).filter((u) => u.userId !== USER);
	if (rooms.length || users.length) {
		throw new Error(`seeded flows need an empty backend, and ${APP} has ${rooms.length} room(s) and ${users.length} extra user(s): ` +
			'run them on an isolated stack (./meet.sh stack up docs, then ./meet.sh stack run docs -- node ...)');
	}
}
async function resetBackend() {
	await deleteRooms(token, (await listRooms(token)).map((r) => r.roomId));
	for (const u of await listUsers()) {
		if (u.userId !== USER) await fetch(`${API}/users/${encodeURIComponent(u.userId)}`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
	}
}
// `members` join the first room; its members list shows the last one first.
async function seed({ rooms = [], users = [], members = [] }) {
	const created = [];
	for (const n of rooms) created.push(await createRoom(token, n));
	if (rooms.length) await waitForRoomCount(token, rooms.length);
	for (const member of members) {
		const res = await fetch(`${API}/rooms/${created[0].roomId}/members`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
			body: JSON.stringify(member)
		});
		if (!res.ok) throw new Error(`addMember failed: ${res.status} ${await res.text()}`);
	}
	for (const [userId, name] of users) {
		const res = await fetch(`${API}/users`, {
			method: 'POST',
			headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
			body: JSON.stringify({ userId, name, role: 'room_member', password: 'demo-pass-123' })
		});
		if (!res.ok) throw new Error(`createUser failed: ${res.status} ${await res.text()}`);
	}
}
async function createApiKey() {
	const res = await fetch(`${INTERNAL}/api-keys`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
	if (!res.ok) throw new Error(`createApiKey failed: ${res.status}`);
	return (await res.json()).key;
}
async function deleteApiKeys() {
	await fetch(`${INTERNAL}/api-keys`, { method: 'DELETE', headers: { Authorization: `Bearer ${token}` } });
}
// The Embedded page of a new install: no API key and no webhook.
async function freshEmbeddedPage() {
	await deleteApiKeys();
	const headers = { Authorization: `Bearer ${token}` };
	const { webhooks } = await (await fetch(`${API}/webhooks`, { headers })).json();
	for (const { webhookId } of webhooks) await fetch(`${API}/webhooks/${webhookId}`, { method: 'DELETE', headers });
}
async function openRowMenu(page, optionSelector) {
	await clickSelector(page, '[id^="more-actions-btn-"]');
	await page.waitForTimeout(P(700));
	await clickSelector(page, optionSelector);
}
// Opens a console list and starts the clip once its rows are in, so no take begins on a blank page.
async function startOnList(page, route, marker) {
	await page.goto(`${APP}/${route}`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector(marker, { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('[id*="actions-cell-"]', { state: 'visible', timeout: TIMEOUT }).catch(() => {});
	await page.waitForTimeout(P(500));
	startVideoHere(0.2);
	await parkCursor(page);
	await page.waitForTimeout(P(1100));
}
const DIALOG = '.mat-mdc-dialog-container';
async function driveAccessRoom(page) {
	await startOnList(page, 'rooms', '#rooms-table');
	// The access button opens a new tab, and Playwright records each page apart: keep the take in one tab.
	await page.evaluate(() => { window.open = (u) => { location.assign(u); return null; }; });
	await clickSelector(page, '[id^="access-room-btn-"]');
	await page.waitForSelector('#participant-name-input', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1200));
	if (!(await page.locator('#participant-name-input').inputValue().catch(() => ''))) await typeText(page, '#participant-name-input', 'Admin');
	await clickSelector(page, '#participant-name-submit');
	await page.waitForSelector('#join-button', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1500));
	await clickSelector(page, '#join-button');
	await page.waitForSelector('#layout-container', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('#media-buttons-container', { state: 'visible', timeout: TIMEOUT });
	await remoteTiles(page, 1).catch(() => {});
	await page.waitForTimeout(P(3000));
}
async function driveDeleteRoom(page) {
	await startOnList(page, 'rooms', '#rooms-table');
	await openRowMenu(page, '[id^="delete-room-btn-"]');
	await page.waitForSelector(DIALOG, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1200));
	await clickSelector(page, `${DIALOG} .confirm-button`);
	await page.waitForTimeout(P(2600));
}
async function driveRemoveMember(page) {
	const [room] = await listRooms(token);
	await startOnList(page, `rooms/${room.roomId}?tab=members`, '#members-table');
	await openRowMenu(page, '[id^="delete-member-btn-"]');
	await page.waitForSelector(DIALOG, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1200));
	await clickSelector(page, `${DIALOG} .confirm-button`);
	await page.waitForTimeout(P(2600));
}
async function driveUpdateRoomStatus(page) {
	await startOnList(page, 'rooms', '#rooms-table');
	await openRowMenu(page, '[id^="toggle-room-status-btn-"]');
	await page.waitForTimeout(P(2600));
}
async function driveShareLink(page) {
	await startOnList(page, 'rooms', '#rooms-table');
	await openRowMenu(page, '[id^="share-link-btn-"]');
	await page.waitForSelector(DIALOG, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1000));
	await clickSelector(page, `${DIALOG} mat-radio-button:has-text("Anonymous Moderator")`);
	await page.waitForTimeout(P(700));
	await clickSelector(page, `${DIALOG} .generate-button`);
	await page.waitForSelector(`${DIALOG} .copy-button`, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	await clickSelector(page, `${DIALOG} .copy-button`);
	await page.waitForTimeout(P(1800));
}
async function driveCreateUser(page) {
	await startOnList(page, 'users', '#users-table');
	await clickSelector(page, '#create-user-btn');
	await page.waitForSelector('input[formcontrolname="userId"]', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(800));
	await typeText(page, 'input[formcontrolname="userId"]', 'olivia_brooks');
	await typeText(page, 'input[formcontrolname="name"]', 'Olivia Brooks');
	await clickSelector(page, 'mat-select[formcontrolname="role"]');
	await page.waitForSelector('mat-option', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(600));
	await clickSelector(page, 'mat-option:has-text("Room Member")');
	await page.waitForTimeout(P(600));
	await typeText(page, 'input[formcontrolname="password"]', 'demo-pass-123');
	await page.waitForTimeout(P(700));
	await clickSelector(page, 'button.primary-button:has-text("Create User")');
	await page.waitForURL((u) => !u.pathname.includes('/users/new'), { timeout: TIMEOUT }).catch(() => {});
	await page.waitForTimeout(P(2800));
}
async function driveDeleteUser(page) {
	await startOnList(page, 'users', '#users-table');
	await clickSelector(page, '[id^="delete-user-btn-"]:not([disabled])');
	await page.waitForSelector(DIALOG, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1200));
	await clickSelector(page, `${DIALOG} .confirm-button`);
	await page.waitForTimeout(P(2600));
}
async function driveResetUserPassword(page) {
	await startOnList(page, 'users', '#users-table');
	await clickSelector(page, '[id^="reset-password-btn-"]:not([disabled])');
	await page.waitForSelector(DIALOG, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	await clickSelector(page, `${DIALOG} .generate-btn`);
	await page.waitForTimeout(P(1200));
	await clickSelector(page, `${DIALOG} .primary-button`);
	await page.waitForTimeout(P(2800));
}
async function driveUpdateUserRole(page) {
	await startOnList(page, 'users', '#users-table');
	await clickSelector(page, '[id^="update-role-btn-"]:not([disabled])');
	await page.waitForSelector(DIALOG, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	await clickSelector(page, `${DIALOG} mat-select`);
	await page.waitForSelector('mat-option', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(600));
	await clickSelector(page, 'mat-option:has-text("Room Manager")');
	await page.waitForTimeout(P(900));
	await clickSelector(page, `${DIALOG} .primary-button`);
	await page.waitForTimeout(P(2800));
}

// ---------- Flow drivers (the cursor-guided scripts) ----------
async function driveAddMember(page) {
	const [room] = await listRooms(token);
	await page.goto(`${APP}/rooms/${room.roomId}`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('[role="tab"]:has-text("Room Members")', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(800));
	startVideoHere(0.2);
	await parkCursor(page);
	await page.waitForTimeout(P(900));
	await clickSelector(page, '[role="tab"]:has-text("Room Members")');
	await page.waitForSelector('#members-table', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	await clickSelector(page, 'ov-room-members-list button:has-text("Add Member")');
	await page.waitForSelector('mat-radio-button[value="identified_guest"]', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	await clickSelector(page, 'mat-radio-button[value="identified_guest"]');
	await page.waitForTimeout(P(700));
	await typeText(page, 'input[formcontrolname="memberName"]', 'Alice Turner');
	await page.waitForTimeout(P(600));
	await clickSelector(page, 'mat-select[formcontrolname="role"]');
	await page.waitForSelector('mat-option', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(600));
	await clickSelector(page, 'mat-option:has-text("Speaker")');
	await page.waitForTimeout(P(1000));
	await clickSelector(page, 'button.submit-button');
	await page.waitForSelector('#members-table', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(3000));
}
async function driveGenerateApiKey(page) {
	await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
	await page.goto(`${APP}/embedded`, { waitUntil: 'domcontentloaded' });
	const generate = 'button:has-text("Generate API Key")';
	await page.waitForSelector(generate, { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(600));
	startVideoHere(0.2);
	await parkCursor(page);
	await page.waitForTimeout(P(600));
	await clickSelector(page, generate);
	await page.waitForSelector('#revoke-key-btn', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1400));
	await clickSelector(page, 'button:has-text("Copy")');
	await page.waitForTimeout(P(2000));
}
// Sends "Create a room" from the API reference served by the deployment, with the key typed as
// 'meet-api-key' and swapped for a real one on the way out. Returns the crop around the request panel.
async function driveRestApiTest(page) {
	const key = await createApiKey();
	await page.route('**/api/v1/rooms', (route) =>
		route.continue({ headers: { ...route.request().headers(), 'x-api-key': key } })
	);
	await page.goto(`${APP}/api/v1/docs/#/operations/roomCreate`, { waitUntil: 'domcontentloaded' });
	const send = page.locator('button:has-text("Send API Request")').first();
	await send.waitFor({ state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(3000);
	// The request editor holds the reference's generated example; broadcast is switched off in it, as the
	// example enables it without a destination.
	const body = page.locator('textarea').first();
	const options = JSON.parse(await body.inputValue());
	if (options.config?.broadcast) options.config.broadcast = { enabled: false };
	await body.fill(JSON.stringify(options, null, 2));
	await body.evaluate((editor) => editor.blur());
	await page.locator('text="Parameters"').first().click(); // collapsed, to leave room for the response
	await page.addStyleTag({ content: '[class*="search"], [class*="Search"] { display: none !important; }' });
	const auth = await send.evaluate((button) => {
		let panel = button;
		while (panel && !panel.textContent.includes('X-API-KEY')) panel = panel.parentElement;
		panel.scrollIntoView({ block: 'start' });
		window.scrollBy(0, -40);
		const { x, y, width } = panel.getBoundingClientRect();
		return { x, y, width };
	});
	await page.waitForTimeout(800);
	const crop = { x: Math.round(auth.x - 33), y: Math.max(0, Math.round(auth.y - 40)), width: 566, height: 644 };
	startVideoHere(0.1);
	await moveCursor(page, auth.x + 260, auth.y - 15, { duration: 1 });
	await page.waitForTimeout(P(600));
	await typeText(page, 'input[aria-label="X-API-KEY"]', 'meet-api-key');
	await page.waitForTimeout(P(600));
	await clickSelector(page, 'button:has-text("Send API Request")');
	await page.waitForSelector('text=201 Created', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(2400));
	await deleteApiKeys();
	return { crop };
}
// The browser window around the page: tab strip and address bar, as an image.
async function browserBar(browser, tabs, url) {
	const context = await browser.newContext({ viewport: { width: 1918, height: 87 } });
	const page = await context.newPage();
	const favicon = `data:image/svg+xml;base64,${Buffer.from(
		'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#9aa0a6"><circle cx="12" cy="12" r="10"/></svg>'
	).toString('base64')}`;
	const meetLogo = await fetch(`${APP}/favicon.ico`).then(async (r) =>
		r.ok && r.headers.get('content-type')?.startsWith('image/') ? `data:${r.headers.get('content-type')};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}` : favicon
	);
	const tab = ({ title, meet }, i) => `
		<div class="tab ${i === tabs.length - 1 ? 'active' : ''}" style="left:${38 + i * 238}px">
			<img src="${meet ? meetLogo : favicon}"><span>${title}</span><b>✕</b>
		</div>`;
	const [host, ...rest] = url.split('/');
	await page.setContent(`<style>
		body { margin:0; width:1918px; height:87px; background:#1f1f20; font:14px Ubuntu, sans-serif; color:#e3e3e3; overflow:hidden; position:relative; }
		div, span, b, img { position:absolute; white-space:nowrap; }
		.bar { left:0; top:40px; width:1918px; height:47px; background:#3c3c3c; }
		.tab { top:6px; width:231px; height:34px; border-radius:10px 10px 0 0; }
		.tab.active { background:#3c3c3c; }
		.tab img { left:16px; top:9px; width:16px; height:16px; }
		.tab span { left:40px; top:9px; }
		.tab b { right:10px; top:9px; font-weight:400; font-size:12px; }
		.omni { left:118px; top:46px; width:1645px; height:34px; border-radius:17px; background:#282828; }
		.icon { top:52px; font-size:19px; }
	</style>
	<div style="left:4px;top:6px;width:28px;height:28px;border-radius:9px;background:#333;text-align:center;line-height:26px">⌄</div>
	${tabs.map(tab).join('')}
	<div style="left:${44 + tabs.length * 238}px;top:8px;font-size:22px">+</div>
	<div style="left:1828px;top:10px">▁</div><div style="left:1861px;top:12px">❐</div><div style="left:1894px;top:10px">✕</div>
	<div class="bar"></div><div class="omni"></div>
	<div class="icon" style="left:12px">←</div><div class="icon" style="left:49px;color:#777">→</div><div class="icon" style="left:84px">⟳</div>
	<div style="left:128px;top:55px;width:14px;height:14px;border:1px solid #ccc;border-radius:50%;text-align:center;line-height:14px;font-size:11px">i</div>
	<div style="left:155px;top:55px">${host}<span style="position:static;color:#a0a0a0">/${rest.join('/')}</span></div>
	<div class="icon" style="left:1733px">☆</div>
	<div style="left:1773px;top:47px;width:101px;height:32px;border-radius:16px;background:#2b2b2b;line-height:32px;text-align:center">🕶 Incognito</div>
	<div class="icon" style="left:1891px">⋮</div>`);
	const png = `${VIDEO_TMP}/bar-${tabs.length}.png`;
	await page.screenshot({ path: png });
	await context.close();
	return png;
}
async function driveEmbedUrl(page) {
	const [room] = await listRooms(token);
	const full = await getRoom(token, room.roomId);
	const url = full.access.anonymous.speaker.url;
	await page.route('http://localhost:8080/main.html', (route) =>
		route.fulfill({
			contentType: 'text/html',
			body: `<title>Join Meeting</title><body style="margin:0;height:100vh;display:grid;place-items:center;background:#f5f5f5">
				<a href="${url}" style="font:600 23px sans-serif;color:#fff;background:#4a45dd;border-radius:8px;padding:19px 56px;text-decoration:none;box-shadow:0 3px 10px #0002">Join Meeting</a>`
		})
	);
	// The lobby at the 125 % browser zoom the clip has always had.
	await page.addInitScript((port) => {
		if (location.port === port) document.addEventListener('DOMContentLoaded', () => (document.documentElement.style.zoom = '1.25'));
	}, new URL(APP).port);
	await page.goto('http://localhost:8080/main.html');
	await page.waitForTimeout(400);
	startVideoHere(0.1);
	await moveCursor(page, 964, 720, { duration: 1 });
	await page.waitForTimeout(P(1100));
	await page.locator('a').hover({ trial: true });
	const box = await page.locator('a').boundingBox();
	await moveCursor(page, box.x + box.width / 2, box.y + box.height / 2);
	await page.waitForTimeout(P(300));
	const openedAt = elapsed();
	await page.click('a');
	await page.waitForSelector('#participant-name-input', { state: 'visible', timeout: TIMEOUT });
	await moveCursor(page, 945, 858, { duration: 300 });
	await page.waitForTimeout(P(2600));
	const browser = page.context().browser();
	const tabs = [{ title: 'Join Meeting' }, { title: 'OpenVidu Meet', meet: true }];
	const before = await browserBar(browser, tabs.slice(0, 1), 'localhost:8080/main.html');
	const after = await browserBar(browser, tabs, `localhost:9080${new URL(url).pathname}`);
	return {
		compose(src, outPath, trimStart) {
			const at = openedAt - trimStart;
			execFileSync('ffmpeg', ['-y', '-ss', String(trimStart), '-i', src, '-i', before, '-i', after, '-filter_complex',
				`[0:v]fps=${FPS},setpts=PTS-STARTPTS,crop=1918:993:0:0,pad=1918:1080:0:87[v];[v][1:v]overlay=0:0:enable='lt(t,${at})'[a];[a][2:v]overlay=0:0:enable='gte(t,${at})'`,
				'-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', String(CRF), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', outPath],
				{ stdio: 'ignore' });
		}
	};
}

// Login (anon flow): the cursor fills the login form and signs in, landing on the console.
async function driveLogin(page) {
	await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#userId-input', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('#login-button', { state: 'visible', timeout: TIMEOUT });
	await parkCursor(page);
	await page.waitForTimeout(P(900));
	await typeText(page, '#userId-input', USER);
	await page.waitForTimeout(P(400));
	await typeText(page, '#password-input', PASSWORD);
	await page.waitForTimeout(P(500));
	await clickSelector(page, '#login-button');
	await page.waitForURL((u) => !u.pathname.includes('/login'), { timeout: TIMEOUT });
	await page.waitForSelector('#nav-list', { state: 'visible', timeout: TIMEOUT }).catch(() => {});
	await page.waitForTimeout(P(2200)); // settle on the console after signing in
}

// UI flows receive the recorded page (already logged in + on a fresh context).
async function driveConsoleTour(page) {
	await page.goto(`${APP}/overview`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#nav-list', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('#nav-link-overview', { state: 'visible', timeout: TIMEOUT });
	await parkCursor(page);
	await page.waitForTimeout(P(1600)); // linger on the overview dashboard
	const stops = [
		['#nav-link-rooms', '#rooms-table'],
		['#nav-link-recordings', 'h1:text-is("Recordings")'],
		['#nav-link-users', '#users-heading'],
		['#nav-link-config', 'h1:has-text("Visual Customization")'],
		['#nav-link-overview', '#nav-link-overview']
	];
	for (const [nav, marker] of stops) {
		await clickSelector(page, nav);
		await page.waitForSelector(marker, { state: 'attached', timeout: TIMEOUT }).catch(() => {});
		await page.waitForTimeout(P(1700));
	}
	await page.waitForTimeout(P(600));
}

async function driveCreateRoom(page) {
	await page.goto(`${APP}/rooms`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#rooms-table', { state: 'attached', timeout: TIMEOUT }).catch(() => {});
	await page.waitForSelector('#create-room-btn', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(500));
	startVideoHere(0.2);
	await parkCursor(page);
	await page.waitForTimeout(P(1100));
	await clickSelector(page, '#create-room-btn'); // -> /rooms/new (basic creation)
	await page.waitForSelector('.wizard-header', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('.room-basic-creation-form input', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(700));
	await typeText(page, '.room-basic-creation-form input', CREATE_ROOM_NAME);
	await page.waitForTimeout(P(600));
	await clickSelector(page, '#create-room-button');
	await page.waitForURL((u) => !u.pathname.includes('/rooms/new'), { timeout: TIMEOUT }).catch(() => {});
	await page.waitForTimeout(P(2400)); // land on the created room / list
}

// Advanced creation: walks every wizard step (details, meeting with limits, recording started by the
// first participant with the speaker layout, room access) and creates the room.
async function driveCreateRoomWizard(page) {
	await page.goto(`${APP}/rooms`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#rooms-table', { state: 'attached', timeout: TIMEOUT }).catch(() => {});
	await page.waitForSelector('#create-room-btn', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(500));
	startVideoHere(0.2);
	await parkCursor(page);
	await page.waitForTimeout(P(900));
	await clickSelector(page, '#create-room-btn');
	await page.waitForSelector('#wizard-advanced-mode-btn', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(600));
	await clickSelector(page, '#wizard-advanced-mode-btn');
	await page.waitForSelector('#wizard-room-name-input', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(400));
	await typeText(page, '#wizard-room-name-input', 'Product Team');
	await page.keyboard.press('Enter');
	await page.waitForTimeout(P(500));
	await page.waitForSelector('#room-feature-max-participants', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(500));
	await typeText(page, '#room-feature-max-participants input', '10');
	await typeText(page, '#room-feature-max-duration input', '60');
	await page.waitForTimeout(P(700));
	await clickSelector(page, '#wizard-next-btn');
	await page.waitForSelector('#recording-trigger-section', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	await clickSelector(page, '#recording-trigger-when_first_participant_joins');
	await page.waitForTimeout(P(900));
	await clickSelector(page, '#recording-layout-section .layout-tile:has-text("Speaker")');
	await page.waitForTimeout(P(900));
	await clickSelector(page, '#wizard-next-btn');
	await page.waitForSelector('text=Allow live broadcast', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1200));
	await clickSelector(page, '#wizard-next-btn');
	await page.waitForSelector('.room-access-step', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1400));
	await clickSelector(page, '#wizard-finish-btn');
	await page.waitForURL((u) => !u.pathname.includes('/rooms/new'), { timeout: TIMEOUT }).catch(() => {});
	await page.waitForTimeout(P(2400)); // land on the created room
}

// Live flows receive the recorded participant's page, the room url, and the roster.
async function driveJoinMeeting(page, url, roster) {
	await page.goto(url, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#participant-name-input', { state: 'visible', timeout: TIMEOUT });
	startVideoHere(0.2);
	await parkCursor(page);
	await page.waitForTimeout(P(700));
	await typeText(page, '#participant-name-input', roster[0].name);
	await page.waitForTimeout(P(500));
	await clickSelector(page, '#participant-name-submit');
	await page.waitForSelector('#join-button', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1100)); // device preview on the prejoin screen
	await clickSelector(page, '#join-button');
	await page.waitForSelector('#layout-container', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('#media-buttons-container', { state: 'visible', timeout: TIMEOUT });
	await remoteTiles(page, Math.min(roster.length - 1, 4)).catch(() => {});
	await page.waitForTimeout(P(2400)); // settle on the joined room
}

async function driveLiveMeeting(page, url, roster) {
	await joinMeeting(page, url, { name: roster[0].name });
	await remoteTiles(page, Math.min(roster.length - 1, 4));
	await parkCursor(page);
	await page.waitForTimeout(P(900));
	// mic off / on
	await clickSelector(page, '#mic-btn');
	await page.waitForTimeout(P(800));
	await clickSelector(page, '#mic-btn');
	await page.waitForTimeout(P(500));
	// camera off / on
	await clickSelector(page, '#camera-btn');
	await page.waitForTimeout(P(1000));
	await clickSelector(page, '#camera-btn');
	await page.waitForTimeout(P(700));
	// open chat and send a message
	await clickSelector(page, '#chat-panel-btn');
	await page.waitForSelector('#chat-input', { state: 'visible', timeout: TIMEOUT });
	await typeText(page, '#chat-input', 'Hey team — great to see everyone! 👋');
	await clickSelector(page, '#send-btn');
	await page.waitForTimeout(P(900));
	// open participants panel, then close it to end on the video grid
	await clickSelector(page, '#participants-panel-btn');
	await page.waitForSelector('ov-participants-panel', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1500));
	await clickSelector(page, '#participants-panel-btn');
	await page.waitForTimeout(P(1500));
}

// Enable-captions (live, 2 ppl): the filmed moderator turns ON live captions from the toolbar, then
// the remote participant "speaks" — captions stream in word-by-word at the bottom of the screen.
async function driveEnableCaptions(page, url, roster) {
	await mockCaptionsBackend(page); // must precede navigation (captions config is fetched on bootstrap)
	await joinMeeting(page, url, { name: roster[0].name });
	await remoteTiles(page, 1); // the single remote participant (the "speaker")
	await parkCursor(page);
	startVideoHere(0.1);
	await page.waitForTimeout(P(1400));
	// Turn captions on. The captions button is a direct toolbar button for moderators; on a narrow
	// layout it can live inside the more-options menu, so fall back to that.
	const captionsBtn = page.locator('#captions-button').first();
	if (await captionsBtn.isVisible().catch(() => false)) {
		await clickSelector(page, '#captions-button');
	} else {
		await clickSelector(page, '#more-options-btn');
		await page.waitForSelector('.mat-mdc-menu-content', { state: 'visible', timeout: TIMEOUT });
		await clickSelector(page, '#captions-button');
	}
	await page.waitForSelector('.captions-container', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(900));
	// The remote participant speaks; captions are injected into the captions service (see setCaptions).
	await playCaptionScript(
		page,
		[
			'Hi everyone, thanks for joining the call today.',
			'I wanted to show you our new live captions feature.',
			'Everything I say is transcribed here in real time.',
			'It makes our meetings far more accessible for everyone.'
		],
		roster[1].name,
		'#7cc4ff'
	);
	await page.waitForTimeout(P(1600)); // hold on the final caption
}

// Own-video (live, 2 ppl): the floating own video is dropped halfway and settles in the nearest corner,
// is resized from a corner of its own, then docked in the grid and floated again from the Layout tab.
async function driveOwnVideo(page, url, roster) {
	await joinMeeting(page, url, { name: roster[0].name });
	await remoteTiles(page, 1);
	const tile = page.locator('.local_participant.OV_floating');
	await tile.waitFor({ state: 'visible', timeout: TIMEOUT });
	await parkCursor(page);
	await page.waitForTimeout(P(1800)); // settle the 2-person layout
	startVideoHere();
	await page.waitForTimeout(P(700));
	const start = await tile.boundingBox();
	const grab = { x: start.x + start.width / 2, y: start.y + 12 };
	await dragCursor(page, grab, { x: WIDTH * 0.36, y: HEIGHT * 0.3 });
	await page.waitForTimeout(P(1100)); // the glide to the corner
	const placed = await tile.boundingBox();
	const corner = { x: placed.x + placed.width - 4, y: placed.y + placed.height - 4 };
	await dragCursor(page, corner, { x: corner.x + 170, y: corner.y + 96 });
	await page.waitForTimeout(P(900));
	await clickSelector(page, '#more-options-btn');
	await clickSelector(page, '#grid-layout-settings-btn');
	await page.waitForSelector('#own-video-docked', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(700));
	await clickSelector(page, '#own-video-docked', { zoom: true });
	await page.waitForTimeout(P(1700));
	await clickSelector(page, '#own-video-floating');
	await page.waitForTimeout(P(1600));
}

// Start-recording (live, 2 ppl): the clip begins inside the meeting. The moderator opens more options
// and clicks Start recording, both with the zoom + blur focus; the Activities panel then shows the
// recording going from starting to active.
async function driveStartRecording(page, url, roster) {
	await joinMeeting(page, url, { name: roster[0].name });
	await remoteTiles(page, 1);
	await parkCursor(page);
	await page.waitForTimeout(P(1800)); // settle the 2-person layout
	startVideoHere();
	await page.waitForTimeout(P(900));
	await clickSelector(page, '#more-options-btn', { zoom: true });
	await page.waitForSelector('.mat-mdc-menu-content', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(500));
	await clickSelector(page, '#recording-btn', { zoom: true, focusOn: '.mat-mdc-menu-panel' });
	await page.waitForSelector('ov-recording-activity', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(5500)); // linger on the recording state (starting -> active)
}

// Room-lifecycle (authed + own camera): create a room from the empty overview, join it publishing
// the fake camera, then start recording — one continuous take. mark(name) stamps the elapsed time
// at each phase boundary so the runner can split the take into three clips. ctx.addParticipant()
// brings a second person into the meeting for the record phase.
async function driveRoomLifecycle(page, mark, ctx) {
	const ROOM_NAME = 'Weekly Team Sync';
	// ----- Phase 1: create the room from the (empty) overview -----
	await page.goto(`${APP}/overview`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#nav-list', { state: 'visible', timeout: TIMEOUT });
	// Prefer the empty-state "create first room" card; fall back to the populated button.
	const firstCard = page.locator('#create-first-room-button');
	const createEntry = (await firstCard.isVisible().catch(() => false)) ? '#create-first-room-button' : '#create-room-button';
	await parkCursor(page);
	await page.waitForTimeout(P(1300));
	await clickSelector(page, createEntry); // -> /rooms/new (basic creation)
	await page.waitForSelector('.room-basic-creation-form input', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(700));
	await typeText(page, '.room-basic-creation-form input', ROOM_NAME);
	await page.waitForTimeout(P(500));
	await clickSelector(page, '#create-room-button'); // creates + auto-redirects into the room
	await page.waitForURL((u) => u.pathname.includes('/room/'), { timeout: TIMEOUT }).catch(() => {});
	// The redirect lands on the prejoin (a name lobby may appear first for some roles).
	await Promise.race([
		page.waitForSelector('#participant-name-input', { state: 'visible', timeout: TIMEOUT }).catch(() => {}),
		page.waitForSelector('#join-button', { state: 'visible', timeout: TIMEOUT }).catch(() => {})
	]);
	await page.waitForTimeout(P(1000)); // settle on the created-room prejoin
	mark('create');

	// ----- Phase 2: join the room (publishing the camera) -----
	const nameInput = page.locator('#participant-name-input');
	if (await nameInput.isVisible().catch(() => false)) {
		if (!(await nameInput.inputValue().catch(() => ''))) await typeText(page, '#participant-name-input', 'Admin');
		await clickSelector(page, '#participant-name-submit');
	}
	await page.waitForSelector('#join-button', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(1100)); // device preview on the prejoin
	await clickSelector(page, '#join-button');
	await page.waitForSelector('#layout-container', { state: 'visible', timeout: TIMEOUT });
	await page.waitForSelector('#media-buttons-container', { state: 'visible', timeout: TIMEOUT });
	await page.waitForTimeout(P(2200)); // settle in the meeting, own camera publishing
	mark('join');

	// ----- Phase 3: a guest joins, then start recording (more options -> Start recording) -----
	await ctx.addParticipant(); // second participant joins, publishing another mock video
	await remoteTiles(page, 1).catch(() => {}); // wait for the guest's tile to appear
	await page.waitForTimeout(P(1600)); // settle the 2-person layout
	await clickSelector(page, '#more-options-btn');
	await page.waitForSelector('.mat-mdc-menu-content', { state: 'visible', timeout: TIMEOUT });
	await clickSelector(page, '#recording-btn'); // "Start recording" — begins recording directly
	await page.waitForSelector('ov-recording-activity', { state: 'visible', timeout: TIMEOUT }).catch(() => {});
	await page.waitForTimeout(P(6000)); // linger on the recording state (STARTING -> RECORDING)
	mark('record');
}

// Splits a recorded take into clips by [start, duration] windows (seconds), re-encoding each to the
// output format. Accurate output-seeking (-ss/-t after -i). end=null runs to the end of the take.
function splitSegments(webm, segments) {
	for (const seg of segments) {
		const outPath = `${OUT}/${seg.file}.${EXT}`;
		const window = seg.end != null ? ['-t', String(Math.max(0.1, seg.end - seg.start))] : [];
		const args = ['-y', '-i', webm, '-ss', String(Math.max(0, seg.start)), ...window,
			'-c:v', 'libx264', '-preset', 'slow', '-profile:v', 'high', '-crf', String(CRF), '-pix_fmt', 'yuv420p',
			'-r', String(FPS), '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', '-movflags', '+faststart', '-an', outPath];
		execFileSync('ffmpeg', args, { stdio: 'ignore' });
		written.push(`${seg.file}.${EXT}`);
		console.log(`  ✓ ${seg.file}.${EXT}`);
	}
}

// ---------- Runners ----------
const failures = [];
const written = [];
let storageState = null;

async function bootstrapAuth(browser) {
	const context = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT } });
	const page = await context.newPage();
	await page.goto(`${APP}/login`, { waitUntil: 'domcontentloaded' });
	await page.waitForSelector('#userId-input', { timeout: TIMEOUT });
	await page.fill('#userId-input', USER);
	await page.fill('#password-input', PASSWORD);
	await page.click('#login-button');
	await page.waitForURL((url) => !url.pathname.includes('/login'), { timeout: TIMEOUT });
	storageState = await context.storageState();
	await context.close();
}

// The failing line of this script and a screenshot of the page at that moment, kept outside --out.
async function describeFailure(e, page, rel) {
	const at = String(e.stack || '').split('\n').find((l) => l.includes('record.mjs:'))?.trim() ?? '';
	const shot = `${VIDEO_TMP}/fail-${rel.replace(/\//g, '_')}.png`;
	const saved = page ? await page.screenshot({ path: shot }).then(() => true, () => false) : false;
	return `${String(e.message || e).split('\n')[0]} ${at}${saved ? ` (screenshot: ${shot})` : ''}`;
}

async function runUiFlow(browser, flow, theme) {
	const rel = `${flow.out}/${flow.id}${flow.themeless ? '' : `-${theme}`}`;
	flowPace = flow.pace ?? 1;
	const ATTEMPTS = 2;
	for (let a = 1; a <= ATTEMPTS; a++) {
		console.log(`[${theme}] ${flow.id}${a > 1 ? ` — retry ${a}` : ''}`);
		if (flow.seed) { await resetBackend(); await flow.seed(); }
		const context = await browser.newContext({
			viewport: flow.viewport ?? { width: WIDTH, height: HEIGHT },
			deviceScaleFactor: SCALE,
			colorScheme: theme,
			recordVideo: { dir: VIDEO_TMP, size: flow.viewport ?? { width: WIDTH, height: HEIGHT } },
			...(!flow.anon && storageState ? { storageState } : {}) // anon flows (login) start logged out
		});
		await context.addInitScript((t) => { try { localStorage.setItem('ovMeet-theme', t); } catch {} }, theme);
		await context.addInitScript(installCursor);
		videoT0 = Date.now();
		videoTrimStart = 0;
		const page = await context.newPage();
		const video = page.video();
		try {
			cursorPos = { x: Math.round(WIDTH / 2), y: Math.round(HEIGHT / 2) };
			const post = await flow.drive(page);
			await context.close(); // finalizes the video file
			let out = `${rel}.${EXT}`;
			if (post?.compose) post.compose(await video.path(), `${OUT}/${out}`, videoTrimStart);
			else out = transcodeVideo(await video.path(), rel, { trimStart: videoTrimStart, crop: post?.crop });
			try { unlinkSync(await video.path()); } catch {}
			written.push(out);
			console.log(`  ✓ ${out}`);
			return;
		} catch (e) {
			const msg = await describeFailure(e, page, rel);
			await context.close().catch(() => {});
			if (a < ATTEMPTS) {
				console.warn(`  … retry ${rel} (${msg})`);
				await new Promise((r) => setTimeout(r, 1500));
				continue;
			}
			failures.push(`${rel} (${msg})`);
			console.warn(`  ✗ ${rel}: ${msg}`);
		}
	}
}

async function runLiveFlow(token, flow, theme) {
	const rel = `${flow.out}/${flow.id}-${theme}`;
	flowPace = flow.pace ?? 1;
	const roster = rosterFor(flow.count);
	const ATTEMPTS = 2; // multi-browser joins are timing-sensitive; one retry absorbs races
	for (let a = 1; a <= ATTEMPTS; a++) {
		console.log(`[${theme}] ${flow.id} (live, ${flow.count} participants)${a > 1 ? ` — retry ${a}` : ''}`);
		const room = await createRoom(token, flow.roomName, flow.roomConfig);
		const url = room.access.anonymous.moderator.url;
		const bg = [];
		let rec = null;
		let video = null;
		try {
			// background participants join first (indices 1..count-1)
			for (let i = 1; i < flow.count; i++) {
				const p = await newParticipant(theme, roster[i].file);
				bg.push(p.browser);
				await joinMeeting(p.page, url, { name: roster[i].name });
			}
			// recorded viewer (index 0) — its context has video + cursor; drive() joins + performs the tour
			rec = await newParticipant(theme, roster[0].file, { record: true, cursor: true, authed: !!flow.authed });
			video = rec.page.video();
			cursorPos = { x: Math.round(WIDTH / 2), y: Math.round(HEIGHT / 2) };
			videoT0 = rec.createdAt;
			videoTrimStart = 0;
			focusClicks.length = 0;
			await flow.drive(rec.page, url, roster);
			await rec.context.close(); // finalizes the video file
			const out = transcodeVideo(await video.path(), rel, { trimStart: videoTrimStart, clicks: focusClicks });
			try { unlinkSync(await video.path()); } catch {}
			written.push(out);
			console.log(`  ✓ ${out}`);
			break;
		} catch (e) {
			const msg = await describeFailure(e, rec?.page, rel);
			if (rec) await rec.context.close().catch(() => {});
			if (a < ATTEMPTS) console.warn(`  … retry ${rel} (${msg})`);
			else {
				failures.push(`${rel} (${msg})`);
				console.warn(`  ✗ ${rel}: ${msg}`);
			}
		} finally {
			for (const b of bg) await b.close().catch(() => {});
			if (rec) await rec.browser.close().catch(() => {});
			await deleteRooms(token, [room.roomId]); // self-cleaning: remove only this flow's room
		}
	}
}

// Records the room-lifecycle take (authed host + own fake camera + a guest for the record phase),
// then splits it into per-segment clips. Cleans tool data before AND after each theme so light and
// dark start from an identical empty state (no stored rooms or recordings).
async function runRoomLifecycle(token, flow, theme, preRoomIds, preRecIds) {
	flowPace = flow.pace ?? 1;
	const seg = (name) => `${flow.out}/${flow.id}-${name}-${theme}`;
	const ATTEMPTS = 2;
	for (let a = 1; a <= ATTEMPTS; a++) {
		console.log(`[${theme}] ${flow.id} (create → join → record; split into ${flow.segments.length})${a > 1 ? ` — retry ${a}` : ''}`);
		await cleanToolData(token, preRoomIds, preRecIds); // identical empty start for every theme
		const rec = await newParticipant(theme, flow.hostVideo, { record: true, cursor: true, authed: true });
		const video = rec.page.video();
		const bgBrowsers = [];
		const marks = {};
		const ctx = {
			// Guest joins the room the host just created (found by id-diff), publishing guestVideo.
			addParticipant: async () => {
				const created = (await listRooms(token)).find((r) => !preRoomIds.has(r.roomId));
				if (!created) throw new Error('created room not found for guest join');
				const full = await getRoom(token, created.roomId);
				const url = full.access?.anonymous?.moderator?.url || full.access?.anonymous?.speaker?.url;
				if (!url) throw new Error('no anonymous access url for guest join');
				const p = await newParticipant(theme, flow.guestVideo);
				bgBrowsers.push(p.browser);
				await joinMeeting(p.page, url, { name: flow.guestName });
			}
		};
		try {
			cursorPos = { x: Math.round(WIDTH / 2), y: Math.round(HEIGHT / 2) };
			const t0 = Date.now();
			await flow.drive(rec.page, (name) => { marks[name] = (Date.now() - t0) / 1000; }, ctx);
			await rec.context.close(); // finalizes the take
			splitSegments(await video.path(), [
				{ file: seg('create'), start: 0, end: marks.create },
				{ file: seg('join'), start: marks.create, end: marks.join },
				{ file: seg('record'), start: marks.join, end: null }
			]);
			try { unlinkSync(await video.path()); } catch {}
			break;
		} catch (e) {
			await rec.context.close().catch(() => {});
			const msg = String(e.message || e).split('\n')[0];
			if (a < ATTEMPTS) console.warn(`  … retry ${flow.id}-${theme} (${msg})`);
			else { failures.push(`${flow.id}-${theme} (${msg})`); console.warn(`  ✗ ${flow.id}-${theme}: ${msg}`); }
		} finally {
			await rec.browser.close().catch(() => {});
			for (const b of bgBrowsers) await b.close().catch(() => {});
			await cleanToolData(token, preRoomIds, preRecIds); // leave no trace (room + recordings)
		}
	}
}

// ---------- Refocus: add focus spans to a video that is already recorded ----------
// node record.mjs --refocus clip.mp4 --spans '[{"start":8.3,"end":10.9,"zoom":1.8,"box":{"x":1556,"y":70,"width":344,"height":300}}]'
// writes <out>/clip.mp4 with the spans applied, without recording again. Times are seconds into the clip.
if (flag('refocus', null)) {
	const src = String(flag('refocus'));
	await mkdir(OUT, { recursive: true });
	await mkdir(VIDEO_TMP, { recursive: true });
	renderFocusVideo(src, `${OUT}/${src.split('/').pop()}`, 0, JSON.parse(String(flag('spans', '[]'))));
	console.log(`✓ ${OUT}/${src.split('/').pop()}`);
	process.exit(0);
}

// ---------- Main ----------
const token = await apiLogin();
const seeded = FLOWS.filter((f) => f.seed || f.kind === 'lifecycle');
if (seeded.length) await assertEmptyBackend();
for (const d of new Set(FLOWS.map((f) => f.out))) await mkdir(`${OUT}/${d}`, { recursive: true });
await mkdir(VIDEO_TMP, { recursive: true });
console.log(`Output: ${OUT}  |  ${APP}  |  ${FORMAT}  |  themes: ${THEMES.join(', ')}  |  flows: ${FLOWS.map((f) => f.id).join(', ')}`);

const uiFlows = FLOWS.filter((f) => f.kind === 'ui');
const liveFlows = FLOWS.filter((f) => f.kind === 'live');
const lifecycleFlows = FLOWS.filter((f) => f.kind === 'lifecycle');

// One UI login, reused by every logged-in flow (repeated logins trip the rate limiter).
if (uiFlows.some((f) => !f.anon) || lifecycleFlows.length || liveFlows.some((f) => f.authed)) {
	const authBrowser = await chromium.launch({ headless: !HEADED });
	try { await bootstrapAuth(authBrowser); } finally { await authBrowser.close(); }
}

try {
	if (uiFlows.length) {
		const browser = await chromium.launch({ headless: !HEADED });
		try {
			for (const flow of uiFlows) for (const theme of flow.themeless ? [flow.theme ?? 'light'] : THEMES) await runUiFlow(browser, flow, theme);
		} finally {
			await browser.close();
		}
	}
	// Lifecycle takes clean their own rooms and recordings so light and dark start identical.
	if (lifecycleFlows.length) {
		const preRoomIds = new Set((await listRooms(token)).map((r) => r.roomId));
		const preRecIds = new Set((await listRecordings(token)).map((r) => r.recordingId));
		for (const flow of lifecycleFlows) for (const theme of THEMES) await runRoomLifecycle(token, flow, theme, preRoomIds, preRecIds);
	}
	// Live flows create and delete their own room.
	for (const flow of liveFlows) for (const theme of THEMES) await runLiveFlow(token, flow, theme);
} finally {
	if (seeded.length && CLEANUP) await resetBackend();
}

console.log(`\n${written.length} video(s) written to ${OUT}.`);
if (failures.length) console.warn(`${failures.length} flow(s) failed:\n  - ` + failures.join('\n  - '));
console.log('DONE');
