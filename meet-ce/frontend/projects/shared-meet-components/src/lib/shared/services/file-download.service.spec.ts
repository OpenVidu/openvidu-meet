import { TestBed } from '@angular/core/testing';
import { FileDownloadService } from './file-download.service';

describe('FileDownloadService', () => {
	let service: FileDownloadService;
	let clicked: { href: string; download: string }[];

	beforeEach(() => {
		clicked = [];
		spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) {
			clicked.push({ href: this.href, download: this.download });
		});
		service = TestBed.inject(FileDownloadService);
	});

	it('has the browser save a file of the same origin under the name given, without fetching it', async () => {
		const fetchSpy = spyOn(window, 'fetch');

		await service.download('/meet/api/v1/rooms/room1/chat/files/f1', 'slides.pdf');

		expect(clicked).toEqual([
			{ href: `${window.location.origin}/meet/api/v1/rooms/room1/chat/files/f1`, download: 'slides.pdf' }
		]);
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it('fetches a file of another origin and saves it from an object URL, under the name the server gives', async () => {
		spyOn(window, 'fetch').and.resolveTo(
			new Response('content', {
				headers: { 'Content-Disposition': 'attachment; filename="named-by-server.pdf"' }
			})
		);
		spyOn(URL, 'createObjectURL').and.returnValue('blob:file');
		spyOn(URL, 'revokeObjectURL');

		await service.download('https://meet.example.com/api/v1/rooms/room1/chat/files/f1', 'slides.pdf');

		expect(clicked).toEqual([{ href: 'blob:file', download: 'named-by-server.pdf' }]);
	});

	it('fails when a file of another origin cannot be fetched', async () => {
		spyOn(window, 'fetch').and.resolveTo(new Response(null, { status: 404 }));

		await expectAsync(service.download('https://meet.example.com/files/f1', 'slides.pdf')).toBeRejected();
		expect(clicked).toEqual([]);
	});

	it('clicks a link to a URL that saves what it serves as the name given', () => {
		service.clickLink('https://meet.example.com/recordings.zip', 'recordings.zip');

		expect(clicked).toEqual([{ href: 'https://meet.example.com/recordings.zip', download: 'recordings.zip' }]);
	});
});
