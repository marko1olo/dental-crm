/**
 * DENTE Dental CRM — Honest KKT Hardware Driver (TCP Socket Client)
 */

const http = require("node:http");
const net = require("node:net");
const framing = require("./kktProtocolFramingCjs.cjs");

const SHTRIKH_ENQ = 0x05;
const SHTRIKH_ACK = 0x06;
const SHTRIKH_NAK = 0x15;
const SHTRIKH_STX = 0x02;

function sendShtrikhCommandWithHandshake({ host, port, packet, timeoutMs = 3000 }) {
	return new Promise((resolve) => {
		const socket = new net.Socket();
		let rx = Buffer.alloc(0);
		let resolved = false;
		let phase = "await_enq_reply";

		const finish = (result) => {
			if (resolved) return;
			resolved = true;
			clearTimeout(timer);
			socket.destroy();
			resolve(result);
		};

		const timer = setTimeout(() => {
			finish({
				success: false,
				status: "hardware_offline",
				errorCode: "SHTRIKH_TIMEOUT",
				error: `Таймаут обмена ШТРИХ-М (${host}:${port}, ${timeoutMs}мс)`,
			});
		}, timeoutMs);
		if (typeof timer.unref === "function") timer.unref();

		const processRx = () => {
			while (rx.length > 0 && !resolved) {
				if (phase === "await_enq_reply") {
					const b = rx[0];
					if (b === SHTRIKH_NAK) {
						rx = rx.subarray(1);
						phase = "await_packet_ack";
						socket.write(packet);
						continue;
					}
					if (b === SHTRIKH_ACK) {
						rx = rx.subarray(1);
						phase = "drain_buffered_stx";
						continue;
					}
					rx = rx.subarray(1);
					continue;
				}
				if (phase === "drain_buffered_stx") {
					if (rx[0] !== SHTRIKH_STX) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx.length < 3) return;
					const len = rx[1];
					const frameLen = len + 3;
					if (rx.length < frameLen) return;
					rx = rx.subarray(frameLen);
					socket.write(Buffer.from([SHTRIKH_ACK]));
					phase = "await_enq_reply";
					socket.write(Buffer.from([SHTRIKH_ENQ]));
					continue;
				}
				if (phase === "await_packet_ack") {
					const b = rx[0];
					if (b === SHTRIKH_ACK) {
						rx = rx.subarray(1);
						phase = "await_stx_frame";
						continue;
					}
					if (b === SHTRIKH_NAK) {
						finish({
							success: false,
							status: "hardware_offline",
							errorCode: "SHTRIKH_NAK",
							error: "ШТРИХ-М отклонил команду (NAK / ошибка контрольной суммы)",
						});
						return;
					}
					if (b === SHTRIKH_STX) {
						phase = "await_stx_frame";
						continue;
					}
					rx = rx.subarray(1);
					continue;
				}
				if (phase === "await_stx_frame") {
					if (rx[0] !== SHTRIKH_STX) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx.length < 3) return;
					const len = rx[1];
					const fullLen = len + 3;
					if (rx.length < fullLen) return;

					const frame = rx.subarray(0, fullLen);
					rx = rx.subarray(fullLen);
					const expectedCrc = framing.computeXorChecksum(frame, 1, fullLen - 1);
					const actualCrc = frame[fullLen - 1];
					if (expectedCrc !== actualCrc) {
						socket.write(Buffer.from([SHTRIKH_NAK]));
						finish({
							success: false,
							status: "hardware_offline",
							errorCode: "SHTRIKH_ERR_74",
							error: framing.mapShtrikhKktErrorCode(0x4a),
						});
						return;
					}
					socket.write(Buffer.from([SHTRIKH_ACK]));
					const errorCode = frame[3] ?? 0;
					if (errorCode !== 0) {
						finish({
							success: false,
							status: "hardware_offline",
							errorCode: `SHTRIKH_ERR_${errorCode}`,
							error: framing.mapShtrikhKktErrorCode(errorCode),
							frame,
						});
					} else {
						finish({
							success: true,
							errorCode: 0,
							frame,
						});
					}
					return;
				}
			}
		};

		socket.connect(port, host, () => {
			socket.write(Buffer.from([SHTRIKH_ENQ]));
		});
		socket.on("data", (chunk) => {
			rx = Buffer.concat([rx, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
			processRx();
		});
		socket.on("error", (err) => {
			finish({
				success: false,
				status: "hardware_offline",
				error: `Ошибка соединения с ШТРИХ-М (${host}:${port}): ${err.message}`,
			});
		});
		socket.on("end", () => {
			if (!resolved) {
				finish({
					success: false,
					status: "hardware_offline",
					error: `ШТРИХ-М разорвал соединение до завершения ответа (${host}:${port})`,
				});
			}
		});
	});
}

