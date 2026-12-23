import { MEETING_TRANSLATIONS } from './meeting-translations';

type Bundle = Record<string, Record<string, Record<string, string>>>;

const LOCALES = ['en', 'es', 'de', 'fr', 'cn', 'hi', 'it', 'ja', 'nl', 'pt'];
const FILE_KEYS = [
	'FILE_UNDECRYPTABLE',
	'PLAY_FILE',
	'FILE_DOWNLOADING_NAME',
	'ENCRYPTED_BODY',
	'MODERATORS_ENCRYPTED_BODY'
];

const bundleOf = async (locale: string): Promise<Bundle> =>
	locale === 'en'
		? (MEETING_TRANSLATIONS.default as Bundle)
		: ((await MEETING_TRANSLATIONS.loaders![locale]()) as unknown as { default: Bundle }).default;

describe('the meeting translations of the files of an encrypted meeting', () => {
	it('say in English that the messages and the files are only read by who is in the meeting, or by the moderators', async () => {
		const PANEL = (await bundleOf('en'))['PANEL'];
		const notice = (body: string) => `${PANEL['CHAT']['ENCRYPTED_TITLE']} ${PANEL['CHAT'][body]}`;

		expect(notice('ENCRYPTED_BODY')).toBe(
			'End-to-end encrypted. Only people in this meeting can read these messages and files. They are not saved when it ends'
		);
		expect(notice('MODERATORS_ENCRYPTED_BODY')).toBe(
			'End-to-end encrypted. Only the moderators of this meeting can read these messages and files. They are not saved when it ends'
		);
		expect(PANEL['CHAT']['FILE_UNDECRYPTABLE']).toBe('This file could not be decrypted');
	});

	for (const locale of LOCALES) {
		it(`have the texts of the files in ${locale}, which is not the English text unless it is the English bundle`, async () => {
			const english = (await bundleOf('en'))['PANEL']['CHAT'];
			const chat = (await bundleOf(locale))['PANEL']['CHAT'];

			for (const key of FILE_KEYS) {
				expect(chat[key]).withContext(key).toEqual(jasmine.any(String));
				expect(chat[key].length).withContext(key).toBeGreaterThan(0);

				if (locale !== 'en') expect(chat[key]).withContext(key).not.toBe(english[key]);
			}
		});
	}
});
