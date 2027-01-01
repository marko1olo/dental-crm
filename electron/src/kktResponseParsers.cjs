/**
 * DENTE Dental CRM — KKT Status & Receipt Response Parsers (Wave W24)
 */

const { createDesktopLogger } = require("./desktopLogger.cjs");

const logger = createDesktopLogger("KktResponseParsers");

const ATOL_ERROR_MESSAGES = {
	0: "Ошибок нет (OK)",
	1: "Нет связи с фискальным регистратором (порт недоступен)",
	2: "Закончилась чековая лента (Out of Paper)",
	3: "Открыта крышка фискального регистратора",
	4: "Смена превысила 24 часа (требуется снятие Z-отчета)",
	5: "Ошибка фискального накопителя (ФН)",
	6: "Неверный пароль кассира/администратора",
	7: "Недопустимый режим налогообложения",
};

const SHTRIKH_ERROR_MESSAGES = {
	0x00: "Ошибок нет (OK)",
	0x01: "Выдача данных: нет данных",
	0x02: "Команда не поддерживается в данном режиме",
	0x03: "Ошибка контрольной ленты или датчика бумаги",
	0x04: "Отсутствует бумага (Out of Paper)",
	0x05: "Снята крышка принтера",
	0x08: "Исчерпан ресурс фискального накопителя",
	0x4a: "Ошибка контрольной суммы XOR пакета",
};

function mapAtolKktErrorCode(code) {
	return ATOL_ERROR_MESSAGES[code] || `Ошибка АТОЛ (код 0x${code.toString(16)})`;
}

function mapShtrikhKktErrorCode(code) {
	return SHTRIKH_ERROR_MESSAGES[code] || `Ошибка ШТРИХ-М (код 0x${code.toString(16)})`;
}

