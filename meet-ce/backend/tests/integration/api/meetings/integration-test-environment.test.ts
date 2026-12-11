import { describe, expect, it } from '@jest/globals';
import { INTERNAL_CONFIG } from '../../../../src/config/internal-config.js';

describe('Integration test environment', () => {
	it('should read the bounds of .env.test into INTERNAL_CONFIG before any module is imported', () => {
		expect(INTERNAL_CONFIG.WAITING_PARTICIPANT_UNSEEN_TIMEOUT).toBe(process.env.WAITING_PARTICIPANT_UNSEEN_TIMEOUT);
		expect(INTERNAL_CONFIG.WAITING_PARTICIPANT_UNCONNECTED_KNOCK_TIMEOUT).toBe(
			process.env.WAITING_PARTICIPANT_UNCONNECTED_KNOCK_TIMEOUT
		);
		expect(INTERNAL_CONFIG.WAITING_PARTICIPANT_SWEEP_INTERVAL).toBe(process.env.WAITING_PARTICIPANT_SWEEP_INTERVAL);
		expect(process.env.WAITING_PARTICIPANT_UNSEEN_TIMEOUT).toBeDefined();
	});
});
