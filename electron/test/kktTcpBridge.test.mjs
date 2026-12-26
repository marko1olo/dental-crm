import assert from "node:assert/strict";
import http from "node:http";
import net from "node:net";
import test from "node:test";
import { createRequire } from "node:module";
import {
	printFiscalReceiptTcpSocket,
	printAtol10FiscalReceipt,
	printShtrihMFiscalReceipt,
} from "../main.cjs";

const require = createRequire(import.meta.url);
const { computeXorChecksum, encodeWindows1251 } = require("../src/kktProtocolFramingCjs.cjs");

function startHttpServer(handler) {
	return new Promise((resolve) => {
		const server = http.createServer(handler);
		server.listen(0, "127.0.0.1", () => {
			const addr = server.address();
			resolve({ server, port: typeof addr === "object" && addr ? addr.port : 0 });
		});
	});
}

function startShtrihMockServer(onPacket) {
	return new Promise((resolve) => {
		const server = net.createServer((socket) => {
			let rx = Buffer.alloc(0);
			socket.on("data", (chunk) => {
				rx = Buffer.concat([rx, chunk]);
				while (rx.length > 0) {
					if (rx[0] === 0x05) {
						rx = rx.subarray(1);
						socket.write(Buffer.from([0x15])); // NAK: idle & ready for command
						continue;
					}
					if (rx[0] === 0x06) {
						rx = rx.subarray(1);
						continue;
					}
					if (rx[0] === 0x02) {
						if (rx.length < 3) return;
						const len = rx[1];
						const fullLen = len + 3;
						if (rx.length < fullLen) return;
						const pkt = rx.subarray(0, fullLen);
						rx = rx.subarray(fullLen);
						socket.write(Buffer.from([0x06])); // ACK
						const reply = onPacket(pkt);
						if (reply) {
							socket.write(reply);
						}
						continue;
					}
					rx = rx.subarray(1);
				}
			});
		});
		server.listen(0, "127.0.0.1", () => {
			const addr = server.address();
			resolve({ server, port: typeof addr === "object" && addr ? addr.port : 0 });
		});
	});
}

function buildShtrihReply(cmd, errorCode, extraPayload = Buffer.alloc(0)) {
	const header = Buffer.from([0x02, 3 + extraPayload.length, cmd, errorCode, 30]);
	const frame = Buffer.concat([header, extraPayload]);
	const crc = computeXorChecksum(frame, 1, frame.length);
	return Buffer.concat([frame, Buffer.from([crc])]);
}

