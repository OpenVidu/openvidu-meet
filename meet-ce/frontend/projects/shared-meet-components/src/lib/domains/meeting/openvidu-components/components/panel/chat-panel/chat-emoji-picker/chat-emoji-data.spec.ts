import { AssetsService } from '../../../../../../../shared/services/assets.service';
import { emojiDataOf, preloadEmojiData } from './chat-emoji-data';

describe('chat emoji data', () => {
	const assets = { resolve: (path: string) => `https://meet.example.com/${path}` } as AssetsService;

	describe('emojiDataOf', () => {
		it('serves each language of Meet from its own file of the Meet server', () => {
			expect(emojiDataOf('es', assets)).toEqual({
				locale: 'es',
				url: 'https://meet.example.com/assets/emoji/es.json'
			});
			expect(emojiDataOf('cn', assets)).toEqual({
				locale: 'cn',
				url: 'https://meet.example.com/assets/emoji/cn.json'
			});
		});

		['en', 'es', 'de', 'fr', 'it', 'pt', 'nl', 'ja', 'cn', 'hi'].forEach((language) => {
			it(`serves ${language} from the data of ${language}`, () => {
				expect(emojiDataOf(language, assets).locale).toBe(language);
			});
		});

		it('serves the English data to a language that has none', () => {
			expect(emojiDataOf('ru', assets)).toEqual({
				locale: 'en',
				url: 'https://meet.example.com/assets/emoji/en.json'
			});
		});
	});

	describe('preloadEmojiData', () => {
		const links = () => [...document.head.querySelectorAll('link[rel="preload"][as="fetch"]')] as HTMLLinkElement[];
		const databasesHeld = (...names: string[]) =>
			spyOn(indexedDB, 'databases').and.resolveTo(names.map((name) => ({ name, version: 1 })));

		afterEach(() => links().forEach((link) => link.remove()));

		it('requests the data, in the mode of the picker own request, when the browser holds none in the language', async () => {
			databasesHeld('emoji-picker-element-es');

			await preloadEmojiData('en', 'https://meet.example.com/assets/emoji/en.json', document);

			expect(links().map((link) => [link.href, link.crossOrigin])).toEqual([
				['https://meet.example.com/assets/emoji/en.json', 'anonymous']
			]);
		});

		it('requests nothing when the browser holds the data of the language', async () => {
			databasesHeld('emoji-picker-element-en');

			await preloadEmojiData('en', 'https://meet.example.com/assets/emoji/en.json', document);

			expect(links()).toEqual([]);
		});

		it('requests nothing when the browser cannot list its databases at all', async () => {
			Object.defineProperty(indexedDB, 'databases', { value: undefined, configurable: true });

			try {
				await preloadEmojiData('en', 'https://meet.example.com/assets/emoji/en.json', document);
			} finally {
				delete (indexedDB as { databases?: unknown }).databases;
			}

			expect(links()).toEqual([]);
		});

		it('requests nothing when the browser cannot tell what it holds', async () => {
			spyOn(indexedDB, 'databases').and.rejectWith(new Error('denied'));

			await preloadEmojiData('en', 'https://meet.example.com/assets/emoji/en.json', document);

			expect(links()).toEqual([]);
		});

		it('takes the request off the page once it is answered', async () => {
			databasesHeld();

			await preloadEmojiData('en', 'https://meet.example.com/assets/emoji/en.json', document);
			links()[0].dispatchEvent(new Event('load'));

			expect(links()).toEqual([]);
		});
	});
});
