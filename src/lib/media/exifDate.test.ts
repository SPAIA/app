import { describe, it, expect } from 'vitest';
import { readExifDate } from './exifDate';

type Tag = { tag: number; ascii?: string; long?: number };

/**
 * Builds a minimal JPEG: SOI, one APP1 EXIF segment holding IFD0 (and an
 * EXIF sub-IFD when given), then SOS. Enough structure for the reader to walk.
 */
function jpeg(ifd0: Tag[], exif: Tag[] | null, le = true): ArrayBuffer {
	const bytes: number[] = [];
	const u16 = (v: number) => (le ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]);
	const u32 = (v: number) =>
		le ? [v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24] : [v >>> 24, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff];

	// Lay out TIFF: header (8) | IFD0 | EXIF IFD | string data
	const ifdSize = (n: number) => 2 + n * 12 + 4;
	const ifd0Tags = exif ? [...ifd0, { tag: 0x8769, long: 0 }] : ifd0;
	const ifd0At = 8;
	const exifAt = ifd0At + ifdSize(ifd0Tags.length);
	let dataAt = exifAt + (exif ? ifdSize(exif.length) : 0);
	const data: number[] = [];

	const writeIfd = (tags: Tag[]) => {
		const out = [...u16(tags.length)];
		for (const t of tags) {
			if (t.ascii !== undefined) {
				const str = [...t.ascii].map((c) => c.charCodeAt(0)).concat(0);
				out.push(...u16(t.tag), ...u16(2), ...u32(str.length));
				if (str.length <= 4) {
					out.push(...str, ...Array(4 - str.length).fill(0));
				} else {
					out.push(...u32(dataAt));
					data.push(...str);
					dataAt += str.length;
				}
			} else {
				const value = t.tag === 0x8769 ? exifAt : (t.long ?? 0);
				out.push(...u16(t.tag), ...u16(4), ...u32(1), ...u32(value));
			}
		}
		out.push(...u32(0));
		return out;
	};

	const tiff = [...(le ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(ifd0At), ...writeIfd(ifd0Tags)];
	if (exif) tiff.push(...writeIfd(exif));
	tiff.push(...data);

	const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff]; // "Exif\0\0" + TIFF
	const len = app1.length + 2;
	bytes.push(0xff, 0xd8, 0xff, 0xe1, len >> 8, len & 0xff, ...app1, 0xff, 0xda, 0, 2);
	return new Uint8Array(bytes).buffer;
}

describe('readExifDate', () => {
	it('reads DateTimeOriginal with its offset', () => {
		const buf = jpeg([], [
			{ tag: 0x9003, ascii: '2026:09:06 08:54:42' },
			{ tag: 0x9011, ascii: '+02:00' }
		]);
		expect(readExifDate(buf)).toEqual({ local: '2026-09-06T08:54:42', offset: '+02:00' });
	});

	it('reads big-endian files', () => {
		const buf = jpeg([], [{ tag: 0x9003, ascii: '2026:10:01 17:05:00' }], false);
		expect(readExifDate(buf)).toEqual({ local: '2026-10-01T17:05:00', offset: null });
	});

	it('prefers DateTimeOriginal over IFD0 DateTime', () => {
		const buf = jpeg([{ tag: 0x0132, ascii: '2026:11:20 12:00:00' }], [{ tag: 0x9003, ascii: '2026:09:06 08:54:42' }]);
		expect(readExifDate(buf)?.local).toBe('2026-09-06T08:54:42');
	});

	it('falls back to IFD0 DateTime when there is no EXIF sub-IFD', () => {
		const buf = jpeg([{ tag: 0x0132, ascii: '2026:11:20 12:00:00' }], null);
		expect(readExifDate(buf)).toEqual({ local: '2026-11-20T12:00:00', offset: null });
	});

	it('treats a zeroed camera clock as no date', () => {
		const buf = jpeg([], [{ tag: 0x9003, ascii: '0000:00:00 00:00:00' }]);
		expect(readExifDate(buf)).toBeNull();
	});

	it('returns null for files without EXIF or that are not JPEG', () => {
		expect(readExifDate(new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2]).buffer)).toBeNull();
		expect(readExifDate(new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)).toBeNull();
		expect(readExifDate(new ArrayBuffer(0))).toBeNull();
	});

	it('survives a truncated buffer', () => {
		const buf = jpeg([], [{ tag: 0x9003, ascii: '2026:09:06 08:54:42' }]);
		expect(readExifDate(buf.slice(0, 30))).toBeNull();
	});
});
