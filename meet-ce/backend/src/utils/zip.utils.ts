import type { Archiver } from 'archiver';
import { ZipArchive } from 'archiver';
import { once } from 'events';
import type { Readable, Writable } from 'stream';
import type { LoggerService } from '../services/logger.service.js';

/** An entry of a ZIP: its name and how to open its content. */
export type ZipEntry = { name: string; open: () => Promise<Readable> };

/** The entries of a ZIP, produced one at a time, possibly after reading something to know them. */
export type ZipEntries = Iterable<ZipEntry> | AsyncIterable<ZipEntry>;

/**
 * Writes a ZIP of the given entries into `output`, opening each entry only once the previous one is
 * written, so a ZIP holds at most one storage stream whatever its size. Aborting `signal` destroys
 * the stream being read and opens no other one. An entry that cannot be opened is left out of the ZIP.
 */
export const writeZip = async (
	entries: ZipEntries,
	output: Writable,
	signal: AbortSignal,
	logger: LoggerService
): Promise<void> => {
	const archive = new ZipArchive({ zlib: { level: 0 } });
	// Every archive error also rejects the entry or the finalize being awaited, which reports it.
	archive.on('error', () => {});
	archive.pipe(output);

	try {
		for await (const { name, open } of entries) {
			signal.throwIfAborted();
			let stream: Readable;

			try {
				stream = await open();
			} catch (error) {
				logger.warn(`Error adding '${name}' to ZIP`, error);
				continue;
			}

			await appendToZip(archive, { name, stream }, signal);
		}

		await archive.finalize();
	} catch (error) {
		archive.unpipe(output);
		archive.abort();
		throw error;
	}
};

const appendToZip = async (
	archive: Archiver,
	{ name, stream }: { name: string; stream: Readable },
	signal: AbortSignal
): Promise<void> => {
	try {
		archive.append(stream, { name });
		await once(archive, 'entry', { signal });
	} finally {
		stream.destroy();
	}
};
