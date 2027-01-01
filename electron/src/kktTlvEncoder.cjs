/**
 * DENTE Dental CRM — FFD 1.2 TLV Binary Encoder & 24h FN Shift Guard
 * (Wave W24 / Order FNS No. ED-7-20/1038@ / 54-FZ / 176-FZ / MINE-27)
 *
 * Pure COM/TCP-free encoder for deterministic byte-level verification in CI:
 * - Tag 1199: Item VAT rate (incl. USN 5%=7, 7%=8, 5/105=9, 7/107=10, Art.149 None=6)
 * - Tags 1105 & 1183: Total receipt sum without VAT (Art. 149 NK RF medical services)
 * - Tags 1115 / 1119 / 1120: Structured STLV VAT breakdown by rate (USN 5%/7% Order ED-7-20/1038@)
 * - Tag 1215: Advance / prepayment offset sum (VLN in kopecks)
 * - Tag 1020: Receipt grand total (VLN in kopecks)
 * - Rejects non-FFD tags 10531 (MDLP schema code) and 701
 * - 24h FN shift guard (`evaluateFnShift24hGuard`)
 */

const CP1251_SPECIAL_UNICODE = {
	0x0402: 0x80, 0x0403: 0x81, 0x201a: 0x82, 0x0453: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87,
	0x20ac: 0x88, 0x2030: 0x89, 0x0409: 0x8a, 0x2039: 0x8b, 0x040a: 0x8c, 0x040c: 0x8d, 0x040b: 0x8e, 0x040f: 0x8f,
	0x0452: 0x90, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97,
	0x2122: 0x99, 0x0459: 0x9a, 0x203a: 0x9b, 0x045a: 0x9c, 0x045c: 0x9d, 0x045b: 0x9e, 0x045f: 0x9f, 0x00a0: 0xa0,
	0x040e: 0xa1, 0x045e: 0xa2, 0x0408: 0xa3, 0x00a4: 0xa4, 0x0490: 0xa5, 0x00a6: 0xa6, 0x00a7: 0xa7, 0x0401: 0xa8,
	0x00a9: 0xa9, 0x0404: 0xaa, 0x00ab: 0xab, 0x00ac: 0xac, 0x00ad: 0xad, 0x00ae: 0xae, 0x0407: 0xaf, 0x00b0: 0xb0,
	0x00b1: 0xb1, 0x0406: 0xb2, 0x0456: 0xb3, 0x0491: 0xb4, 0x00b5: 0xb5, 0x00b6: 0xb6, 0x00b7: 0xb7, 0x0451: 0xb8,
	0x2116: 0xb9, 0x0454: 0xba, 0x00bb: 0xbb, 0x0458: 0xbc, 0x0405: 0xbd, 0x0455: 0xbe, 0x0457: 0xbf,
};

const FFD12_VAT_CODE_BY_RATE = {
	1: 1, vat20: 1, vat_20: 1,
	2: 2, vat10: 2, vat_10: 2,
	3: 3, vat120: 3, vat_20_120: 3,
	4: 4, vat110: 4, vat_10_110: 4,
	5: 5, vat0: 5, vat_0: 5,
	6: 6, none: 6, vat_none: 6,
	7: 7, vat5: 7, vat_5: 7,
	8: 8, vat7: 8, vat_7: 8,
	9: 9, vat105: 9, vat_5_105: 9,
	10: 10, vat107: 10, vat_7_107: 10,
	// Order FNS No. ED-7-20/1050@ (08.12.2025): 22% = 11, 22/122 = 12
	11: 11, vat22: 11, vat_22: 11,
	12: 12, vat122: 12, vat_22_122: 12,
};

const VAT_FRACTION_BY_TAG1199 = {
	1: { num: 20n, den: 120n },
	2: { num: 10n, den: 110n },
	3: { num: 20n, den: 120n },
	4: { num: 10n, den: 110n },
	5: { num: 0n, den: 1n },
	6: { num: 0n, den: 1n },
	7: { num: 5n, den: 105n },
	8: { num: 7n, den: 107n },
	9: { num: 5n, den: 105n },
	10: { num: 7n, den: 107n },
	11: { num: 22n, den: 122n },
	12: { num: 22n, den: 122n },
};

