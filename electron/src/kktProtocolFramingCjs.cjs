/**
 * DENTE Dental CRM — Shared KKT Protocol Framing & Parsers (ATOL v3/JSON & Shtrikh-M)
 */

const crypto = require("node:crypto");
const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("KktProtocolFraming");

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
	1: "vat20",
	2: "vat10",
	3: "vat120",
	4: "vat110",
	5: "vat0",
	6: "none",
	7: "vat5",
	8: "vat7",
	9: "vat105",
	10: "vat107",
	vat_20: "vat20",
	vat20: "vat20",
	vat_10: "vat10",
	vat10: "vat10",
	vat_20_120: "vat120",
	vat120: "vat120",
	vat_10_110: "vat110",
	vat110: "vat110",
	vat_0: "vat0",
	vat0: "vat0",
	vat_none: "none",
	none: "none",
	vat_5: "vat5",
	vat5: "vat5",
	vat_7: "vat7",
	vat7: "vat7",
	vat_5_105: "vat105",
	vat105: "vat105",
	vat_7_107: "vat107",
	vat107: "vat107",
	vat_22: "vat22",
	vat22: "vat22",
	vat_22_122: "vat122",
	vat122: "vat122",
};

function buildAtol10ReceiptEnvelope(payload) {
	const p = payload && typeof payload === "object" ? payload : {};
	if (typeof p.uuid === "string" && p.request && typeof p.request === "object") {
		return p;
	}
	const uuid =
		(typeof p.externalRequestId === "string" && p.externalRequestId) ||
		(typeof p.uuid === "string" && p.uuid) ||
		crypto.randomUUID();
	if (typeof p.type === "string" && Array.isArray(p.items)) {
		return { uuid, request: p };
	}

	const opType =
		p.tag1054_operationType === 2 || p.operationType === "income_return" || p.type === "sellReturn"
			? "sellReturn"
			: "sell";
	const rawTaxation = p.tag1055_taxationSystem ?? p.taxationType ?? p.taxationSystem ?? "usn_income";
	const taxationType = ATOL_TAXATION_BY_CODE[rawTaxation] ?? "usnIncome";

	const totalKopecks =
		typeof p.totalKopecks === "number"
			? Math.round(p.totalKopecks)
			: rublesToKopecksCjs(p.totalRub ?? p.total ?? 0);

	const rawItems = Array.isArray(p.items) && p.items.length > 0
		? p.items
		: [{ name: p.note || "Медицинская услуга", priceKopecks: totalKopecks, quantity: 1, amountKopecks: totalKopecks }];

	const items = rawItems.map((it) => {
		const qty = Number(it.quantity ?? 1) || 1;
		const priceKopecks =
			typeof it.priceKopecks === "number"
				? Math.round(it.priceKopecks)
				: rublesToKopecksCjs(it.price ?? 0);
		const amountKopecks =
			typeof it.amountKopecks === "number"
				? Math.round(it.amountKopecks)
				: it.amount !== undefined
					? rublesToKopecksCjs(it.amount)
					: Math.round(priceKopecks * qty);
		const priceRub = kopecksToRublesNumberCjs(priceKopecks);
		const amountRub = kopecksToRublesNumberCjs(amountKopecks);
		const rawVat = it.tag1199_vatRate ?? it.vatRate ?? it.tax?.type ?? "vat_none";
		return {
			type: "position",
			name: String(it.tag1030_subjectName || it.name || "Медицинская услуга").slice(0, 128),
			price: priceRub,
			quantity: qty,
			amount: amountRub,
			paymentMethod: it.paymentMethod || "fullPayment",
			paymentObject: it.paymentObject || "service",
			tax: { type: ATOL_VAT_BY_CODE[rawVat] ?? "none" },
		};
	});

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
					list.push({ type: "electronically", sum: kopecksToRublesNumberCjs(totalKopecks) });
				}
				return list;
			})();

	return {
		uuid,
		request: {
			type: opType,
			taxationType,
			operator: {
				name: String(p.tag1021_cashierName || p.cashierName || p.operator?.name || "Кассир"),
				...(p.tag1203_cashierInn || p.operator?.vatin
					? { vatin: String(p.tag1203_cashierInn || p.operator?.vatin) }
					: {}),
			},
			...(p.tag1008_customerContact || p.clientInfo?.emailOrPhone
				? {
						clientInfo: {
							emailOrPhone: String(p.tag1008_customerContact || p.clientInfo?.emailOrPhone),
						},
					}
				: {}),
			items,
			payments,
			total: kopecksToRublesNumberCjs(totalKopecks),
		},
	};
}

