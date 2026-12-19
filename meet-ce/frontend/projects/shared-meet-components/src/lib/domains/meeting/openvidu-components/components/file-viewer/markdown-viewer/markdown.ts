import DOMPurify from 'dompurify';
import { Marked } from 'marked';
import { escapeHtml } from '../../../../../../shared/utils/format.utils';

const purify = DOMPurify(window);

const markdown = new Marked({
	renderer: {
		html: ({ text }) => escapeHtml(text)
	}
});

const ALLOWED_TAGS = [
	'h1',
	'h2',
	'h3',
	'h4',
	'h5',
	'h6',
	'p',
	'ul',
	'ol',
	'li',
	'table',
	'thead',
	'tbody',
	'tr',
	'th',
	'td',
	'pre',
	'code',
	'blockquote',
	'em',
	'strong',
	'del',
	'hr',
	'br',
	'a',
	'img'
];

/**
 * A Markdown document as the nodes to show: its format, with the HTML it holds shown as text, nothing that runs, no
 * style and no media. An image shows as its alternative text, and a link opens in a new tab when it goes to `http`,
 * `https` or `mailto`, and shows as its text otherwise.
 */
export const renderMarkdown = (source: string): DocumentFragment => {
	const fragment =
		purify.sanitize(markdown.parse(source, { async: false }), {
			ALLOWED_TAGS,
			ALLOWED_ATTR: ['href', 'alt', 'title'],
			ALLOWED_URI_REGEXP: /^(?:https?|mailto):/i,
			ALLOW_ARIA_ATTR: false,
			ALLOW_DATA_ATTR: false,
			RETURN_DOM_FRAGMENT: true
		}) ?? new DocumentFragment();

	fragment.querySelectorAll('img').forEach((image) => image.replaceWith(image.alt));
	fragment.querySelectorAll('a').forEach((link) => {
		if (link.hasAttribute('href')) {
			link.target = '_blank';
			link.rel = 'noopener noreferrer';
		} else {
			link.replaceWith(...link.childNodes);
		}
	});

	return fragment;
};