// Shtrikh-M Table 6 ("Налоговые ставки") default row indices (1..12)
// https://www.shtrih-m.ru/ — firmware with USN 5%/7% & 2026 22%/22/122 rows
const SHTRIKH_TABLE6_TAX_BY_TAG1199 = {
	1: 1, // 20%
	2: 2, // 10%
	5: 3, // 0%
	6: 4, // Без НДС (ст. 149 НК РФ)
	3: 5, // 20/120
	4: 6, // 10/110
	7: 7, // 5%
	8: 8, // 7%
	9: 9, // 5/105
	10: 10, // 7/107
	11: 11, // 22%
	12: 12, // 22/122
};

const FN_SHIFT_WARNING_MS = (23 * 60 + 45) * 60 * 1000;
const FN_SHIFT_HARD_LIMIT_MS = 24 * 60 * 60 * 1000;

function encodeWindows1251(text) {
	const str = typeof text === "string" ? text : String(text ?? "");
	const out = Buffer.alloc(str.length);
	for (let i = 0; i < str.length; i++) {
		const code = str.charCodeAt(i);
		if (code <= 0x7f) {
			out[i] = code;
		} else if (code >= 0x0410 && code <= 0x044f) {
			out[i] = code - 0x0410 + 0xc0;
		} else {
			out[i] = CP1251_SPECIAL_UNICODE[code] ?? 0x3f;
		}
	}
	return out;
}

function toBigIntKopecks(val) {
	if (typeof val === "bigint") return val;
	if (typeof val === "number" && Number.isFinite(val)) return BigInt(Math.round(val));
	if (typeof val === "string" && /^-?\d+$/.test(val.trim())) return BigInt(val.trim());
	return 0n;
}

function encodeTlvTag(tagId, valueBuf) {
	const payload = Buffer.isBuffer(valueBuf) ? valueBuf : Buffer.from(valueBuf || []);
	const header = Buffer.alloc(4);
	header.writeUInt16LE(tagId & 0xffff, 0);
	header.writeUInt16LE(payload.length & 0xffff, 2);
	return Buffer.concat([header, payload]);
}

function encodeTlvUint8(tagId, value) {
	return encodeTlvTag(tagId, Buffer.from([Number(value) & 0xff]));
}

/**
 * Encodes FFD VLN (variable-length little-endian unsigned integer, 1..8 bytes) for kopeck sums.
 */
function encodeVlnBigInt(valueBigInt) {
	let n = valueBigInt < 0n ? 0n : valueBigInt;
	if (n === 0n) return Buffer.from([0]);
	const bytes = [];
	while (n > 0n) {
		bytes.push(Number(n & 0xffn));
		n >>= 8n;
	}
	return Buffer.from(bytes);
}

function encodeTlvVln(tagId, kopecks) {
	return encodeTlvTag(tagId, encodeVlnBigInt(toBigIntKopecks(kopecks)));
}

function encodeTlvStringCp1251(tagId, text) {
	return encodeTlvTag(tagId, encodeWindows1251(text));
}

function resolveTag1199VatCode(rawVat) {
	if (rawVat === undefined || rawVat === null) return 6;
	if (!Object.prototype.hasOwnProperty.call(FFD12_VAT_CODE_BY_RATE, rawVat)) {
		throw new RangeError(`Неизвестная ставка НДС для кассового чека (тег 1199): ${String(rawVat)}`);
	}
	return FFD12_VAT_CODE_BY_RATE[rawVat];
}

function resolveShtrikhTaxCode(rawVat) {
	const tag1199 = resolveTag1199VatCode(rawVat);
	if (!Object.prototype.hasOwnProperty.call(SHTRIKH_TABLE6_TAX_BY_TAG1199, tag1199)) {
		throw new RangeError(`Неизвестный код налога ШТРИХ-М (Таблица 6) для тега 1199: ${tag1199}`);
	}
	return SHTRIKH_TABLE6_TAX_BY_TAG1199[tag1199];
}

function computeItemVatKopecksBigInt(amountKopecks, vatCode1199) {
	const amount = toBigIntKopecks(amountKopecks);
	const frac = VAT_FRACTION_BY_TAG1199[vatCode1199];
	if (!frac || frac.num === 0n || amount <= 0n) return 0n;
	// Standard half-up integer rounding in BigInt: (amount * num + den / 2) / den
	return (amount * frac.num + frac.den / 2n) / frac.den;
}

/**
 * Decodes a binary TLV stream into an ordered array of `{ tagId, length, value, offset }` records.
 */
function decodeTlvStream(buf) {
	const records = [];
	let offset = 0;
	while (offset + 4 <= buf.length) {
		const tagId = buf.readUInt16LE(offset);
		const length = buf.readUInt16LE(offset + 2);
		const start = offset + 4;
		const end = start + length;
		if (end > buf.length) break;
		records.push({
			tagId,
			length,
			offset,
			value: buf.subarray(start, end),
		});
		offset = end;
	}
	return records;
}

