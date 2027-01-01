/**
 * DENTE Dental CRM — Shared KKT Protocol Framing Facade (ATOL v3/JSON & Shtrikh-M)
 * Wave W24 Decomposition: <= 260 lines, 100% export parity + FFD 1.2 TLV encoder
 */

const crypto = require("node:crypto");
const {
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
} = require("./kktTlvEncoder.cjs");
const {
	mapAtolKktErrorCode,
	mapShtrikhKktErrorCode,
	computeXorChecksum,
	tryExtractJsonFromKktBuffer,
	build54FzQrString,
	isKktTcpResponseComplete,
	makeUnreachableStatus,
	parseKktStatusFrame,
	parseKktTcpResponse,
} = require("./kktResponseParsers.cjs");

function encodeUIntLE40(value) {
	const buf = Buffer.alloc(5);
	const bounded = Math.max(0, Math.round(Number(value) || 0));
	buf.writeUIntLE(Math.min(bounded, 0xffffffffff), 0, 5);
	return buf;
}

/**
 * Exact integer-string shift helpers avoiding floating-point `* 100` / `/ 100` division.
 */
function kopecksToRublesNumberCjs(kopecks) {
	const wholeInt = Math.trunc(Number(kopecks) || 0);
	if (wholeInt === 0) return 0;
	const sign = wholeInt < 0 ? "-" : "";
	const digits = String(Math.abs(wholeInt)).padStart(3, "0");
	return Number(`${sign}${digits.slice(0, -2)}.${digits.slice(-2)}`);
}

function rublesToKopecksCjs(rubles) {
	if (typeof rubles === "bigint") return Number(rubles);
	const raw = String(rubles ?? "0").trim().replace(",", ".");
	const match = /^(-?)(\d+)(?:\.(\d*))?$/.exec(raw);
	if (!match) return 0;
	const sign = match[1] === "-" ? -1 : 1;
	const rubDigits = match[2];
	const fracRaw = match[3] ?? "";
	const kopDigits = `${fracRaw}00`.slice(0, 2);
	const roundUp = fracRaw.length > 2 && Number(fracRaw[2]) >= 5 ? 1 : 0;
	return sign * (Number.parseInt(`${rubDigits}${kopDigits}`, 10) + roundUp);
}

const ATOL_TAXATION_BY_CODE = {
	1: "osn",
	2: "usnIncome",
	4: "usnIncomeOutcome",
	16: "esn",
	32: "patent",
	osn: "osn",
	usn_income: "usnIncome",
	usnIncome: "usnIncome",
	usn_income_expense: "usnIncomeOutcome",
	usnIncomeOutcome: "usnIncomeOutcome",
	esxn: "esn",
	esn: "esn",
	psn: "patent",
	patent: "patent",
};

const ATOL_VAT_BY_CODE = {
	1: "vat20", 2: "vat10", 3: "vat120", 4: "vat110", 5: "vat0", 6: "none",
	7: "vat5", 8: "vat7", 9: "vat105", 10: "vat107", 11: "vat22", 12: "vat122",
	vat_20: "vat20", vat20: "vat20", vat_10: "vat10", vat10: "vat10",
	vat_20_120: "vat120", vat120: "vat120", vat_10_110: "vat110", vat110: "vat110",
	vat_0: "vat0", vat0: "vat0", vat_none: "none", none: "none",
	vat_5: "vat5", vat5: "vat5", vat_7: "vat7", vat7: "vat7",
	vat_5_105: "vat105", vat105: "vat105", vat_7_107: "vat107", vat107: "vat107",
	vat_22: "vat22", vat22: "vat22", vat_22_122: "vat122", vat122: "vat122",
};

function resolveAtolVatType(rawVat) {
	if (rawVat === undefined || rawVat === null) return "none";
	if (!Object.prototype.hasOwnProperty.call(ATOL_VAT_BY_CODE, rawVat)) {
		throw new RangeError(`Неизвестная ставка НДС для АТОЛ ДТО 10: ${String(rawVat)}`);
	}
	return ATOL_VAT_BY_CODE[rawVat];
}

function resolveAtolTaxationType(rawTaxation) {
	if (rawTaxation === undefined || rawTaxation === null) return "usnIncome";
	if (!Object.prototype.hasOwnProperty.call(ATOL_TAXATION_BY_CODE, rawTaxation)) {
		throw new RangeError(`Неизвестная система налогообложения для АТОЛ ДТО 10: ${String(rawTaxation)}`);
	}
	return ATOL_TAXATION_BY_CODE[rawTaxation];
}

