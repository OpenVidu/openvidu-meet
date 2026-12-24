const ts = require('typescript');

const isCallOf = (node, argumentCount) => ts.isCallExpression(node) && node.arguments.length === argumentCount;

/**
 * The lazy chunks import from the entry module, so esbuild wraps the entry in a function and calls it once, at
 * the end of the bundle. V8 (Chromium) compiles a function when it is first called, on the main thread, after
 * having already skimmed it while the bundle streamed in; a function in parentheses it compiles while the
 * bundle streams in, off the main thread. Measured in Chromium only; to other engines the parentheses mean
 * nothing.
 *
 * @param {string} bundle the minified ESM bundle
 * @returns {string} the bundle with its entry module's function parenthesized
 */
const compileEntryWhileStreaming = (bundle) => {
	const file = ts.createSourceFile('bundle.js', bundle, ts.ScriptTarget.Latest, false, ts.ScriptKind.JS);
	const calledOnLoad = new Set(
		file.statements
			.filter((statement) => ts.isExpressionStatement(statement) && isCallOf(statement.expression, 0))
			.map((statement) => statement.expression.expression.getText(file))
	);
	const entryFunctions = file.statements
		.filter(ts.isVariableStatement)
		.flatMap((statement) => statement.declarationList.declarations)
		.filter(
			({ name, initializer }) => calledOnLoad.has(name.getText(file)) && initializer && isCallOf(initializer, 1)
		)
		.map(({ initializer }) => initializer.arguments[0])
		.filter(ts.isArrowFunction);

	if (entryFunctions.length !== 1) {
		throw new Error(`expected the bundle to wrap one entry module, found ${entryFunctions.length}`);
	}

	const [entry] = entryFunctions;
	const start = entry.getStart(file);

	return `${bundle.slice(0, start)}(${bundle.slice(start, entry.end)})${bundle.slice(entry.end)}`;
};

module.exports = { compileEntryWhileStreaming };