function computeXorChecksum(buf, startIdx = 1, endIdx = buf.length) {
	let crc = 0;
	for (let i = startIdx; i < endIdx; i++) {
		crc ^= buf[i] ?? 0;
	}
	return crc & 0xff;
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

function formatQrTimestampInTimezone(date, clinicTimezone) {
	if (typeof clinicTimezone !== "string" || !clinicTimezone.trim()) {
		logger.warn("Missing clinicTimezone for 54-FZ QR timestamp; refusing silent UTC fallback");
		return null;
	}
	try {
		const parts = new Intl.DateTimeFormat("en-GB", {
			timeZone: clinicTimezone.trim(),
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit",
			second: "2-digit",
			hourCycle: "h23",
		}).formatToParts(date);
		const getPart = (type) => parts.find((p) => p.type === type)?.value || "00";
		return `${getPart("year")}${getPart("month")}${getPart("day")}T${getPart("hour")}${getPart("minute")}${getPart("second")}`;
	} catch (err) {
		logger.warn("Invalid clinicTimezone for 54-FZ QR timestamp; refusing silent UTC fallback", {
			clinicTimezone,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function formatKopecksForQr(totalKopecks) {
	if (typeof totalKopecks === "bigint") {
		if (totalKopecks < 0n) return null;
		const digits = totalKopecks.toString().padStart(3, "0");
		return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
	}
	if (
		typeof totalKopecks === "number" &&
		Number.isFinite(totalKopecks) &&
		Number.isInteger(totalKopecks) &&
		totalKopecks >= 0
	) {
		const digits = String(totalKopecks).padStart(3, "0");
		return `${digits.slice(0, -2)}.${digits.slice(-2)}`;
	}
	return null;
}

function build54FzQrString({
	fnSerial,
	fiscalDocNum,
	fiscalSign,
	totalKopecks,
	totalRub,
	operationType,
	clinicTimezone,
	issuedAt,
}) {
	if (!fnSerial || !fiscalDocNum || !fiscalSign) return undefined;
	const dateObj = issuedAt instanceof Date ? issuedAt : issuedAt ? new Date(issuedAt) : new Date();
	const safeDate = Number.isNaN(dateObj.getTime()) ? new Date() : dateObj;
	const ts = formatQrTimestampInTimezone(safeDate, clinicTimezone);
	if (!ts) return undefined;
	let sum = null;
	if (totalKopecks !== undefined && totalKopecks !== null) {
		sum = formatKopecksForQr(totalKopecks);
	} else if (typeof totalRub === "number" && Number.isFinite(totalRub) && totalRub >= 0) {
		sum = totalRub.toFixed(2);
	}
	if (!sum) return undefined;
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
		// SHTRIH-M frame layout: STX (1) + LEN (1) + DATA (LEN) + CRC (1) = LEN + 3
		if (frameLen >= 2) return responseData.length >= frameLen + 3;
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
		if (Array.isArray(jsonObj.results) && jsonObj.results.length === 0) {
			return makeUnreachableStatus({
				latencyMs,
				status: "protocol_error",
				protocolError: true,
				error: "Ответ ККТ не содержит записи статуса драйвера",
			});
		}
		const first = Array.isArray(jsonObj.results) ? jsonObj.results[0] : jsonObj;
		if (!first || typeof first !== "object" || Array.isArray(first)) {
			return makeUnreachableStatus({
				latencyMs,
				status: "protocol_error",
				protocolError: true,
				error: "Некорректный формат статуса ККТ",
			});
		}
		const hasDeviceInfo = Boolean(
			first.deviceInfo && typeof first.deviceInfo === "object" && Object.keys(first.deviceInfo).length > 0,
		);
		const hasFnInfo = Boolean(
			first.fnInfo && typeof first.fnInfo === "object" && Object.keys(first.fnInfo).length > 0,
		);
		const hasShiftInfo = Boolean(
			first.shiftInfo && typeof first.shiftInfo === "object" && Object.keys(first.shiftInfo).length > 0,
		);
		const hasExplicitError =
			(typeof first.errorCode === "number" && first.errorCode !== 0) ||
			(typeof jsonObj.errorCode === "number" && jsonObj.errorCode !== 0);
		const hasStatusLeaf =
			first.paperOk !== undefined ||
			first.outOfPaper !== undefined ||
			first.coverClosed !== undefined ||
			first.coverOpen !== undefined ||
			first.fnPresent !== undefined ||
			first.shiftOpen !== undefined ||
			first.modelName !== undefined ||
			first.fnNumber !== undefined ||
			first.kktSerialNumber !== undefined;
		if (!hasDeviceInfo && !hasFnInfo && !hasShiftInfo && !hasExplicitError && !hasStatusLeaf) {
			return makeUnreachableStatus({
				latencyMs,
				status: "protocol_error",
				protocolError: true,
				error: "Ответ ККТ не содержит обязательных полей статуса драйвера",
			});
		}
		const deviceInfo = hasDeviceInfo ? first.deviceInfo : {};
		const fnInfo = hasFnInfo ? first.fnInfo : {};
		const shiftInfo = hasShiftInfo ? first.shiftInfo : {};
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
	// STX (1) + LEN (1) + DATA (LEN) + CRC (1) = LEN + 3
	const expectedTotalLen = frameLen + 3;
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

	const resolveHardwareErr = (errCode, mapper, paperOk, coverClosed, fnPresent, labels) =>
		errCode !== 0
			? mapper(errCode)
			: !paperOk
				? labels.paper
				: !coverClosed
					? labels.cover
					: !fnPresent
						? labels.fn
						: undefined;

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
			paperOk, coverClosed, fnPresent, fnFiscalized: fnPresent, shiftOpen, latencyMs,
			modelName: "ШТРИХ-М-01Ф (LAN)",
			errorCode: errorCode !== 0 ? `SHTRIKH_ERR_${errorCode}` : undefined,
			error: resolveHardwareErr(errorCode, mapShtrikhKktErrorCode, paperOk, coverClosed, fnPresent, {
				paper: "Отсутствует чековая лента", cover: "Открыта крышка ФР ШТРИХ-М", fn: "ФН не обнаружен",
			}),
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
		paperOk, coverClosed, fnPresent, fnFiscalized: fnPresent, shiftOpen, latencyMs,
		command: `0x${cmd.toString(16)}`,
		modelName: "АТОЛ v3 (LAN)",
		errorCode: errorCode !== 0 ? `ATOL_ERR_${errorCode}` : undefined,
		error: resolveHardwareErr(errorCode, mapAtolKktErrorCode, paperOk, coverClosed, fnPresent, {
			paper: "Закончилась чековая лента", cover: "Открыта крышка ККТ", fn: "ФН не обнаружен",
		}),
	};
}

function parseKktTcpResponse(protocol, responseData, requestPayload) {
	const jsonObj = tryExtractJsonFromKktBuffer(responseData);
	if (jsonObj) {
		if (Array.isArray(jsonObj.results) && jsonObj.results.length === 0) {
			return {
				success: false,
				status: "protocol_error",
				errorCode: "KKT_INVALID_FISCAL_RESPONSE",
				error: "Ответ ККТ не содержит данных о напечатанном чеке",
			};
		}
		const firstResult = Array.isArray(jsonObj.results) ? jsonObj.results[0] : jsonObj;
		if (!firstResult || typeof firstResult !== "object" || Array.isArray(firstResult)) {
			return {
				success: false,
				status: "protocol_error",
				errorCode: "KKT_INVALID_FISCAL_RESPONSE",
				error: "Некорректный формат фискального ответа ККТ",
			};
		}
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

		const extractOpt = (val) => (val !== undefined && val !== null && String(val).trim() !== "" ? String(val) : undefined);
		const fiscalDocNum = extractOpt(fiscalParams.fiscalDocumentNumber ?? fiscalParams.fiscalDocNum ?? fiscalParams.fd);
		const fiscalSign = extractOpt(fiscalParams.fiscalDocumentSign ?? fiscalParams.fiscalSign ?? fiscalParams.fpd);
		const fnSerial = extractOpt(fiscalParams.fnNumber ?? fiscalParams.fnSerial);
		if (fiscalDocNum === undefined && fiscalSign === undefined && fnSerial === undefined) {
			return {
				success: false,
				status: "protocol_error",
				errorCode: "KKT_INVALID_FISCAL_RESPONSE",
				error: "Ответ ККТ не содержит фискальных реквизитов (ФД, ФП или номер ФН)",
			};
		}
		const kktSerialNumber = extractOpt(fiscalParams.kktSerialNumber ?? fiscalParams.registrationNumber ?? fiscalParams.serialNumber);
		const rawShift = fiscalParams.shiftNumber ?? fiscalParams.shiftNum;
		const shiftNum = rawShift !== undefined && rawShift !== null && !Number.isNaN(Number(rawShift)) ? Number(rawShift) : undefined;
		const qrString =
			typeof fiscalParams.qrString === "string" && fiscalParams.qrString.length > 0
				? fiscalParams.qrString
				: typeof jsonObj.qrString === "string" && jsonObj.qrString.length > 0
					? jsonObj.qrString
					: build54FzQrString({
							fnSerial,
							fiscalDocNum,
							fiscalSign,
							totalKopecks: requestPayload?.totalKopecks,
							totalRub: requestPayload?.totalRub,
							operationType: requestPayload?.operationType ?? requestPayload?.tag1054_operationType,
							clinicTimezone: requestPayload?.clinicTimezone ?? requestPayload?.timeZone,
						});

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
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_ACK_WITHOUT_FISCAL_DATA",
			error: "ККТ вернула только подтверждение приёма (ACK) без фискальных реквизитов (ФД, ФП, ФН)",
		};
	}
	if (responseData[0] === 0x15) {
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_NAK_REJECTED",
			error: "ККТ отклонила кадр команды (NAK 0x15)",
		};
	}
	if (responseData[0] !== 0x02 || responseData.length < 5) {
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_PROTOCOL_ERROR",
			error: `Некорректный или неполный бинарный ответ от ККТ (${responseData.length} байт)`,
		};
	}

	const frameLen = responseData[1];
	// STX (1) + LEN (1) + DATA (LEN) + CRC (1) = LEN + 3
	const expectedTotalLen = frameLen + 3;
	if (frameLen < 2 || responseData.length < expectedTotalLen) {
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_PROTOCOL_ERROR",
			error: `Обрезанный бинарный ответ ККТ: получено ${responseData.length} из ${expectedTotalLen} байт`,
		};
	}

	const expectedCrc = computeXorChecksum(responseData, 1, expectedTotalLen - 1);
	const actualCrc = responseData[expectedTotalLen - 1];
	if (expectedCrc !== actualCrc) {
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_CRC_MISMATCH",
			error: `Ошибка контрольной суммы XOR ответа ККТ (ожидалось 0x${expectedCrc.toString(16)}, получено 0x${actualCrc.toString(16)})`,
		};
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

	if (protocol !== "shtrih") {
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_UNSUPPORTED_BINARY_LAYOUT",
			error: `Неизвестная бинарная раскладка ответа ККТ для протокола «${protocol}»`,
		};
	}

	const payloadEnd = expectedTotalLen - 1;
	// SHTRIH-M 0x85 response layout: [0]=STX [1]=LEN [2]=CMD [3]=ERR [4]=OP [5..8]=FD [9..12]=FP [13..14]=shiftNum [LEN+2]=CRC
	if (payloadEnd < 13) {
		return {
			success: false,
			status: "protocol_error",
			errorCode: "KKT_INCOMPLETE_FISCAL_FRAME",
			error: "Бинарный ответ ККТ не содержит обязательных фискальных реквизитов (ФД/ФП)",
		};
	}
	const fiscalDocNum = String(responseData.readUInt32LE(5));
	const fiscalSign = String(responseData.readUInt32LE(9));
	const shiftNum = payloadEnd >= 15 ? responseData.readUInt16LE(13) : undefined;

	// SHTRIH-M binary 0x85 frame omits fnSerial, so qrString/fnSerial are intentionally left absent rather than fabricated.
	return {
		success: true,
		status: "printed",
		errorCode: 0,
		fiscalSign,
		fiscalDocNum,
		fiscalDocumentNumber: fiscalDocNum,
		...(shiftNum !== undefined ? { shiftNum } : {}),
		printedAt: new Date().toISOString(),
	};
}

module.exports = {
	mapAtolKktErrorCode,
	mapShtrikhKktErrorCode,
	computeXorChecksum,
	tryExtractJsonFromKktBuffer,
	build54FzQrString,
	isKktTcpResponseComplete,
	makeUnreachableStatus,
	parseKktStatusFrame,
	parseKktTcpResponse,
};