function buildAtol10ReceiptEnvelope(payload) {
	const p = payload && typeof payload === "object" ? payload : {};
	// ATOL DTO 10 Web Server API v2 (`POST /api/v2/requests`) requires `request` to be an array of task objects.
	// https://integration.atol.ru/ (Web Requests REST API v2)
	if (typeof p.uuid === "string" && p.request && typeof p.request === "object") {
		return {
			...p,
			request: Array.isArray(p.request) ? p.request : [p.request],
		};
	}
	const uuid =
		(typeof p.externalRequestId === "string" && p.externalRequestId) ||
		(typeof p.uuid === "string" && p.uuid) ||
		crypto.randomUUID();
	if (typeof p.type === "string" && Array.isArray(p.items)) {
		return { uuid, request: [p] };
	}

	const opType =
		p.tag1054_operationType === 2 || p.operationType === "income_return" || p.type === "sellReturn"
			? "sellReturn"
			: "sell";
	const rawTaxation = p.tag1055_taxationSystem ?? p.taxationType ?? p.taxationSystem;
	const taxationType = resolveAtolTaxationType(rawTaxation);

	const hasExplicitTotal =
		(p.totalKopecks !== undefined && p.totalKopecks !== null) ||
		(p.totalRub !== undefined && p.totalRub !== null) ||
		(p.total !== undefined && p.total !== null);
	let explicitTotalKopecks = null;
	if (p.totalKopecks !== undefined && p.totalKopecks !== null) {
		const numKop = typeof p.totalKopecks === "bigint" ? Number(p.totalKopecks) : Number(p.totalKopecks);
		if (!Number.isFinite(numKop) || numKop < 0) {
			throw new RangeError(`Некорректная сумма чека АТОЛ ДТО 10 (totalKopecks): ${String(p.totalKopecks)}`);
		}
		explicitTotalKopecks = Math.round(numKop);
	} else if (p.totalRub !== undefined && p.totalRub !== null) {
		explicitTotalKopecks = rublesToKopecksCjs(p.totalRub);
	} else if (p.total !== undefined && p.total !== null) {
		explicitTotalKopecks = rublesToKopecksCjs(p.total);
	}

	const rawItems = Array.isArray(p.items) && p.items.length > 0
		? p.items
		: explicitTotalKopecks !== null
			? [{ name: p.note || "Медицинская услуга", priceKopecks: explicitTotalKopecks, quantity: 1, amountKopecks: explicitTotalKopecks }]
			: [];

	let derivedItemsTotalKopecks = 0;
	const items = rawItems.map((it) => {
		const qty = it?.quantity === undefined || it?.quantity === null ? 1 : Number(it.quantity);
		if (!Number.isFinite(qty) || qty <= 0) {
			throw new RangeError(`Некорректное количество позиции чека АТОЛ ДТО 10: ${String(it?.quantity)}`);
		}
		const priceKopecks =
			typeof it.priceKopecks === "number"
				? Math.round(it.priceKopecks)
				: rublesToKopecksCjs(it.price ?? it.priceRub ?? 0);
		if (!Number.isFinite(priceKopecks) || priceKopecks < 0) {
			throw new RangeError(`Некорректная цена позиции чека АТОЛ ДТО 10: ${String(it?.priceKopecks ?? it?.price ?? it?.priceRub)}`);
		}
		const amountKopecks =
			typeof it.amountKopecks === "number"
				? Math.round(it.amountKopecks)
				: it.amount !== undefined
					? rublesToKopecksCjs(it.amount)
					: Math.round(priceKopecks * qty);
		if (!Number.isFinite(amountKopecks) || amountKopecks < 0) {
			throw new RangeError(`Некорректная сумма позиции чека АТОЛ ДТО 10: ${String(it?.amountKopecks ?? it?.amount)}`);
		}
		derivedItemsTotalKopecks += amountKopecks;
		const rawVat = it.tag1199_vatRate ?? it.vatRate ?? it.tax?.type;
		return {
			type: "position",
			name: String(it.tag1030_subjectName || it.name || "Медицинская услуга").slice(0, 128),
			price: kopecksToRublesNumberCjs(priceKopecks),
			quantity: qty,
			amount: kopecksToRublesNumberCjs(amountKopecks),
			paymentMethod: it.paymentMethod || "fullPayment",
			paymentObject: it.paymentObject || "service",
			tax: { type: resolveAtolVatType(rawVat) },
		};
	});

	const totalKopecks = hasExplicitTotal ? (explicitTotalKopecks ?? 0) : derivedItemsTotalKopecks;
	if (!Number.isFinite(totalKopecks) || totalKopecks <= 0) {
		throw new RangeError(`Сумма чека АТОЛ ДТО 10 должна быть больше 0 копеек (получено: ${String(totalKopecks)})`);
	}

	const paymentSummary = p.payments && !Array.isArray(p.payments) ? p.payments : null;
	const payments = Array.isArray(p.payments)
		? p.payments
		: (() => {
				const list = [];
				const cashKop = Number(paymentSummary?.cashKopecks ?? 0);
				const elecKop = Number(paymentSummary?.electronicCardKopecks ?? 0) + Number(paymentSummary?.sbpKopecks ?? 0);
				const prepaidKop = Number(paymentSummary?.prepaidKopecks ?? 0);
				if (cashKop > 0) list.push({ type: "cash", sum: kopecksToRublesNumberCjs(cashKop) });
				if (elecKop > 0) list.push({ type: "electronically", sum: kopecksToRublesNumberCjs(elecKop) });
				if (prepaidKop > 0) list.push({ type: "prepaid", sum: kopecksToRublesNumberCjs(prepaidKop) });
				if (list.length === 0 && totalKopecks > 0) {
					const fallbackType =
						p.paymentType === "cash"
							? "cash"
							: p.paymentType === "deposit" || p.paymentType === "prepaid"
								? "prepaid"
								: "electronically";
					list.push({ type: fallbackType, sum: kopecksToRublesNumberCjs(totalKopecks) });
				}
				return list;
			})();
	if (payments.length === 0) {
		throw new RangeError("Невозможно сформировать чек АТОЛ ДТО 10 без оплат (payments.length === 0)");
	}

	// Tag 1021 (operator.name) is required by 54-FZ FFD 1.2 on manual cash desks unless configured in KKT memory.
	return {
		uuid,
		request: [
			{
				type: opType,
				taxationType,
				operator: {
					name: String(p.tag1021_cashierName || p.cashierName || p.operator?.name || "Кассир"),
					...(p.tag1203_cashierInn || p.operator?.vatin
						? { vatin: String(p.tag1203_cashierInn || p.operator?.vatin) }
						: {}),
				},
				...(p.tag1008_customerContact || p.clientInfo?.emailOrPhone
					? { clientInfo: { emailOrPhone: String(p.tag1008_customerContact || p.clientInfo?.emailOrPhone) } }
					: {}),
				items,
				payments,
				total: kopecksToRublesNumberCjs(totalKopecks),
			},
		],
	};
}

