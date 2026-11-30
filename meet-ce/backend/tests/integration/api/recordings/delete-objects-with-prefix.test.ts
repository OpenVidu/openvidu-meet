import { beforeAll, describe, expect, it } from '@jest/globals';
import { container, registerDependencies } from '../../../../src/config/dependency-injector.config.js';
import { STORAGE_TYPES, type StorageProvider } from '../../../../src/services/storage/storage.interface.js';
import { withKeyPrefix } from '../../../../src/utils/storage-key.utils.js';
import { putStorageObjects } from '../../../helpers/storage-helpers.js';

describe('Storage provider: delete objects with a prefix', () => {
	let storage: StorageProvider;

	// Each test works under a prefix of its own, so no test sees the objects of another
	const uniqueFolder = (name: string) => `delete-prefix-tests/${name}-${Date.now()}`;

	const seed = (keys: string[]) => putStorageObjects(keys.map((key) => withKeyPrefix(storage.getKeyPrefix(), key)));

	const exists = async (key: string): Promise<boolean> => {
		try {
			await storage.getObjectHeaders(key);
			return true;
		} catch {
			return false;
		}
	};

	beforeAll(() => {
		registerDependencies();
		storage = container.get<StorageProvider>(STORAGE_TYPES.StorageProvider);
	});

	it('should delete every object under the prefix, at any depth, and keep the rest', async () => {
		const folder = uniqueFolder('folder');
		const doomed = [`${folder}/a.bin`, `${folder}/b.txt`, `${folder}/nested/deeper/c.bin`];
		const kept = [`${folder}-sibling/d.bin`, `${uniqueFolder('other')}/e.bin`];
		await seed([...doomed, ...kept]);

		await storage.deleteObjectsWithPrefix(`${folder}/`);

		expect(await Promise.all(doomed.map(exists))).toEqual([false, false, false]);
		expect(await Promise.all(kept.map(exists))).toEqual([true, true]);

		await storage.deleteObjects(kept);
	});

	it('should delete more objects than a single listing page holds', async () => {
		const folder = uniqueFolder('many');
		const keys = Array.from({ length: 1100 }, (_, index) => `${folder}/${index}.bin`).sort();
		await seed(keys);

		await storage.deleteObjectsWithPrefix(`${folder}/`);

		// Listings come back in key order, 1000 to a page: these sit on both sides of the page boundary
		expect(await Promise.all([0, 999, 1000, 1099].map((index) => exists(keys[index])))).toEqual([
			false,
			false,
			false,
			false
		]);
	}, 180_000);

	it('should not fail when there is nothing under the prefix', async () => {
		await expect(storage.deleteObjectsWithPrefix(`${uniqueFolder('missing')}/`)).resolves.toBeUndefined();
	});
});