function decodeVlnBigInt(buf) {
	let out = 0n;
	for (let i = buf.length - 1; i >= 0; i--) {
		out = (out << 8n) | BigInt(buf[i] ?? 0);
	}
	return out;
}

const FORBIDDEN_NON_FFD12_TAGS = new Set([10531, 701]);

/**
 * Rejects non-FFD receipt tags (10531 is an MDLP schema code, 701 is non-statutory in FFD 1.2)
 * and preserves caller order for statutory FFD 1.2 tags.
 */
function orderReceiptTagEntries(entries) {
	const list = Array.isArray(entries) ? [...entries] : [];
	for (const entry of list) {
		if (entry && FORBIDDEN_NON_FFD12_TAGS.has(entry.tagId)) {
			throw new RangeError(
				`Тег ${entry.tagId} не является допустимым тегом кассового чека (10531 относится к схемам маркировки).`,
			);
		}
	}
	return list;
}

/**
 * Encodes a complete FFD 1.2 fiscal receipt TLV buffer (Order FNS No. ED-7-20/1038@).
 * Handles mixed clinic receipts: Art. 149 medical services (no VAT -> tags 1105/1183)
 * + retail goods under USN VAT 5% / 7% / 5/105 / 7/107 (tag 1199 + STLV 1115 -> 1119 -> 1120)
 * + receipt total (tag 1020) + prepayment offset (tag 1215).
 */
function encodeFfd12ReceiptTlv(receipt = {}) {
	const items = Array.isArray(receipt.items) ? receipt.items : [];
	const tagEntries = [];

	const opType = receipt.tag1054_operationType === 2 || receipt.operationType === "income_return" ? 2 : 1;
	tagEntries.push({ tagId: 1054, buf: encodeTlvUint8(1054, opType) });

	let totalReceiptKop = 0n;
	let noVatSumKop = 0n;
	const vatSumByRateCode = new Map();

	for (const item of items) {
		const qty = Math.max(1, Number(item.quantity ?? 1) || 1);
		const priceKop = toBigIntKopecks(item.priceKopecks ?? 0);
		const amountKop =
			item.amountKopecks !== undefined
				? toBigIntKopecks(item.amountKopecks)
				: priceKop * BigInt(Math.round(qty));
		const vatCode = resolveTag1199VatCode(item.tag1199_vatRate ?? item.vatRate ?? item.tax?.type);
		const itemVatKop = computeItemVatKopecksBigInt(amountKop, vatCode);

		totalReceiptKop += amountKop;
		if (vatCode === 6) {
			noVatSumKop += amountKop;
		} else if (vatCode !== 5) {
			vatSumByRateCode.set(vatCode, (vatSumByRateCode.get(vatCode) ?? 0n) + itemVatKop);
		}

		const itemInner = Buffer.concat([
			encodeTlvStringCp1251(1030, String(item.tag1030_subjectName || item.name || "Медицинская услуга").slice(0, 128)),
			encodeTlvVln(1079, priceKop),
			encodeTlvVln(1043, amountKop),
			encodeTlvUint8(1199, vatCode),
			...(itemVatKop > 0n ? [encodeTlvVln(1200, itemVatKop)] : []),
		]);
		tagEntries.push({ tagId: 1059, buf: encodeTlvTag(1059, itemInner) });
	}

	// Art. 149 NK RF medical services without VAT -> Tags 1105 and 1183
	if (noVatSumKop > 0n) {
		tagEntries.push({ tagId: 1105, buf: encodeTlvVln(1105, noVatSumKop) });
		tagEntries.push({ tagId: 1183, buf: encodeTlvVln(1183, noVatSumKop) });
	}

	// Order ED-7-20/1038@ structured VAT totals: Tag 1115 -> [Tag 1119 -> (Tag 1199 + Tag 1120)]
	if (vatSumByRateCode.size > 0) {
		const vatRateBlocks = [];
		for (const [vatCode, vatSumKop] of vatSumByRateCode.entries()) {
			const tag1119Inner = Buffer.concat([
				encodeTlvUint8(1199, vatCode),
				encodeTlvVln(1120, vatSumKop),
			]);
			vatRateBlocks.push(encodeTlvTag(1119, tag1119Inner));
		}
		tagEntries.push({ tagId: 1115, buf: encodeTlvTag(1115, Buffer.concat(vatRateBlocks)) });
	}

	// Tag 1020: Receipt grand total
	tagEntries.push({ tagId: 1020, buf: encodeTlvVln(1020, totalReceiptKop) });

	// Tag 1215: Advance / prepayment offset
	const prepaidKop = toBigIntKopecks(
		receipt.tag1215_prepaidKopecks ?? receipt.payments?.prepaidKopecks ?? 0,
	);
	if (prepaidKop > 0n) {
		tagEntries.push({ tagId: 1215, buf: encodeTlvVln(1215, prepaidKop) });
	}

	// Reject phantom MDLP/non-FFD tags (10531 is an MDLP schema code, not an FFD 1.2 receipt tag)
	const tag701Val = receipt.tag701 ?? receipt.tag701_value;
	if (tag701Val !== undefined && tag701Val !== null) {
		throw new RangeError(
			"Тег 701 не является допустимым тегом кассового чека.",
		);
	}
	const tag10531Val = receipt.tag10531 ?? receipt.tag10531_value;
	if (tag10531Val !== undefined && tag10531Val !== null) {
		throw new RangeError(
			"Тег 10531 не является допустимым тегом кассового чека (это код схемы маркировки).",
		);
	}

	const ordered = orderReceiptTagEntries(tagEntries);
	const tlvBuffer = Buffer.concat(ordered.map((e) => e.buf));
	return {
		tlvBuffer,
		totalReceiptKopecks: totalReceiptKop,
		noVatSumKopecks: noVatSumKop,
		prepaidKopecks: prepaidKop,
		vatBreakdownByTag1199: Object.fromEntries(
			Array.from(vatSumByRateCode.entries()).map(([code, sum]) => [code, sum]),
		),
		orderedTagIds: ordered.map((e) => e.tagId),
	};
}

