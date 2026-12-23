import { ROOMS_TRANSLATIONS } from './rooms-translations';

type Bundle = { ROOMS: { WIZARD: { MEETING: Record<string, string> } } };

const LOCALES = ['en', 'es', 'de', 'fr', 'cn', 'hi', 'it', 'ja', 'nl', 'pt'];

const meetingStepOf = async (locale: string) =>
	(locale === 'en'
		? (ROOMS_TRANSLATIONS.default as Bundle)
		: ((await ROOMS_TRANSLATIONS.loaders![locale]()) as unknown as { default: Bundle }).default
	).ROOMS.WIZARD.MEETING;

describe('the wizard translations of the files of an encrypted room', () => {
	it('say in English that the files are encrypted too, that the server cannot see them and that they are deleted when the meeting ends', async () => {
		const step = await meetingStepOf('en');

		expect(step['E2EE_RESTRICTION_FILES_ENCRYPTED']).toBe(
			'Files shared in the chat are encrypted too: the server stores them without being able to see them.'
		);
		expect(step['E2EE_RESTRICTION_FILES_DELETED']).toBe(
			'Files shared in the chat are deleted when the meeting ends.'
		);
	});

	for (const locale of LOCALES) {
		it(`have both restrictions in ${locale} and no longer warn that files are unavailable with encryption`, async () => {
			const step = await meetingStepOf(locale);
			const english = await meetingStepOf('en');

			for (const key of ['E2EE_RESTRICTION_FILES_ENCRYPTED', 'E2EE_RESTRICTION_FILES_DELETED']) {
				expect(step[key]).withContext(key).toEqual(jasmine.any(String));

				if (locale !== 'en') expect(step[key]).withContext(key).not.toBe(english[key]);
			}

			expect('FILES_E2EE_WARNING' in step).toBeFalse();
		});
	}
});
