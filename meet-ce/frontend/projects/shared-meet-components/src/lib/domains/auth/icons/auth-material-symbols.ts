/** The icons the auth code shows in the Material Symbols font. */
export const AUTH_MATERIAL_SYMBOLS = [
	'info',
	'lock',
	'login',
	'password',
	'person',
	'visibility',
	'visibility_off'
] as const;

export type AuthMaterialSymbol = (typeof AUTH_MATERIAL_SYMBOLS)[number];