/**
 * Evaluates 24-hour FN fiscal shift limit strictly by UTC instant (MINE-27).
 */
function evaluateFnShift24hGuard({ shiftOpenedAtUtc, nowMs = Date.now() } = {}) {
	if (!shiftOpenedAtUtc) {
		return {
			shiftOpen: false,
			allowedToPrint: true,
			status: "shift_closed",
			elapsedMs: 0,
			remainingMs: FN_SHIFT_HARD_LIMIT_MS,
		};
	}
	const openedMs = typeof shiftOpenedAtUtc === "number" ? shiftOpenedAtUtc : Date.parse(String(shiftOpenedAtUtc));
	if (!Number.isFinite(openedMs)) {
		return {
			shiftOpen: false,
			allowedToPrint: false,
			status: "invalid_shift_timestamp",
			elapsedMs: 0,
			remainingMs: 0,
		};
	}
	const elapsedMs = Math.max(0, nowMs - openedMs);
	const remainingMs = Math.max(0, FN_SHIFT_HARD_LIMIT_MS - elapsedMs);
	if (elapsedMs >= FN_SHIFT_HARD_LIMIT_MS) {
		return {
			shiftOpen: true,
			allowedToPrint: false,
			status: "blocked_shift_expired_24h",
			elapsedMs,
			remainingMs: 0,
			reason: "Смена ФН превысила 24 часа — необходимо закрыть смену (Z-отчёт) до пробития нового чека",
		};
	}
	if (elapsedMs >= FN_SHIFT_WARNING_MS) {
		return {
			shiftOpen: true,
			allowedToPrint: true,
			status: "warning_close_soon",
			elapsedMs,
			remainingMs,
			reason: "До 24-часового лимита смены ФН осталось менее 15 минут",
		};
	}
	return {
		shiftOpen: true,
		allowedToPrint: true,
		status: "ok",
		elapsedMs,
		remainingMs,
	};
}

module.exports = {
	FFD12_VAT_CODE_BY_RATE,
	FN_SHIFT_WARNING_MS,
	FN_SHIFT_HARD_LIMIT_MS,
	encodeWindows1251,
	toBigIntKopecks,
	encodeTlvTag,
	encodeTlvUint8,
	encodeVlnBigInt,
	encodeTlvVln,
	encodeTlvStringCp1251,
	resolveTag1199VatCode,
	resolveShtrikhTaxCode,
	SHTRIKH_TABLE6_TAX_BY_TAG1199,
	computeItemVatKopecksBigInt,
	decodeTlvStream,
	decodeVlnBigInt,
	orderReceiptTagEntries,
	encodeFfd12ReceiptTlv,
	evaluateFnShift24hGuard,
};
