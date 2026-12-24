import { MEET_CHAT_MAX_FILES, MEET_FILE_NAME_HEADER } from '@openvidu-meet/typings';
import { expect, type Page } from '@playwright/test';
import { MEET_BASE_URL } from './meet-api.helper';

/**
 * A file the test hands to the chat, made in the browser: the start its type needs, then zeros up to `size`.
 * `startsAs` names the type whose start it has when that is not the one of its extension. A file with `head`
 * and `tail` starts with the first and ends with the second, whatever lies between them being zeros.
 */
export interface TestFile {
	name: string;
	size?: number;
	startsAs?: string;
	head?: Buffer;
	tail?: Buffer;
}

const SIGNATURES: Record<string, number[]> = {
	pdf: [...'%PDF-1.4\n'].map((char) => char.charCodeAt(0)),
	png: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
	exe: [0x4d, 0x5a],
	docx: [0x50, 0x4b, 0x03, 0x04]
};

const TEXT_TYPES = ['md', 'txt', 'csv'];
const TEXT_BYTE = 'a'.charCodeAt(0);

const extensionOf = (name: string) => name.slice(name.lastIndexOf('.') + 1).toLowerCase();

/**
 * The bytes of a test file, for the test to compare with what a participant downloads.
 */
export const contentOf = ({ name, size = 2048, startsAs = extensionOf(name), head, tail }: TestFile): Buffer => {
	if (head) {
		const bytes = Buffer.alloc(Math.max(size, head.length + (tail?.length ?? 0)));

		head.copy(bytes);
		tail?.copy(bytes, bytes.length - tail.length);

		return bytes;
	}

	const signature = Buffer.from(SIGNATURES[startsAs] ?? []);

	const fill = TEXT_TYPES.includes(extensionOf(name)) ? TEXT_BYTE : 0;

	return Buffer.concat([signature, Buffer.alloc(Math.max(size - signature.length, 0), fill)]);
};

/** How the files reach the chat: the picker of the attach button, a paste in the input or a drop on the panel. */
export type Delivery = 'picker' | 'paste' | 'drop';

const makeTransfer = (page: Page, files: TestFile[]) =>
	page.evaluateHandle(
		({ files, signatures, textTypes, textByte }) => {
			const transfer = new DataTransfer();
			const decode = (base64?: string) => Uint8Array.from(atob(base64 ?? ''), (char) => char.charCodeAt(0));

			for (const { name, size = 2048, startsAs, head, tail } of files) {
				const extension = name.slice(name.lastIndexOf('.') + 1).toLowerCase();
				const signature = head ? decode(head) : (signatures[startsAs ?? extension] ?? []);
				const end = decode(tail);
				const bytes = new Uint8Array(Math.max(size, signature.length + end.length));

				if (!head && textTypes.includes(extension)) bytes.fill(textByte);

				bytes.set(signature);
				bytes.set(end, bytes.length - end.length);
				transfer.items.add(new File([bytes], name));
			}

			return transfer;
		},
		{
			files: files.map((file) => ({
				...file,
				head: file.head?.toString('base64'),
				tail: file.tail?.toString('base64')
			})),
			signatures: SIGNATURES,
			textTypes: TEXT_TYPES,
			textByte: TEXT_BYTE
		}
	);

/** Hands files to the open chat the way a person would, without a file dialog. */
export const attachFiles = async (page: Page, files: TestFile[], via: Delivery = 'picker'): Promise<void> => {
	const transfer = await makeTransfer(page, files);

	if (via === 'picker') {
		await page.locator('#attach-input').evaluate((input: HTMLInputElement, data: DataTransfer) => {
			input.files = data.files;
			input.dispatchEvent(new Event('change', { bubbles: true }));
		}, transfer);
	} else if (via === 'paste') {
		await page.locator('#chat-input').evaluate((input, clipboardData: DataTransfer) => {
			input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
		}, transfer);
	} else {
		await page.locator('ov-chat-conversation').dispatchEvent('drop', { dataTransfer: transfer });
	}
};

/** Drags files over the open chat and holds them there, as a person who has not let go yet. */
export const dragOverChat = async (page: Page, files: TestFile[] = [{ name: 'slides.pdf' }]): Promise<void> => {
	const transfer = await makeTransfer(page, files);

	await page.locator('ov-chat-conversation').dispatchEvent('dragenter', { dataTransfer: transfer });
};

/** Takes the files away from over the chat, as a person who drags them out of it. */
export const dragAwayFromChat = async (page: Page, files: TestFile[] = [{ name: 'slides.pdf' }]): Promise<void> => {
	const transfer = await makeTransfer(page, files);

	await page.locator('ov-chat-conversation').dispatchEvent('dragleave', { dataTransfer: transfer });
};

/** Sends a message with these files to the open chat and gives the files as the server stored them. */
export const sendFiles = async (page: Page, files: TestFile[], text = '') => {
	await attachFiles(page, files);
	await page.locator('#chat-input').fill(text);
	await expect(page.locator('#send-btn')).toBeEnabled({ timeout: 60_000 });

	const response = page.waitForResponse((candidate) => candidate.url().endsWith('/files/send'));

	await page.locator('#send-btn').click();

	return ((await (await response).json()) as { files: { fileId: string; name: string }[] }).files;
};

/** Waits for the page to have drawn what the last event it handled changed. */
export const settle = (page: Page): Promise<void> =>
	page.evaluate(
		() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
	);

/** The attach button of the chat input. */
export const attachButton = (page: Page) => page.locator('#attach-btn');