function httpJsonRequest({ host, port, method, path, body, timeoutMs }) {
	return new Promise((resolve, reject) => {
		const bodyStr = body !== undefined ? JSON.stringify(body) : undefined;
		const headers = bodyStr !== undefined
			? {
					"Content-Type": "application/json",
					"Content-Length": String(Buffer.byteLength(bodyStr, "utf8")),
					Accept: "application/json",
				}
			: { Accept: "application/json" };

		const req = http.request({ host, port, method, path, headers, timeout: timeoutMs }, (res) => {
			const chunks = [];
			res.on("data", (chunk) => chunks.push(chunk));
			res.on("end", () => {
				const rawText = Buffer.concat(chunks).toString("utf8");
				resolve({
					statusCode: res.statusCode ?? 0,
					rawText,
				});
			});
		});
		req.on("timeout", () => {
			req.destroy(new Error(`Таймаут подключения к АТОЛ ${host}:${port}`));
		});
		req.on("error", reject);
		if (bodyStr !== undefined) req.write(bodyStr);
		req.end();
	});
}

async function dispatchAtolV2Receipt({ host, port, timeoutMs = 3000, payload }) {
	const envelope = framing.buildAtol10ReceiptEnvelope(payload);
	const deadline = Date.now() + timeoutMs;

	// Deterministic pre-POST check: if this UUID already fiscalized before network drop, return it immediately (0 duplicates)
	if (envelope.uuid) {
		try {
			const existing = await httpJsonRequest({
				host,
				port,
				method: "GET",
				path: `/api/v2/requests/${encodeURIComponent(envelope.uuid)}`,
				timeoutMs: Math.min(800, Math.max(200, deadline - Date.now())),
			});
			if (existing.statusCode >= 200 && existing.statusCode < 300) {
				const existingParsed =
					framing.tryExtractJsonFromKktBuffer(Buffer.from(existing.rawText, "utf8")) || {};
				const existingFirst = Array.isArray(existingParsed.results)
					? existingParsed.results[0]
					: existingParsed;
				const existingStatus =
					typeof existingFirst?.status === "string"
						? existingFirst.status
						: typeof existingParsed.status === "string"
							? existingParsed.status
							: "";
				if (existingStatus === "ready" || Array.isArray(existingParsed.results)) {
					const normalizedBuf = Buffer.from(
						JSON.stringify(
							existingParsed.result
								? { results: [existingParsed.result] }
								: existingParsed,
						),
						"utf8",
					);
					return framing.parseKktTcpResponse("atol", normalizedBuf, payload);
				}
			}
		} catch {
			// Proceed to POST with deterministic UUID
		}
	}

	const submit = await httpJsonRequest({
		host,
		port,
		method: "POST",
		path: "/api/v2/requests",
		body: envelope,
		timeoutMs: Math.max(200, deadline - Date.now()),
	});

	if (submit.statusCode >= 400) {
		return {
			success: false,
			status: "hardware_offline",
			errorCode: `ATOL_HTTP_${submit.statusCode}`,
			error: `Ошибка Web-сервера АТОЛ: HTTP ${submit.statusCode}`,
		};
	}

	let currentText = submit.rawText;
	let parsed = framing.tryExtractJsonFromKktBuffer(Buffer.from(currentText, "utf8")) || {};
	let statusStr = typeof parsed.status === "string" ? parsed.status : "";

	while (
		!Array.isArray(parsed.results) &&
		(statusStr === "wait" || statusStr === "inProgress" || submit.statusCode === 201) &&
		statusStr !== "ready" &&
		statusStr !== "error"
	) {
		const remaining = deadline - Date.now();
		if (remaining <= 0) {
			return {
				success: false,
				status: "hardware_offline",
				error: `Таймаут ожидания результата печати АТОЛ (${host}:${port})`,
			};
		}
		await new Promise((r) => setTimeout(r, Math.min(80, remaining)));
		const poll = await httpJsonRequest({
			host,
			port,
			method: "GET",
			path: `/api/v2/requests/${encodeURIComponent(envelope.uuid)}`,
			timeoutMs: Math.max(200, deadline - Date.now()),
		});
		currentText = poll.rawText;
		parsed = framing.tryExtractJsonFromKktBuffer(Buffer.from(currentText, "utf8")) || {};
		statusStr = typeof parsed.status === "string" ? parsed.status : "";
	}

	const normalizedBuf = Buffer.from(JSON.stringify(parsed.result ? { results: [parsed.result] } : parsed), "utf8");
	return framing.parseKktTcpResponse("atol", normalizedBuf, payload);
}

