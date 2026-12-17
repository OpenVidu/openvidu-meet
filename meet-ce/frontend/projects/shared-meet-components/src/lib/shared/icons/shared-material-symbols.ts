/** The icons the shared code shows in the Material Symbols font. */
export const SHARED_MATERIAL_SYMBOLS = [
	'arrow_back',
	'check',
	'chevron_right',
	'close',
	'cloud_off',
	'crown',
	'error',
	'info',
	'send',
	'shield',
	'translate',
	'warning'
] as const;

export type SharedMaterialSymbol = (typeof SHARED_MATERIAL_SYMBOLS)[number];
