import type { MeetMaterialSymbol } from '../icons/material-symbols';

export interface ConsoleNavLink {
	label: string; // Link name
	icon?: MeetMaterialSymbol; // Optional icon
	iconClass?: string; // Optional icon CSS class
	route?: string; // Route for navigation (optional)
	clickHandler?: () => void; // Function to handle clicks (optional)
}
