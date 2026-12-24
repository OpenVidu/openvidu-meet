import { describe, expect, it } from '@jest/globals';
import { createRequire } from 'module';
import path from 'path';

const { compileEntryWhileStreaming } = createRequire(path.resolve('package.json'))('./scripts/eager-entry.js') as {
	compileEntryWhileStreaming: (bundle: string) => string;
};

describe('compileEntryWhileStreaming', () => {
	const helper = 'var once=(e,t)=>()=>(e&&(t=e(e=0)),t);';
	const lazyChunk = 'var lazy=once(()=>{a=1});';

	it('parenthesizes the function of the module the bundle runs on load and no other', () => {
		const bundle = `${helper}${lazyChunk}var entry=once(()=>{b=()=>2});entry();export{b};`;

		expect(compileEntryWhileStreaming(bundle)).toBe(
			`${helper}${lazyChunk}var entry=once((()=>{b=()=>2}));entry();export{b};`
		);
	});

	it('fails when the bundle does not wrap its entry module that way', () => {
		expect(() => compileEntryWhileStreaming(`${helper}${lazyChunk}b=()=>2;export{b};`)).toThrow(
			'expected the bundle to wrap one entry module, found 0'
		);
	});
});
