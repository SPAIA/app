/**
 * When a JPEG was taken, read from its EXIF block. Same approach as
 * imageDimensions.ts: walk the bytes, no decode, no dependency.
 *
 * EXIF stores the camera's wall-clock time with no zone. Newer cameras and
 * phones add OffsetTimeOriginal; when that's missing the caller has to decide
 * which zone the clock was in.
 */
export interface ExifDate {
	/** Camera wall-clock time, "YYYY-MM-DDTHH:MM:SS". */
	local: string;
	/** "+01:00" style offset when the file records one. */
	offset: string | null;
}

const TAG_DATETIME = 0x0132; // IFD0: last modified, the fallback
const TAG_EXIF_IFD = 0x8769;
const TAG_DATETIME_ORIGINAL = 0x9003;
const TAG_OFFSET_ORIGINAL = 0x9011;
const TAG_OFFSET = 0x9010; // pairs with DateTime

export function readExifDate(buf: ArrayBuffer): ExifDate | null {
	const view = new DataView(buf);
	if (view.byteLength < 4 || view.getUint16(0) !== 0xffd8) return null;

	let offset = 2;
	while (offset + 4 <= view.byteLength) {
		if (view.getUint8(offset) !== 0xff) return null;
		const marker = view.getUint8(offset + 1);
		// Start of scan: image data follows, so there's no EXIF block.
		if (marker === 0xda) return null;
		const length = view.getUint16(offset + 2);
		if (marker === 0xe1 && isExifHeader(view, offset + 4)) {
			return readTiff(view, offset + 10, Math.min(offset + 2 + length, view.byteLength));
		}
		offset += 2 + length;
	}
	return null;
}

function isExifHeader(view: DataView, at: number): boolean {
	if (at + 6 > view.byteLength) return false;
	// "Exif\0\0"
	return view.getUint32(at) === 0x45786966 && view.getUint16(at + 4) === 0;
}

function readTiff(view: DataView, start: number, end: number): ExifDate | null {
	if (start + 8 > end) return null;
	const order = view.getUint16(start);
	if (order !== 0x4949 && order !== 0x4d4d) return null;
	const le = order === 0x4949;

	const ifd0 = readIfd(view, start, end, start + view.getUint32(start + 4, le), le);
	if (!ifd0) return null;

	let original: string | null = null;
	let originalOffset: string | null = null;
	let fallbackOffset: string | null = null;
	const exifPointer = ifd0.get(TAG_EXIF_IFD);
	if (exifPointer) {
		const exif = readIfd(view, start, end, start + view.getUint32(exifPointer.valueAt, le), le);
		if (exif) {
			original = readAscii(view, start, end, exif.get(TAG_DATETIME_ORIGINAL), le);
			originalOffset = readAscii(view, start, end, exif.get(TAG_OFFSET_ORIGINAL), le);
			fallbackOffset = readAscii(view, start, end, exif.get(TAG_OFFSET), le);
		}
	}

	const fromOriginal = parseExifDateTime(original);
	if (fromOriginal) return { local: fromOriginal, offset: parseOffset(originalOffset) };
	const fromModified = parseExifDateTime(readAscii(view, start, end, ifd0.get(TAG_DATETIME), le));
	if (fromModified) return { local: fromModified, offset: parseOffset(fallbackOffset) };
	return null;
}

interface IfdEntry {
	type: number;
	count: number;
	/** Where the 4-byte value/offset field sits. */
	valueAt: number;
}

function readIfd(view: DataView, tiffStart: number, end: number, at: number, le: boolean): Map<number, IfdEntry> | null {
	if (at < tiffStart || at + 2 > end) return null;
	const count = view.getUint16(at, le);
	const entries = new Map<number, IfdEntry>();
	for (let i = 0; i < count; i++) {
		const e = at + 2 + i * 12;
		if (e + 12 > end) break;
		entries.set(view.getUint16(e, le), {
			type: view.getUint16(e + 2, le),
			count: view.getUint32(e + 4, le),
			valueAt: e + 8
		});
	}
	return entries;
}

function readAscii(view: DataView, tiffStart: number, end: number, entry: IfdEntry | undefined, le: boolean): string | null {
	if (!entry || entry.type !== 2 || entry.count === 0) return null;
	// Up to 4 bytes live inline; longer strings sit at an offset from the TIFF start.
	const at = entry.count <= 4 ? entry.valueAt : tiffStart + view.getUint32(entry.valueAt, le);
	if (at + entry.count > end) return null;
	let s = '';
	for (let i = 0; i < entry.count; i++) {
		const c = view.getUint8(at + i);
		if (c === 0) break;
		s += String.fromCharCode(c);
	}
	return s;
}

/** "2026:09:06 08:54:42" → "2026-09-06T08:54:42". Blank or zeroed clocks ("0000:00:00 …") give null. */
function parseExifDateTime(s: string | null): string | null {
	const m = s?.trim().match(/^(\d{4}):(\d{2}):(\d{2}) (\d{2}):(\d{2}):(\d{2})$/);
	if (!m) return null;
	const [, y, mo, d, h, mi, se] = m;
	if (y === '0000' || mo === '00' || d === '00') return null;
	return `${y}-${mo}-${d}T${h}:${mi}:${se}`;
}

function parseOffset(s: string | null): string | null {
	const m = s?.trim().match(/^[+-]\d{2}:\d{2}$/);
	return m ? m[0] : null;
}