/** What the participant sees of the files they attached and have not sent. */
export const draftFiles = (page: Page) => page.locator('ov-chat-attachments .attachment');

export const draftFile = (page: Page, name: string) => draftFiles(page).filter({ hasText: name });

export type DraftStatus = 'uploading' | 'uploaded' | 'failed' | 'refused';

export const expectDraftFile = async (page: Page, name: string, status: DraftStatus, text?: string): Promise<void> => {
	await expect(draftFile(page, name)).toHaveAttribute('data-status', status);

	if (text) await expect(draftFile(page, name).locator('.attachment-status')).toContainText(text);
};

export const removeDraftFile = (page: Page, name: string) =>
	draftFile(page, name).locator('.attachment-remove').click();

export const retryDraftFile = (page: Page, name: string) => draftFile(page, name).locator('.attachment-retry').click();

/** The card of a file shown in a message of the open chat. */
export const fileCard = (page: Page, name: string) =>
	page.locator('#chat-container ov-chat-file-card').filter({ hasText: name });

/** The row of the message that shows a card of this file. */
export const rowOfFile = (page: Page, name: string) =>
	page.locator('#chat-container ov-chat-message-actions').filter({
		has: page.locator('ov-chat-file-card', { hasText: name })
	});

/** Chooses an action of the menu (`reply-action`, `edit-action`, `delete-action`) of the message that shows this file. */
export const chooseFromMenuOfFile = async (page: Page, name: string, action: string): Promise<void> => {
	await rowOfFile(page, name).hover();
	await rowOfFile(page, name).locator('.actions .more-button').click();
	await page.locator(`.mat-mdc-menu-panel .${action}`).click();
};

export const filesLimitNotice = (page: Page) => page.locator('#chat-files-limit');

export const sendError = (page: Page) => page.locator('#chat-send-error');

export const dropOverlay = (page: Page) => page.locator('#chat-drop-overlay');

export const MAX_FILES = MEET_CHAT_MAX_FILES;

/** What the messages of the open chat show in place of each file deleted on its own. */
export const deletedCards = (page: Page) => page.locator('#chat-container ov-chat-file-card .file-card.deleted span');

/** The files of the messages of the open chat, by name, in the order they are shown. */
export const shownFileNames = (page: Page) => page.locator('#chat-container ov-chat-file-card .file-name');

export const savedBy = async (
	page: Page,
	press: () => Promise<void>
): Promise<{ filename: string; content: Buffer }> => {
	const [download] = await Promise.all([page.waitForEvent('download'), press()]);
	const chunks: Buffer[] = [];

	for await (const chunk of await download.createReadStream()) chunks.push(chunk as Buffer);

	return { filename: download.suggestedFilename(), content: Buffer.concat(chunks) };
};

/**
 * Presses the download button of a card and gives what the browser saved, with the name it saved it under.
 */
export const downloadFromCard = (page: Page, name: string): Promise<{ filename: string; content: Buffer }> =>
	savedBy(page, () => fileCard(page, name).locator('.file-download').click());

/** The list of the shared files of the open chat. */
export const fileList = (page: Page) => page.locator('#chat-container ov-chat-file-list');

/** The files of the list, by name, in the order they are shown. */
export const listedNames = (page: Page) => fileList(page).locator('.file-name');

/** The item of the list that holds this file. */
export const listedFile = (page: Page, name: string) => fileList(page).locator('.file-item').filter({ hasText: name });

/** The filter of the list that has this label. */
export const listFilter = (page: Page, label: string) =>
	fileList(page).getByRole('button', { name: label, exact: true });

/** Opens the list of the shared files of the open chat from its header. */
export const openFileList = async (page: Page): Promise<void> => {
	await page.locator('#chat-container .panel-files-button').click();
	await expect(fileList(page)).toBeVisible();
};

/** Presses the download button of an item of the list and gives what the browser saved. */
export const downloadFromList = (page: Page, name: string): Promise<{ filename: string; content: Buffer }> =>
	savedBy(page, () => listedFile(page, name).locator('.file-download').click());

const roomFilesUrl = (roomId: string, path = '') =>
	`${MEET_BASE_URL}/internal-api/v1/meetings/${encodeURIComponent(roomId)}/chat/files${path}`;

/** Asks the public operation `fileDownload` for a file as the chat does, and gives the answer. */
export const requestFile = (roomId: string, fileId: string, token: string, range?: string): Promise<Response> =>
	fetch(
		`${MEET_BASE_URL}/api/v1/rooms/${encodeURIComponent(roomId)}/chat/files/${encodeURIComponent(fileId)}?${new URLSearchParams({ roomMemberToken: token })}`,
		{ headers: range ? { Range: range } : {} }
	);

/** Uploads a file the way the chat does, with the token of a participant: what a modified client would send. */
export const uploadFile = (
	roomId: string,
	token: string,
	file: TestFile,
	content = contentOf(file)
): Promise<Response> =>
	fetch(roomFilesUrl(roomId), {
		method: 'POST',
		headers: {
			'content-type': 'application/octet-stream',
			[MEET_FILE_NAME_HEADER]: encodeURIComponent(file.name),
			'x-room-member-token': `Bearer ${token}`
		},
		body: new Uint8Array(content)
	});

/** Asks the server to delete the files of a message of a room that does not save its chat. */
export const deleteFilesOfMessage = (roomId: string, messageId: string, token: string): Promise<Response> =>
	fetch(roomFilesUrl(roomId, `/messages/${encodeURIComponent(messageId)}`), {
		method: 'DELETE',
		headers: { 'x-room-member-token': `Bearer ${token}` }
	});
