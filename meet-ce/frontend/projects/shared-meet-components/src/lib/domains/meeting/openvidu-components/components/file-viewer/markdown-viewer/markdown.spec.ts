import { renderMarkdown } from './markdown';

const render = (markdown: string): HTMLElement => {
	const container = document.createElement('div');

	container.append(renderMarkdown(markdown));

	return container;
};

describe('renderMarkdown', () => {
	it('shows the format of the document: headings, lists, tables and code', () => {
		const html = render(
			'# Title\n\n- one\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n```\ncode\n```\n\n**bold** and ~~gone~~'
		);

		expect(html.querySelector('h1')!.textContent).toBe('Title');
		expect(html.querySelectorAll('li').length).toBe(2);
		expect(html.querySelectorAll('th').length).toBe(2);
		expect(html.querySelector('pre code')!.textContent).toContain('code');
		expect(html.querySelector('strong')!.textContent).toBe('bold');
		expect(html.querySelector('del')!.textContent).toBe('gone');
	});

	it('shows the heading of a document with a script, and the script shows as text and runs nothing', () => {
		const ran = jasmine.createSpy('ran');

		(window as unknown as Record<string, unknown>)['markdownScriptRan'] = ran;

		const html = render(
			'# Heading\n\n<script>window.markdownScriptRan()</script>\n\n<img src=x onerror="window.markdownScriptRan()">'
		);

		expect(html.querySelector('h1')!.textContent).toBe('Heading');
		expect(html.querySelector('script, img')).toBeNull();
		expect(html.textContent).toContain('<script>window.markdownScriptRan()</script>');
		expect(ran).not.toHaveBeenCalled();
	});

	it('shows the alternative text of an image from another site and keeps its address out of the page', () => {
		const html = render('![logo](https://example.com/logo.png)');

		expect(html.textContent).toContain('logo');
		expect(html.querySelector('img')).toBeNull();
		expect(html.innerHTML).not.toContain('example.com');
	});

	it('shows an element with a style and a style element as text, and neither reaches the page', () => {
		const html = render(
			'<div style="background:url(https://example.com/t.png)">styled text</div>\n\n<style>body { display: none }</style>\n\nafter'
		);

		expect(html.textContent).toContain('<div style="background:url(https://example.com/t.png)">');
		expect(html.textContent).toContain('<style>body { display: none }</style>');
		expect(html.textContent).toContain('after');
		expect(html.querySelector('div, style')).toBeNull();
	});

	it('shows the HTML of the document as text, inline or in a block', () => {
		const html = render(
			'<b>kept</b> and <iframe src="https://example.com"></iframe>\n\n<form><input value=x></form>'
		);

		expect(html.querySelector('b, iframe, form, input')).toBeNull();
		expect(html.textContent).toContain('<b>kept</b>');
		expect(html.textContent).toContain('<iframe src="https://example.com"></iframe>');
		expect(html.textContent).toContain('<form><input value=x></form>');
	});

	it('renders a document of 100,000 divs in under a second', () => {
		const markdown = '<div>'.repeat(100_000);
		const start = performance.now();
		const html = render(markdown);

		expect(performance.now() - start).toBeLessThan(1000);
		expect(html.querySelector('div')).toBeNull();
		expect(html.textContent).toContain('<div><div><div>');
	});

	it('opens the links to http, https and mailto in a new tab that does not know the meeting', () => {
		const links = [
			...render('[a](https://openvidu.io) [b](http://openvidu.io) [c](mailto:me@example.com)').querySelectorAll(
				'a'
			)
		];

		expect(links.map((link) => link.getAttribute('href'))).toEqual([
			'https://openvidu.io',
			'http://openvidu.io',
			'mailto:me@example.com'
		]);
		expect(links.every((link) => link.target === '_blank' && link.rel === 'noopener noreferrer')).toBeTrue();
	});

	it('shows a link to another scheme, or a relative one, as text', () => {
		const html = render(
			'[run](javascript:alert(1)) [file](file:///etc/passwd) [here](/meet/page) [data](data:text/html,x)'
		);

		expect(html.querySelector('a')).toBeNull();
		expect(html.textContent).toContain('run');
		expect(html.textContent).toContain('file');
		expect(html.textContent).toContain('here');
		expect(html.textContent).toContain('data');
	});
});
