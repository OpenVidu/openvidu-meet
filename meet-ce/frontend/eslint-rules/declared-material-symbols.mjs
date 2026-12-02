// @ts-check
import { globSync, readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const SYMBOLS_FONT = 'material-symbols-outlined';
const FRONTEND_ROOT = path.resolve(import.meta.dirname, '..');
const DECLARATIONS = 'projects/shared-meet-components/src/lib/**/icons/*-material-symbols.ts';

/** Every string literal of the declaration files, which by convention hold only the list of icon names. */
const readDeclaredSymbols = () => {
	const symbols = new Set();

	for (const file of globSync(DECLARATIONS, { cwd: FRONTEND_ROOT })) {
		const source = readFileSync(path.join(FRONTEND_ROOT, file), 'utf8');
		const collect = (/** @type {import('typescript').Node} */ node) => {
			if (ts.isStringLiteral(node)) {
				symbols.add(node.text);
			}

			ts.forEachChild(node, collect);
		};
		collect(ts.createSourceFile(file, source, ts.ScriptTarget.Latest));
	}

	return symbols;
};

/**
 * @param {any} element
 * @param {string} name
 */
const staticAttribute = (element, name) =>
	element.attributes.find((/** @type {any} */ attribute) => attribute.name === name)?.value;

/**
 * Whether the element draws its text in the symbols font: a `mat-icon` without a font set of its own
 * (the app makes the symbols font the default one) or one that names it, or any element carrying its class.
 * @param {any} element
 */
const usesSymbolsFont = (element) => {
	if (element.name === 'mat-icon') {
		const fontSet = staticAttribute(element, 'fontSet');
		return fontSet === undefined || fontSet === SYMBOLS_FONT;
	}

	return (staticAttribute(element, 'class') ?? '').split(/\s+/).includes(SYMBOLS_FONT);
};

/** @param {any} node */
const isStaticText = (node) => typeof node.value === 'string' && !('name' in node);

const CONTROL_FLOW_KEYS = ['branches', 'groups', 'children'];

/**
 * The content nodes of an element, looking inside the branches of `@if` and `@switch` and the body of
 * `@for`, but not into nested elements.
 * @param {any[]} nodes
 * @returns {any[]}
 */
const contentNodes = (nodes) =>
	nodes.flatMap((node) => {
		if ('attributes' in node) {
			return [];
		}

		const nested = CONTROL_FLOW_KEYS.flatMap((key) => node[key] ?? []);
		return nested.length ? contentNodes(nested) : [node];
	});

/**
 * The string literals a binding can evaluate to: the literal itself, or the branches of a conditional.
 * @param {any} ast
 * @returns {string[]}
 */
const literalsOf = (ast) => {
	if (ast.ast) {
		return literalsOf(ast.ast);
	}

	if (ast.expressions) {
		return ast.expressions.flatMap(literalsOf);
	}

	if (ast.trueExp) {
		return [...literalsOf(ast.trueExp), ...literalsOf(ast.falseExp)];
	}

	return typeof ast.value === 'string' ? [ast.value] : [];
};

/**
 * The icon names written literally on an element: a `fontIcon` attribute, a text content, and the literals
 * a binding or an interpolation chooses between. A name computed in TypeScript is checked by the compiler
 * instead, against its domain's type.
 * @param {any} element
 */
const literalSymbols = (element) => {
	const names = (/** @type {string[]} */ values, /** @type {any} */ span) => values.map((name) => ({ name, span }));
	const symbols = element.attributes
		.filter((/** @type {any} */ attribute) => attribute.name === 'fontIcon')
		.flatMap((/** @type {any} */ attribute) => names([attribute.value], attribute.sourceSpan));

	for (const input of element.inputs.filter((/** @type {any} */ input) => input.name === 'fontIcon')) {
		symbols.push(...names(literalsOf(input.value), input.sourceSpan));
	}

	for (const child of contentNodes(element.children)) {
		if (isStaticText(child)) {
			symbols.push(...names(child.value.trim() ? [child.value.trim()] : [], child.sourceSpan));
		} else if (child.type === 'BoundText') {
			symbols.push(...names(literalsOf(child.value), child.sourceSpan));
		}
	}

	return symbols;
};

/** @type {import('eslint').Rule.RuleModule} */
export const declaredMaterialSymbols = {
	meta: {
		type: 'problem',
		docs: {
			description: `Every icon a template writes literally for the \`${SYMBOLS_FONT}\` font (every \`mat-icon\` by default) is declared, because the font only draws the declared ones`
		},
		schema: [],
		messages: {
			undeclared:
				"'{{name}}' is not a declared Material Symbol, so it shows as plain text. Add it to the icons/<domain>-material-symbols.ts of the domain that shows it."
		}
	},
	create(context) {
		const declared = readDeclaredSymbols();
		const parserServices = /** @type {any} */ (context.sourceCode.parserServices);

		return {
			Element(/** @type {any} */ element) {
				if (!usesSymbolsFont(element)) {
					return;
				}

				for (const { name, span } of literalSymbols(element)) {
					if (!declared.has(name)) {
						context.report({
							loc: parserServices.convertNodeSourceSpanToLoc(span),
							messageId: 'undeclared',
							data: { name }
						});
					}
				}
			}
		};
	}
};