function mapAtolKktErrorCode(code) {
	switch (code) {
		case 0: return "Ошибок нет (OK)";
		case 1: return "Нет связи с фискальным регистратором (порт недоступен)";
		case 2: return "Закончилась чековая лента (Out of Paper)";
		case 3: return "Открыта крышка фискального регистратора";
		case 4: return "Смена превысила 24 часа (требуется снятие Z-отчета)";
		case 5: return "Ошибка фискального накопителя (ФН)";
		case 6: return "Неверный пароль кассира/администратора";
		case 7: return "Недопустимый режим налогообложения";
		default: return `Ошибка АТОЛ (код 0x${code.toString(16)})`;
	}
}

function mapShtrikhKktErrorCode(code) {
	switch (code) {
		case 0x00: return "Ошибок нет (OK)";
		case 0x01: return "Выдача данных: нет данных";
		case 0x02: return "Команда не поддерживается в данном режиме";
		case 0x03: return "Ошибка контрольной ленты или датчика бумаги";
		case 0x04: return "Отсутствует бумага (Out of Paper)";
		case 0x05: return "Снята крышка принтера";
		case 0x08: return "Исчерпан ресурс фискального накопителя";
		case 0x4a: return "Ошибка контрольной суммы XOR пакета";
		default: return `Ошибка ШТРИХ-М (код 0x${code.toString(16)})`;
	}
}