async function dispatchShtrihReceipt({ host, port, timeoutMs = 3000, payload }) {
	const docType = payload.tag1054_operationType === 2 || payload.operationType === "income_return" ? 2 : 0;
	const openPacket = framing.buildShtrikhMCommandPacket(0x8d, Buffer.from([docType]), 30);
	const openRes = await sendShtrikhCommandWithHandshake({ host, port, packet: openPacket, timeoutMs });
	if (!openRes.success) return openRes;

	const totalKop =
		typeof payload.totalKopecks === "number"
			? Math.round(payload.totalKopecks)
			: framing.rublesToKopecksCjs(payload.totalRub ?? payload.total ?? 0);
	const items = Array.isArray(payload.items) && payload.items.length > 0
		? payload.items
		: [{ name: payload.note || "Медицинская услуга", priceKopecks: totalKop, quantity: 1 }];

	const lineCmd = docType === 2 ? 0x82 : 0x80;
	for (const item of items) {
		const qtyBuf = framing.encodeUIntLE40(Math.round((Number(item.quantity ?? 1) || 1) * 1000));
		const priceKop =
			typeof item.priceKopecks === "number"
				? Math.round(item.priceKopecks)
				: framing.rublesToKopecksCjs(item.price ?? 0);
		const priceBuf = framing.encodeUIntLE40(priceKop);
		const nameCp1251 = framing.encodeWindows1251(String(item.tag1030_subjectName || item.name || "Услуга").slice(0, 40));
		const paddedName = Buffer.alloc(40, 0x20);
		nameCp1251.copy(paddedName, 0, 0, Math.min(40, nameCp1251.length));
		const itemPayload = Buffer.concat([qtyBuf, priceBuf, Buffer.from([1, 0, 0, 0, 0]), paddedName]);
		const itemPacket = framing.buildShtrikhMCommandPacket(lineCmd, itemPayload, 30);
		const itemRes = await sendShtrikhCommandWithHandshake({ host, port, packet: itemPacket, timeoutMs });
		if (!itemRes.success) return itemRes;
	}

	const pay = payload.payments && !Array.isArray(payload.payments) ? payload.payments : null;
	const cashKop = Number(pay?.cashKopecks ?? 0);
	const elecKop = Number(pay?.electronicCardKopecks ?? 0) + Number(pay?.sbpKopecks ?? 0);
	const prepaidKop = Number(pay?.prepaidKopecks ?? 0);
	const finalElecKop = cashKop + elecKop + prepaidKop > 0 ? elecKop : totalKop;

	const closePayload = Buffer.concat([
		framing.encodeUIntLE40(cashKop),
		framing.encodeUIntLE40(finalElecKop),
		framing.encodeUIntLE40(prepaidKop),
		framing.encodeUIntLE40(0),
	]);
	const closePacket = framing.buildShtrikhMCommandPacket(0x85, closePayload, 30);
	const closeRes = await sendShtrikhCommandWithHandshake({ host, port, packet: closePacket, timeoutMs });
	if (!closeRes.success) return closeRes;

	return framing.parseKktTcpResponse("shtrih", closeRes.frame || Buffer.alloc(0), payload);
}