test("Electron KKT Hardware Driver Bridge (ATOL v2 HTTP & Shtrikh-M CP1251 + Handshake)", async (t) => {
	await t.test("ATOL v2 POST /api/v2/requests + GET /api/v2/requests/{uuid} sends SNO & USN VAT 5% and parses fiscalParams", async () => {
		let postedPath = "";
		let postedBody = null;
		let polledUuidPath = "";
		const pending = new Map();

		const { server, port } = await startHttpServer((req, res) => {
			if (req.method === "POST" && req.url === "/api/v2/requests") {
				postedPath = req.url;
				const chunks = [];
				req.on("data", (c) => chunks.push(c));
				req.on("end", () => {
					postedBody = JSON.parse(Buffer.concat(chunks).toString("utf8"));
					pending.set(postedBody.uuid, {
						status: "ready",
						results: [
							{
								status: "ready",
								errorCode: 0,
								fiscalParams: {
									fiscalDocumentNumber: 1245,
									fiscalDocumentSign: "3910482756",
									fnNumber: "9960440302145896",
									registrationNumber: "0010670000012345",
									shiftNumber: 18,
								},
							},
						],
					});
					res.writeHead(201, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ status: "wait", uuid: postedBody.uuid }));
				});
				return;
			}
			if (req.method === "GET" && req.url?.startsWith("/api/v2/requests/")) {
				polledUuidPath = req.url;
				const uuid = decodeURIComponent(req.url.slice("/api/v2/requests/".length));
				const record = pending.get(uuid);
				if (!record) {
					res.writeHead(404, { "Content-Type": "application/json" });
					res.end(JSON.stringify({ errorCode: 1, errorDescription: "Not found" }));
					return;
				}
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify(record));
				return;
			}
			res.writeHead(404);
			res.end();
		});

		try {
			const res = await printAtol10FiscalReceipt({
				host: "127.0.0.1",
				port,
				payloadJson: JSON.stringify({
					cashierName: "Иванова А. С.",
					taxationSystem: "psn",
					totalKopecks: 450000,
					items: [{ name: "Гигиена", priceKopecks: 450000, quantity: 1, amountKopecks: 450000, vatRate: "vat_5" }],
				}),
				timeoutMs: 2500,
			});

			// ATOL DTO 10 Web Server API v2 (`POST /api/v2/requests`): `request` is an array
			// Spec: https://integration.atol.ru/
			assert.equal(postedPath, "/api/v2/requests");
			assert.equal(polledUuidPath, `/api/v2/requests/${postedBody.uuid}`);
			assert.equal(Array.isArray(postedBody.request), true);
			assert.equal(postedBody.request[0].taxationType, "patent");
			assert.equal(postedBody.request[0].items[0].tax.type, "vat5");
			assert.equal(res.success, true);
			assert.equal(res.status, "printed");
			assert.equal(res.fiscalDocNum, "1245");
			assert.equal(res.fiscalSign, "3910482756");
			assert.equal(res.fnSerial, "9960440302145896");
			assert.equal(res.kktSerialNumber, "0010670000012345");
			assert.equal(res.shiftNum, 18);
			assert.ok(res.qrString?.includes("fn=9960440302145896"));
		} finally {
			server.close();
		}
	});

	await t.test("ATOL v2 response with errorCode!=0 returns hardware_offline with mapped error", async () => {
		const { server, port } = await startHttpServer((req, res) => {
			req.resume();
			req.on("end", () => {
				res.writeHead(200, { "Content-Type": "application/json" });
				res.end(JSON.stringify({ results: [{ errorCode: 2 }] }));
			});
		});

		try {
			const res = await printFiscalReceiptTcpSocket({
				host: "127.0.0.1",
				port,
				protocol: "atol",
				payloadJson: JSON.stringify({ totalRub: 1000 }),
			});

			assert.equal(res.success, false);
			assert.equal(res.status, "hardware_offline");
			assert.equal(res.errorCode, "ATOL_ERR_2");
			assert.match(res.error || "", /лента|Paper/i);
		} finally {
			server.close();
		}
	});

	await t.test("Shtrikh-M executes ENQ/NAK/ACK handshake + 0x8D/0x80(CP1251)/0x85 and extracts FD/FPD", async () => {
		const capturedCommands = [];
		let capturedNameBytes = Buffer.alloc(0);
		let capturedDeptAndTax = null;

		const { server, port } = await startShtrihMockServer((pkt) => {
			const cmd = pkt[2];
			capturedCommands.push(cmd);
			if (cmd === 0x80) {
				// Shtrikh-M 0x80: [0]=STX [1]=len [2]=cmd [3..6]=pwd [7..11]=qty [12..16]=price [17]=dept [18]=tax1 [19..21]=tax2..4 [22..61]=name
				capturedDeptAndTax = Array.from(pkt.subarray(17, 22));
				capturedNameBytes = pkt.subarray(22, 62);
			}
			if (cmd === 0x85) {
				const fdFpd = Buffer.alloc(8);
				fdFpd.writeUInt32LE(7788, 0);
				fdFpd.writeUInt32LE(987654321, 4);
				return buildShtrihReply(0x85, 0x00, fdFpd);
			}
			return buildShtrihReply(cmd, 0x00);
		});

		try {
			const res = await printShtrihMFiscalReceipt({
				host: "127.0.0.1",
				port,
				payloadJson: JSON.stringify({
					cashierName: "Петров П. П.",
					totalKopecks: 350000,
					items: [{ name: "Осмотр", priceKopecks: 350000, quantity: 1 }],
				}),
			});

			assert.deepEqual(capturedCommands, [0x8d, 0x80, 0x85]);
			assert.deepEqual(capturedDeptAndTax, [1, 4, 0, 0, 0], "dept=1, tax1=4 (no VAT per Table 6 https://www.shtrih-m.ru/)");
			const expectedCp1251 = encodeWindows1251("Осмотр");
			assert.deepEqual(capturedNameBytes.subarray(0, expectedCp1251.length), expectedCp1251);
			assert.equal(res.success, true);
			assert.equal(res.status, "printed");
			assert.equal(res.errorCode, 0);
			assert.equal(res.fiscalDocNum, "7788");
			assert.equal(res.fiscalSign, "987654321");
		} finally {
			server.close();
		}
	});

	await t.test("Shtrikh-M binary frame with non-zero errorCode returns hardware_offline", async () => {
		const { server, port } = await startShtrihMockServer((pkt) => buildShtrihReply(pkt[2], 0x04));

		try {
			const res = await printShtrihMFiscalReceipt({
				host: "127.0.0.1",
				port,
				payloadJson: JSON.stringify({ totalRub: 1200 }),
			});

			assert.equal(res.success, false);
			assert.equal(res.status, "hardware_offline");
			assert.equal(res.errorCode, "SHTRIKH_ERR_4");
			assert.match(res.error || "", /бумага|Paper/i);
		} finally {
			server.close();
		}
	});

	await t.test("Unreachable TCP port returns hardware_offline honestly", async () => {
		const probeServer = net.createServer();
		await new Promise((r) => probeServer.listen(0, "127.0.0.1", r));
		const addr = probeServer.address();
		const closedPort = typeof addr === "object" && addr ? addr.port : 59999;
		await new Promise((r) => probeServer.close(r));

		const res = await printFiscalReceiptTcpSocket({
			host: "127.0.0.1",
			port: closedPort,
			protocol: "atol",
			timeoutMs: 500,
			payloadJson: JSON.stringify({ totalRub: 500 }),
		});

		assert.equal(res.success, false);
		assert.equal(res.status, "hardware_offline");
		assert.ok(res.error);
	});
});
