import { Component } from '@angular/core';

/**
 * Three dots that pulse in turn, the mark of someone typing; decorative, so it is hidden from assistive technology.
 * @internal
 */
@Component({
	selector: 'ov-chat-typing-dots',
	host: { 'aria-hidden': 'true' },
	template: '<span></span><span></span><span></span>',
	styleUrl: './chat-typing-dots.component.scss'
})
export class ChatTypingDotsComponent {}