function checkKktStatusTcpSocket({ host, port, protocol = "atol", timeoutMs = 2000 } = {}) {
	return new Promise((resolve) => {
		if (!host || !port) {
			return resolve(
				framing.makeUnreachableStatus({
					latencyMs: 0,
					status: "invalid_config",
					error: "Не указаны host и port фискального регистратора",
				}),
			);
		}

		const startTime = Date.now();
		const socket = new net.Socket();
		let responseData = Buffer.alloc(0);
		let resolved = false;

		const finish = (result) => {
			if (resolved) return;
			resolved = true;
			clearTimeout(timeout);
			socket.destroy();
			resolve(result);
		};

		const timeout = setTimeout(() => {
			finish(
				framing.makeUnreachableStatus({
					latencyMs: Date.now() - startTime,
					status: "unreachable",
					error: `Таймаут опроса ККТ ${host}:${port} (${timeoutMs}мс)`,
				}),
			);
		}, timeoutMs);
		if (typeof timeout.unref === "function") timeout.unref();

		socket.connect(port, host, () => {
			const packet =
				protocol === "shtrih"
					? framing.buildShtrikhMCommandPacket(0x11, Buffer.alloc(0), 30)
					: protocol === "atol_v3"
						? framing.buildAtolV3StatusPacket()
						: framing.buildAtolStatusHttpRequest(host, port);
			socket.write(packet);
		});

		socket.on("data", (chunk) => {
			if (resolved) return;
			const bufChunk = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
			responseData = Buffer.concat([responseData, bufChunk]);
			if (framing.isKktTcpResponseComplete(protocol, responseData)) {
				finish(framing.parseKktStatusFrame(protocol, responseData, Date.now() - startTime));
			}
		});

		socket.on("end", () => {
			if (!resolved) {
				finish(framing.parseKktStatusFrame(protocol, responseData, Date.now() - startTime));
			}
		});

		socket.on("error", (err) => {
			finish(
				framing.makeUnreachableStatus({
					latencyMs: Date.now() - startTime,
					status: "unreachable",
					error: `Ошибка TCP соединения с ККТ (${host}:${port}): ${err.message}`,
				}),
			);
		});
	});
}

async function printFiscalReceiptTcpSocket({ host, port, protocol = "atol", timeoutMs = 3000, payloadJson } = {}) {
	if (!host || !port) {
		return {
			success: false,
			status: "hardware_offline",
			error: "Не указаны host и port фискального регистратора",
		};
	}

	let payload = {};
	try {
		payload = typeof payloadJson === "string" ? JSON.parse(payloadJson) : (payloadJson || {});
	} catch (err) {
		return {
			success: false,
			status: "hardware_offline",
			error: `Некорректный JSON фискального чека: ${err instanceof Error ? err.message : String(err)}`,
		};
	}

	if (payload.shiftOpenedAtUtc) {
		const shiftGuard = framing.evaluateFnShift24hGuard({ shiftOpenedAtUtc: payload.shiftOpenedAtUtc });
		if (!shiftGuard.allowedToPrint) {
			return {
				success: false,
				status: "hardware_offline",
				errorCode: "FN_SHIFT_24H_EXPIRED",
				error: shiftGuard.reason || "Смена ФН превысила 24 часа",
			};
		}
	}

	try {
		if (protocol === "shtrih") {
			return await dispatchShtrihReceipt({ host, port, timeoutMs, payload });
		}
		return await dispatchAtolV2Receipt({ host, port, timeoutMs, payload });
	} catch (err) {
		return {
			success: false,
			status: "hardware_offline",
			error: `Ошибка соединения с ККТ (${host}:${port}): ${err instanceof Error ? err.message : String(err)}`,
		};
	}
}

async function printAtol10FiscalReceipt(params) {
	return await printFiscalReceiptTcpSocket({
		host: params?.host || "127.0.0.1",
		port: params?.port || 16732,
		protocol: "atol",
		payloadJson: params?.payloadJson,
		timeoutMs: params?.timeoutMs,
	});
}

async function printShtrihMFiscalReceipt(params) {
	return await printFiscalReceiptTcpSocket({
		host: params?.host || "127.0.0.1",
		port: params?.port || 5555,
		protocol: "shtrih",
		payloadJson: params?.payloadJson,
		timeoutMs: params?.timeoutMs,
	});
}

module.exports = {
	...framing,
	checkKktStatusTcpSocket,
	printFiscalReceiptTcpSocket,
	printAtol10FiscalReceipt,
	printShtrihMFiscalReceipt,
};