function buildShtrikhMCommandPacket(commandCode, dataBuffer = Buffer.alloc(0), password = 30) {
	const passwordBuf = Buffer.alloc(4);
	passwordBuf.writeUInt32LE(password, 0);
	const length = 1 + 4 + dataBuffer.length;
	const header = Buffer.from([0x02, length, commandCode]);
	const payload = Buffer.concat([header, passwordBuf, dataBuffer]);
	const crc = computeXorChecksum(payload, 1, payload.length);
	return Buffer.concat([payload, Buffer.from([crc])]);
}

function buildAtolV3StatusPacket() {
	const payload = Buffer.from([0x02, 0x01, 0x3f]);
	const lrc = computeXorChecksum(payload, 1, payload.length);
	return Buffer.concat([payload, Buffer.from([lrc])]);
}

function buildAtolStatusHttpRequest(host, port) {
	const body = JSON.stringify({
		uuid: crypto.randomUUID(),
		request: [{ type: "getDeviceStatus" }],
	});
	return Buffer.from(
		[
			"POST /api/v2/requests HTTP/1.1",
			`Host: ${host}:${port}`,
			"Content-Type: application/json",
			`Content-Length: ${Buffer.byteLength(body, "utf8")}`,
			"Connection: close",
			"",
			body,
		].join("\r\n"),
		"utf8",
	);
}

module.exports = {
	buildShtrikhExtendedCommandPacket: (subCommand, dataBuf = Buffer.alloc(0), password = 30) =>
		buildShtrikhMCommandPacket(
			0xff,
			Buffer.concat([Buffer.from([subCommand & 0xff]), dataBuf]),
			password,
		),
	FFD12_VAT_CODE_BY_RATE,
	FN_SHIFT_WARNING_MS,
	FN_SHIFT_HARD_LIMIT_MS,
	mapAtolKktErrorCode,
	mapShtrikhKktErrorCode,
	computeXorChecksum,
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
	resolveAtolTaxationType,
	resolveAtolVatType,
	computeItemVatKopecksBigInt,
	decodeTlvStream,
	decodeVlnBigInt,
	orderReceiptTagEntries,
	encodeFfd12ReceiptTlv,
	evaluateFnShift24hGuard,
	encodeUIntLE40,
	kopecksToRublesNumberCjs,
	rublesToKopecksCjs,
	buildAtol10ReceiptEnvelope,
	buildShtrikhMCommandPacket,
	buildAtolV3StatusPacket,
	buildAtolStatusHttpRequest,
	tryExtractJsonFromKktBuffer,
	build54FzQrString,
	isKktTcpResponseComplete,
	makeUnreachableStatus,
	parseKktStatusFrame,
	parseKktTcpResponse,
};