function computeXorChecksum(buf, startIdx = 1, endIdx = buf.length) {
	let crc = 0;
	for (let i = startIdx; i < endIdx; i++) {
		crc ^= buf[i] ?? 0;
	}
	return crc & 0xff;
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

function tryExtractJsonFromKktBuffer(buf) {
	if (!buf || buf.length === 0) return null;
	const text = buf.toString("utf8").trim();
	if (!text) return null;

	const headerSepIdx = text.indexOf("\r\n\r\n");
	const bodyCandidate = headerSepIdx !== -1 ? text.slice(headerSepIdx + 4).trim() : text;
	const firstBrace = bodyCandidate.indexOf("{");
	const lastBrace = bodyCandidate.lastIndexOf("}");
	if (firstBrace === -1 || lastBrace <= firstBrace) return null;

	const slice = bodyCandidate.slice(firstBrace, lastBrace + 1);
	try {
		const parsed = JSON.parse(slice);
		return parsed && typeof parsed === "object" ? parsed : null;
	} catch (err) {
		logger.debug("Incomplete or malformed JSON frame from KKT", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function build54FzQrString({ fnSerial, fiscalDocNum, fiscalSign, totalRub, operationType }) {
	if (!fnSerial || !fiscalDocNum || !fiscalSign) return undefined;
	const ts = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 15);
	const sum = typeof totalRub === "number" && Number.isFinite(totalRub) ? totalRub.toFixed(2) : "0.00";
	const n = operationType === "income_return" || operationType === 2 ? 2 : 1;
	return `t=${ts}&s=${sum}&fn=${fnSerial}&i=${fiscalDocNum}&fp=${fiscalSign}&n=${n}`;
}

function isKktTcpResponseComplete(protocol, responseData) {
	if (!responseData || responseData.length === 0) return false;
	const trimmedStart = responseData.toString("utf8").trimStart();
	if (trimmedStart.startsWith("{") || trimmedStart.startsWith("HTTP/")) {
		return tryExtractJsonFromKktBuffer(responseData) !== null;
	}
	if (responseData.includes(0x7b) && tryExtractJsonFromKktBuffer(responseData) !== null) {
		return true;
	}
	if (responseData[0] === 0x02) {
		if (responseData.length < 4) return false;
		const frameLen = responseData[1];
		if (frameLen >= 2) return responseData.length >= frameLen + 2;
		return responseData.length >= 4;
	}
	if (responseData[0] === 0x06 && protocol !== "shtrih") return true;
	return false;
}

function makeUnreachableStatus({ latencyMs, error, status = "unreachable", protocolError = false }) {
	return {
		online: false,
		status,
		protocolError,
		fiscalFallbackMode: "offline_queue",
		paperOk: false,
		coverClosed: false,
		fnPresent: false,
		fnFiscalized: false,
		latencyMs,
		error,
	};
}

function parseKktStatusFrame(protocol, responseData, latencyMs) {
	if (!responseData || responseData.length === 0) {
		return makeUnreachableStatus({
			latencyMs,
			status: "protocol_error",
			protocolError: true,
			error: "ККТ приняла TCP-соединение, но закрыла его без ответа протокола",
		});
	}

	const jsonObj = tryExtractJsonFromKktBuffer(responseData);
	if (jsonObj) {
		const first = Array.isArray(jsonObj.results) ? (jsonObj.results[0] || {}) : jsonObj;
		const deviceInfo = first.deviceInfo && typeof first.deviceInfo === "object" ? first.deviceInfo : {};
		const fnInfo = first.fnInfo && typeof first.fnInfo === "object" ? first.fnInfo : {};
		const shiftInfo = first.shiftInfo && typeof first.shiftInfo === "object" ? first.shiftInfo : {};
		const errorCode = typeof first.errorCode === "number"
			? first.errorCode
			: typeof jsonObj.errorCode === "number"
				? jsonObj.errorCode
				: 0;

		const paperOk = deviceInfo.paperPresent !== undefined
			? Boolean(deviceInfo.paperPresent)
			: first.paperOk !== undefined
				? Boolean(first.paperOk)
				: !first.outOfPaper && errorCode !== 2;
		const coverClosed = deviceInfo.coverClosed !== undefined
			? Boolean(deviceInfo.coverClosed)
			: first.coverClosed !== undefined
				? Boolean(first.coverClosed)
				: !first.coverOpen && errorCode !== 3;
		const fnPresent = fnInfo.fnPresent !== undefined
			? Boolean(fnInfo.fnPresent)
			: first.fnPresent !== undefined
				? Boolean(first.fnPresent)
				: errorCode !== 5;
		const fnFiscalized = fnInfo.fiscalized !== undefined ? Boolean(fnInfo.fiscalized) : fnPresent;
		const shiftOpen = shiftInfo.state === "opened" || Boolean(first.shiftOpen);
		const healthy = paperOk && coverClosed && fnPresent && errorCode === 0;

		return {
			online: true,
			status: healthy ? "ready" : "hardware_alert",
			fiscalFallbackMode: healthy ? "direct" : "offline_queue",
			paperOk,
			coverClosed,
			fnPresent,
			fnFiscalized,
			shiftOpen,
			latencyMs,
			modelName: String(deviceInfo.modelName || first.modelName || "АТОЛ 27Ф (LAN)"),
			...(deviceInfo.firmwareVersion ? { firmwareVersion: String(deviceInfo.firmwareVersion) } : {}),
			...(fnInfo.fnNumber || first.fnNumber ? { fnSerial: String(fnInfo.fnNumber || first.fnNumber) } : {}),
			...(deviceInfo.serialNumber || first.kktSerialNumber
				? { kktSerialNumber: String(deviceInfo.serialNumber || first.kktSerialNumber) }
				: {}),
			error: errorCode !== 0
				? mapAtolKktErrorCode(errorCode)
				: !paperOk
					? "Закончилась чековая лента"
					: !coverClosed
						? "Открыта крышка ККТ"
						: !fnPresent
							? "Фискальный накопитель не обнаружен"
							: undefined,
		};
	}

	if (responseData[0] !== 0x02 || responseData.length < 5) {
		return makeUnreachableStatus({
			latencyMs,
			status: "protocol_error",
			protocolError: true,
			error: `Повреждённый или неполный фрейм ответа ККТ (${responseData.length} байт)`,
		});
	}

	const frameLen = responseData[1];
	const expectedTotalLen = frameLen + 2;
	if (frameLen < 2 || responseData.length < expectedTotalLen) {
		return makeUnreachableStatus({
			latencyMs,
			status: "protocol_error",
			protocolError: true,
			error: `Обрезанный бинарный фрейм ККТ: получено ${responseData.length} из ${expectedTotalLen} байт`,
		});
	}

	const expectedCrc = computeXorChecksum(responseData, 1, expectedTotalLen - 1);
	const actualCrc = responseData[expectedTotalLen - 1];
	if (expectedCrc !== actualCrc) {
		return makeUnreachableStatus({
			latencyMs,
			status: "protocol_error",
			protocolError: true,
			error: `Ошибка контрольной суммы XOR фрейма ККТ (ожидалось 0x${expectedCrc.toString(16)}, получено 0x${actualCrc.toString(16)})`,
		});
	}

	const cmd = responseData[2];
	const errorCode = responseData[3] ?? 0;

	if (protocol === "shtrih") {
		let paperOk = errorCode !== 0x03 && errorCode !== 0x04;
		let coverClosed = errorCode !== 0x05;
		let fnPresent = errorCode !== 0x08;
		let shiftOpen = false;
		if (expectedTotalLen >= 10) {
			const flags = responseData.readUInt16LE(5);
			const modeByte = responseData[7] ?? 0;
			paperOk = paperOk && (flags & 0x0002) !== 0;
			coverClosed = coverClosed && (flags & 0x0400) === 0;
			fnPresent = fnPresent && (flags & 0x0020) !== 0;
			shiftOpen = (modeByte & 0x0f) === 2 || (modeByte & 0x0f) === 3;
		}
		const healthy = errorCode === 0 && paperOk && coverClosed && fnPresent;
		return {
			online: true,
			status: healthy ? "ready" : "hardware_alert",
			fiscalFallbackMode: healthy ? "direct" : "offline_queue",
			paperOk,
			coverClosed,
			fnPresent,
			fnFiscalized: fnPresent,
			shiftOpen,
			latencyMs,
			modelName: "ШТРИХ-М-01Ф (LAN)",
			errorCode: errorCode !== 0 ? `SHTRIKH_ERR_${errorCode}` : undefined,
		error:
			errorCode !== 0
				? mapShtrikhKktErrorCode(errorCode)
				: !paperOk
					? "Отсутствует чековая лента"
					: !coverClosed
						? "Открыта крышка ФР ШТРИХ-М"
						: !fnPresent
							? "ФН не обнаружен"
							: undefined,
		};
	}

	const flagsByte = expectedTotalLen >= 6 ? responseData[4] : 0;
	const paperOk = errorCode !== 2 && (flagsByte & 0x01) === 0;
	const coverClosed = errorCode !== 3 && (flagsByte & 0x02) === 0;
	const fnPresent = errorCode !== 5 && (flagsByte & 0x04) === 0;
	const shiftOpen = (flagsByte & 0x08) !== 0;
	const healthy = errorCode === 0 && paperOk && coverClosed && fnPresent;

	return {
		online: true,
		status: healthy ? "ready" : "hardware_alert",
		fiscalFallbackMode: healthy ? "direct" : "offline_queue",
		paperOk,
		coverClosed,
		fnPresent,
		fnFiscalized: fnPresent,
		shiftOpen,
		latencyMs,
		command: `0x${cmd.toString(16)}`,
		modelName: "АТОЛ v3 (LAN)",
		errorCode: errorCode !== 0 ? `ATOL_ERR_${errorCode}` : undefined,
		error:
			errorCode !== 0
				? mapAtolKktErrorCode(errorCode)
				: !paperOk
					? "Закончилась чековая лента"
					: !coverClosed
						? "Открыта крышка ККТ"
						: !fnPresent
							? "ФН не обнаружен"
							: undefined,
	};
}

function parseKktTcpResponse(protocol, responseData, requestPayload) {
	const jsonObj = tryExtractJsonFromKktBuffer(responseData);
	if (jsonObj) {
		const firstResult = Array.isArray(jsonObj.results) ? (jsonObj.results[0] || {}) : jsonObj;
		const errorCode = typeof firstResult.errorCode === "number" ? firstResult.errorCode : typeof jsonObj.errorCode === "number" ? jsonObj.errorCode : 0;

		if (errorCode !== 0 || firstResult.success === false || jsonObj.success === false) {
			const fallbackMsg = protocol === "shtrih" ? mapShtrikhKktErrorCode(errorCode) : mapAtolKktErrorCode(errorCode);
			const errorText = firstResult.errorDescription || firstResult.error || jsonObj.error || fallbackMsg;
			return {
				success: false,
				status: "hardware_offline",
				errorCode: `${protocol === "shtrih" ? "SHTRIKH" : "ATOL"}_ERR_${errorCode}`,
				error: errorText,
			};
		}

		const fiscalParams =
			(firstResult.fiscalParams && typeof firstResult.fiscalParams === "object" ? firstResult.fiscalParams : null) ||
			(jsonObj.fiscalParams && typeof jsonObj.fiscalParams === "object" ? jsonObj.fiscalParams : null) ||
			firstResult;

		const rawFd = fiscalParams.fiscalDocumentNumber ?? fiscalParams.fiscalDocNum ?? fiscalParams.fd;
		const rawFpd = fiscalParams.fiscalDocumentSign ?? fiscalParams.fiscalSign ?? fiscalParams.fpd;
		const rawFn = fiscalParams.fnNumber ?? fiscalParams.fnSerial;
		const rawKktSerial = fiscalParams.kktSerialNumber ?? fiscalParams.registrationNumber ?? fiscalParams.serialNumber;
		const rawShift = fiscalParams.shiftNumber ?? fiscalParams.shiftNum;

		const fiscalDocNum = rawFd !== undefined && rawFd !== null ? String(rawFd) : undefined;
		const fiscalSign = rawFpd !== undefined && rawFpd !== null ? String(rawFpd) : undefined;
		const fnSerial = rawFn !== undefined && rawFn !== null ? String(rawFn) : undefined;
		const kktSerialNumber = rawKktSerial !== undefined && rawKktSerial !== null ? String(rawKktSerial) : undefined;
		const shiftNum = rawShift !== undefined && rawShift !== null && !Number.isNaN(Number(rawShift)) ? Number(rawShift) : undefined;
		const qrString =
			typeof fiscalParams.qrString === "string" && fiscalParams.qrString.length > 0
				? fiscalParams.qrString
				: typeof jsonObj.qrString === "string" && jsonObj.qrString.length > 0
					? jsonObj.qrString
					: build54FzQrString({ fnSerial, fiscalDocNum, fiscalSign, totalRub: requestPayload?.totalRub, operationType: requestPayload?.operationType });

		return {
			success: true,
			status: "printed",
			errorCode: 0,
			...(fiscalSign !== undefined ? { fiscalSign } : {}),
			...(fiscalDocNum !== undefined ? { fiscalDocNum, fiscalDocumentNumber: fiscalDocNum } : {}),
			...(shiftNum !== undefined ? { shiftNum } : {}),
			...(kktSerialNumber !== undefined ? { kktSerialNumber } : {}),
			...(fnSerial !== undefined ? { fnSerial } : {}),
			...(qrString !== undefined ? { qrString } : {}),
			printedAt: new Date().toISOString(),
		};
	}

	if (!responseData || responseData.length === 0) {
		return { success: false, status: "hardware_offline", error: "ККТ закрыла TCP-соединение без ответа" };
	}
	if (responseData[0] === 0x06) {
		return { success: true, status: "printed", errorCode: 0, printedAt: new Date().toISOString() };
	}
	if (responseData.length < 4) {
		return { success: false, status: "hardware_offline", error: `Неполный ответ от ККТ (${responseData.length} байт)` };
	}

	const errorCode = responseData[3] !== undefined ? responseData[3] : 0;
	if (errorCode !== 0) {
		return {
			success: false,
			status: "hardware_offline",
			errorCode: `${protocol === "shtrih" ? "SHTRIKH" : "ATOL"}_ERR_${errorCode}`,
			error: protocol === "shtrih" ? mapShtrikhKktErrorCode(errorCode) : mapAtolKktErrorCode(errorCode),
		};
	}

	const fiscalDocNum = responseData.length >= 10 ? String(responseData.readUInt32LE(5)) : undefined;
	const fiscalSign = responseData.length >= 14 ? String(responseData.readUInt32LE(9)) : undefined;
	const shiftNum = responseData.length >= 16 ? responseData.readUInt16LE(13) : undefined;

	return {
		success: true,
		status: "printed",
		errorCode: 0,
		...(fiscalSign !== undefined ? { fiscalSign } : {}),
		...(fiscalDocNum !== undefined ? { fiscalDocNum, fiscalDocumentNumber: fiscalDocNum } : {}),
		...(shiftNum !== undefined ? { shiftNum } : {}),
		printedAt: new Date().toISOString(),
	};
}

module.exports = {
	buildShtrikhExtendedCommandPacket: (subCommand, dataBuf = Buffer.alloc(0), password = 30) =>
		buildShtrikhMCommandPacket(
			0xff,
			Buffer.concat([Buffer.from([subCommand & 0xff]), dataBuf]),
			password,
		),
	mapAtolKktErrorCode,
	mapShtrikhKktErrorCode,
	computeXorChecksum,
	encodeWindows1251,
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
