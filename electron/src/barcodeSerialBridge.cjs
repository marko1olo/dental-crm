/**
 * DENTE Dental CRM — Virtual COM 2D Scanner (`GS 0x1D`) & RU->EN Keyboard-Wedge Bridge (H5)
 *
 * Preserves ASCII Group Separator `0x1D` (`\x1d`) byte-for-byte in GS1 DataMatrix codes
 * using a raw `Buffer` 80ms frame accumulator instead of newline-only `.trim()` splitting.
 */

const RU_TO_EN_KEYBOARD_MAP = {
	й: "q", ц: "w", у: "e", к: "r", е: "t", н: "y", г: "u", ш: "i", щ: "o", з: "p",
	х: "[", ъ: "]", ф: "a", ы: "s", в: "d", а: "f", п: "g", р: "h", о: "j", л: "k",
	д: "l", ж: ";", э: "'", я: "z", ч: "x", с: "c", м: "v", и: "b", т: "n", ь: "m",
	б: ",", ю: ".",
	Й: "Q", Ц: "W", У: "E", К: "R", Е: "T", Н: "Y", Г: "U", Ш: "I", Щ: "O", З: "P",
	Х: "{", Ъ: "}", Ф: "A", Ы: "S", В: "D", А: "F", П: "G", Р: "H", О: "J", Л: "K",
	Д: "L", Ж: ":", Э: '"', Я: "Z", Ч: "X", С: "C", М: "V", И: "B", Т: "N", Ь: "M",
	Б: "<", Ю: ">",
};

function normalizeKeyboardWedgeLayout(rawInput) {
	let out = "";
	for (const ch of String(rawInput || "")) {
		out += RU_TO_EN_KEYBOARD_MAP[ch] ?? ch;
	}
	return out;
}

/**
 * Strips trailing CR/LF line terminators ONLY, strictly preserving embedded `\x1d` (`GS 0x1D`) bytes!
 */
function stripTrailingLineEndingsOnly(buf) {
	let start = 0;
	let end = buf.length;
	while (start < end && (buf[start] === 0x0d || buf[start] === 0x0a)) start += 1;
	while (end > start && (buf[end - 1] === 0x0d || buf[end - 1] === 0x0a)) end -= 1;
	return buf.subarray(start, end);
}

/**
 * Lightweight GS1 DataMatrix parser preserving `0x1D` boundaries for (01) GTIN, (21) Serial, (91)/(92)/(93) crypto.
 */
function parseGs1DataMatrixRaw(rawBufferOrString) {
	const buf = Buffer.isBuffer(rawBufferOrString)
		? stripTrailingLineEndingsOnly(rawBufferOrString)
		: Buffer.from(normalizeKeyboardWedgeLayout(rawBufferOrString), "latin1");
	const raw = buf.toString("latin1");
	const hasGsSeparator = buf.includes(0x1d);

	let gtin = null;
	let serialNumber = null;
	let cryptoKey = null;
	let cryptoTail = null;

	const cleanSegments = raw.split("\x1d");
	const firstSeg = cleanSegments[0] || "";
	if (firstSeg.startsWith("01") && firstSeg.length >= 16) {
		gtin = firstSeg.slice(2, 16);
		const afterGtin = firstSeg.slice(16);
		if (afterGtin.startsWith("21")) {
			serialNumber = afterGtin.slice(2);
		}
	}
	for (let i = 1; i < cleanSegments.length; i += 1) {
		const seg = cleanSegments[i] || "";
		if (!serialNumber && seg.startsWith("21")) {
			serialNumber = seg.slice(2);
		} else if (seg.startsWith("91")) {
			cryptoKey = seg.slice(2);
		} else if (seg.startsWith("92")) {
			cryptoTail = seg.slice(2);
		} else if (!cryptoTail && seg.startsWith("93")) {
			cryptoTail = seg.slice(2);
		}
	}

	return {
		rawCode: raw,
		hasGsSeparator,
		gsCount: (raw.match(/\x1d/g) || []).length,
		gtin,
		serialNumber,
		cryptoKey,
		cryptoTail,
		isChestnyZnak: Boolean(gtin && serialNumber && (cryptoKey || cryptoTail)),
	};
}

let lastScannedRecord = null;

function recordLastScannedBarcode(rawBufferOrString, symbology = "GS1 DataMatrix") {
	const parsed = parseGs1DataMatrixRaw(rawBufferOrString);
	lastScannedRecord = {
		barcode: parsed.rawCode,
		timestamp: new Date().toISOString(),
		symbology,
		gtin: parsed.gtin || undefined,
		serial: parsed.serialNumber || undefined,
		isChestnyZnak: parsed.isChestnyZnak,
	};
	return lastScannedRecord;
}

function getLastScannedBarcode() {
	return lastScannedRecord ? { ...lastScannedRecord } : null;
}

function clearLastScannedBarcode() {
	lastScannedRecord = null;
}

/**
 * Raw Buffer 80ms accumulator for Virtual COM CDC barcode scanners (preserves embedded 0x1D GS bytes).
 */
function createVirtualComScannerAccumulator({ idleFlushMs = 80, onScan } = {}) {
	let chunks = [];
	let timer = null;

	const flush = () => {
		if (timer) {
			clearTimeout(timer);
			timer = null;
		}
		if (chunks.length === 0) return;
		const fullBuf = stripTrailingLineEndingsOnly(Buffer.concat(chunks));
		chunks = [];
		if (fullBuf.length === 0) return;
		const parsed = parseGs1DataMatrixRaw(fullBuf);
		lastScannedRecord = {
			barcode: parsed.rawCode,
			timestamp: new Date().toISOString(),
			symbology: "GS1 DataMatrix",
			gtin: parsed.gtin || undefined,
			serial: parsed.serialNumber || undefined,
			isChestnyZnak: parsed.isChestnyZnak,
		};
		if (typeof onScan === "function") {
			onScan(parsed);
		}
	};

	const pushChunk = (chunk) => {
		const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "latin1");
		if (buf.length === 0) return;
		chunks.push(buf);
		const lastByte = buf[buf.length - 1];
		if (lastByte === 0x0d || lastByte === 0x0a) {
			flush();
			return;
		}
		if (timer) clearTimeout(timer);
		timer = setTimeout(flush, idleFlushMs);
		if (typeof timer.unref === "function") timer.unref();
	};

	const destroy = () => {
		if (timer) {
			clearTimeout(timer);
			timer = null;
		}
		chunks = [];
	};

	return { pushChunk, flush, destroy };
}

module.exports = {
	normalizeKeyboardWedgeLayout,
	stripTrailingLineEndingsOnly,
	parseGs1DataMatrixRaw,
	recordLastScannedBarcode,
	getLastScannedBarcode,
	clearLastScannedBarcode,
	createVirtualComScannerAccumulator,
};
