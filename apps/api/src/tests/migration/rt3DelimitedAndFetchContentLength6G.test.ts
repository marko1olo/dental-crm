import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { describe, test } from "node:test";
import {
	DEFAULT_MAX_DELIMITED_ROW_CHARS,
	DelimitedRowAccumulator,
	MigrationRowTooLargeError,
} from "../../migration/streamStageModules/batchTransformer.js";
import { streamDelimitedRows } from "../../migration/streamStageModules/streamReader.js";
import { encodeSingleByte } from "../../migration/tests/fixtures.js";
import { NativeS3Adapter } from "../../services/cloudBackup/s3VaultAdapter.js";
import { defaultPushHttpTransport } from "../../services/whitelabel/webPushService.js";

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
	const dir = await mkdtemp(path.join(tmpdir(), "dente-rt3-acc-"));
	try {
		return await fn(dir);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

async function withLoopbackServer(
	handler: (req: http.IncomingMessage, body: Buffer, res: http.ServerResponse) => void,
	fn: (baseUrl: string) => Promise<void>,
): Promise<void> {
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => {
			chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
		});
		req.on("end", () => {
			handler(req, Buffer.concat(chunks), res);
		});
	});
	await new Promise<void>((resolve, reject) => {
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => resolve());
	});
	const address = server.address();
	if (!address || typeof address === "string") {
		server.close();
		throw new Error("Expected TCP loopback address");
	}
	try {
		await fn(`http://127.0.0.1:${address.port}`);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

describe("RT-3 Follow-up — DelimitedRowAccumulator single-pass cursor & OOM guard", () => {
	test("quote spanning > 1 MiB across chunks preserves quotes without tail-rescan inversion", () => {
		const chunkA = "ФИО;Комментарий\nИванов;\"" + "А".repeat(1024 * 1024);
		const chunkB = "Б".repeat(512 * 1024) + "\";ok\nПетрова;\"Норма\"\n";
		const acc = new DelimitedRowAccumulator(";");

		const rows1 = acc.push(chunkA);
		assert.deepEqual(rows1, [["ФИО", "Комментарий"]]);
		const rows2 = acc.push(chunkB);
		const flushed = acc.flush();
		assert.equal(flushed.length, 0);
		assert.equal(rows2.length, 2);
		assert.equal(rows2[0]?.[0], "Иванов");
		assert.equal(rows2[0]?.[1]?.length, 1024 * 1024 + 512 * 1024);
		assert.ok(rows2[0]?.[1]?.startsWith("А".repeat(16)));
		assert.ok(rows2[0]?.[1]?.endsWith("Б".repeat(16)));
		assert.equal(rows2[0]?.[2], "ok");
		assert.deepEqual(rows2[1], ["Петрова", "Норма"]);
	});

	test("escaped double-quote split exactly across chunk boundary N / N+1", () => {
		const acc = new DelimitedRowAccumulator(";");
		assert.deepEqual(acc.push('"ООО "'), []);
		assert.deepEqual(acc.push('"Ромашка""";15000\n'), [
			['ООО "Ромашка"', "15000"],
		]);
		assert.deepEqual(acc.flush(), []);

		// Every single split index across a tricky multi-row RFC 4180 input matches full-buffer parse
		const sample =
			'\uFEFF"ФИО";"Комментарий";"Сумма"\r\n' +
			'"Иванов";"ООО ""Ромашка""\r\nвторая строка";1500\r\n' +
			'"";"пустое поле";0\r\n' +
			'Бор 6";"""quoted""";250';
		const baseline = new DelimitedRowAccumulator(";");
		const expected = [...baseline.push(sample), ...baseline.flush()];
		assert.deepEqual(expected, [
			["ФИО", "Комментарий", "Сумма"],
			["Иванов", 'ООО "Ромашка"\nвторая строка', "1500"],
			["", "пустое поле", "0"],
			['Бор 6"', '"quoted"', "250"],
		]);

		for (let split = 1; split < sample.length; split += 1) {
			const splitAcc = new DelimitedRowAccumulator(";");
			const got = [
				...splitAcc.push(sample.slice(0, split)),
				...splitAcc.push(sample.slice(split)),
				...splitAcc.flush(),
			];
			assert.deepEqual(got, expected, `mismatch at split offset ${split}`);
		}
	});

	test("CRLF split between chunk end (\\r) and next chunk start (\\n) outside and inside quotes", () => {
		const acc = new DelimitedRowAccumulator(";");
		assert.deepEqual(acc.push("ФИО;Коммент\r"), [["ФИО", "Коммент"]]);
		assert.deepEqual(acc.push('\nИванов;"строка 1\r'), []);
		assert.deepEqual(acc.push('\nстрока 2"\r'), [["Иванов", "строка 1\nстрока 2"]]);
		assert.deepEqual(acc.push("\n\r"), []);
		assert.deepEqual(acc.push("\nПетрова;ок"), []);
		assert.deepEqual(acc.flush(), [["Петрова", "ок"]]);
	});

	test("unclosed quote exceeding DEFAULT_MAX_DELIMITED_ROW_CHARS (4 MiB) throws MigrationRowTooLargeError without OOM", () => {
		assert.equal(DEFAULT_MAX_DELIMITED_ROW_CHARS, 4 * 1024 * 1024);
		const acc = new DelimitedRowAccumulator(";");
		const halfMb = "Я".repeat(512 * 1024);

		// First chunk opens unclosed quote and feeds 0.5 MiB
		assert.deepEqual(acc.push(`ФИО;Заметка\nИванов;"${halfMb}`), [
			["ФИО", "Заметка"],
		]);
		// 7 more chunks reach ~4 MiB without exceeding
		for (let i = 0; i < 6; i += 1) {
			assert.deepEqual(acc.push(halfMb), []);
		}
		// 8th chunk crosses 4 MiB limit -> fast fail
		assert.throws(
			() => acc.push(halfMb),
			(err: unknown) =>
				err instanceof MigrationRowTooLargeError &&
				err.code === "MIGRATION_ROW_TOO_LARGE" &&
				err.maxRowChars === DEFAULT_MAX_DELIMITED_ROW_CHARS,
		);
		// Post-overflow flush yields no leaked partial row
		assert.deepEqual(acc.flush(), []);
	});

	test("closed row right at maxRowChars succeeds; one char over fails cleanly (including escaped quote)", () => {
		const exact = new DelimitedRowAccumulator(";", { maxRowChars: 10 });
		const rows = exact.push('"1234""6789"\n');
		// 1234"6789 = 9 chars <= 10
		assert.deepEqual(rows, [['1234"6789']]);

		const exactTen = new DelimitedRowAccumulator(";", { maxRowChars: 10 });
		assert.deepEqual(exactTen.push('"01234""6789"\n'), [['01234"6789']]);

		const overByEscapedQuote = new DelimitedRowAccumulator(";", { maxRowChars: 10 });
		assert.throws(
			() => overByEscapedQuote.push('"012345678""\n'),
			(err: unknown) => err instanceof MigrationRowTooLargeError,
		);
		// Split escaped quote right at budget edge also enforces limit
		const splitOver = new DelimitedRowAccumulator(";", { maxRowChars: 10 });
		assert.deepEqual(splitOver.push('"0123456789"'), []);
		assert.throws(
			() => splitOver.push('"\n'),
			(err: unknown) => err instanceof MigrationRowTooLargeError,
		);
	});

	test("unclosed quote at EOF below limit flushes remaining data cleanly", () => {
		const acc = new DelimitedRowAccumulator(";");
		assert.deepEqual(acc.push('Иванов;"незакрытый текст'), []);
		assert.deepEqual(acc.flush(), [["Иванов", "незакрытый текст"]]);
	});

	test("empty delimiter is rejected explicitly", () => {
		assert.throws(() => new DelimitedRowAccumulator(""), /не может быть пустым/);
	});

	test("streamDelimitedRows handles multi-byte UTF-8 Cyrillic, BOM, Windows-1251 and >1 MiB quoted field", async () => {
		await withTempDir(async (dir) => {
			// Force multi-byte UTF-8 Cyrillic right across the 1 MiB chunk boundary
			const utf8Path = path.join(dir, "cyrillic_1mb.csv");
			const prefixBytes = Buffer.from([0xef, 0xbb, 0xbf]);
			const header = Buffer.from("ФИО;Заметка\nИванов;\"", "utf8");
			const padLen = 1024 * 1024 - (prefixBytes.length + header.length) - 1;
			const pad = Buffer.from("a".repeat(padLen), "ascii");
			// 2-byte UTF-8 "Я" (0xD0 0xAF) split strictly between byte 1048575 and 1048576
			const splitCyrillic = Buffer.from("Ябвгд", "utf8");
			const tail = Buffer.from('";ок\r\nПетрова;"ООО ""Луч""\r\nвизит"\r\nСидоров;без_lf', "utf8");
			await writeFile(utf8Path, Buffer.concat([prefixBytes, header, pad, splitCyrillic, tail]));

			const collected: string[][] = [];
			for await (const batch of streamDelimitedRows(utf8Path, "utf-8", ";", true, 50)) {
				collected.push(...batch.rows);
			}
			assert.equal(collected.length, 3);
			assert.equal(collected[0]?.[0], "Иванов");
			assert.ok(collected[0]?.[1]?.endsWith("Ябвгд"), "split UTF-8 Cyrillic must not produce U+FFFD");
			assert.equal(collected[0]?.[1]?.includes("\uFFFD"), false);
			assert.equal(collected[0]?.[2], "ок");
			assert.deepEqual(collected[1], ["Петрова", 'ООО "Луч"\nвизит']);
			assert.deepEqual(collected[2], ["Сидоров", "без_lf"]);

			// Windows-1251 file via streamDelimitedRows
			const cp1251Path = path.join(dir, "cp1251.csv");
			const cpText = 'ФИО;Комментарий\r\nКузнецова Ольга;"Жалоба на зуб 36\r\nповторный визит"\r\n';
			await writeFile(cp1251Path, encodeSingleByte(cpText, "windows-1251"));

			const cpRows: string[][] = [];
			for await (const batch of streamDelimitedRows(cp1251Path, "windows-1251", ";", true, 10)) {
				cpRows.push(...batch.rows);
			}
			assert.deepEqual(cpRows, [
				["Кузнецова Ольга", "Жалоба на зуб 36\nповторный визит"],
			]);
		});
	});
});

describe("RT-3 Follow-up — real loopback fetch without undici UND_ERR_INVALID_ARG", () => {
	test("NativeS3Adapter.upload(Buffer) and upload(filePath) and upload(Readable) succeed over real HTTP loopback", async () => {
		const seen: Array<{ method: string | undefined; len: number; cl: string | undefined; url: string | undefined }> = [];
		const cyrillicPayload = Buffer.from("Резервная копия клиники — тест 12345", "utf8");

		await withTempDir(async (dir) => {
			const tmpFile = path.join(dir, "snap.bin");
			await writeFile(tmpFile, cyrillicPayload);

			await withLoopbackServer(
				(req, body, res) => {
					seen.push({
						method: req.method,
						len: body.byteLength,
						cl: req.headers["content-length"],
						url: req.url,
					});
					res.writeHead(200, { "content-type": "text/plain" });
					res.end("ok");
				},
				async (baseUrl) => {
					const adapter = new NativeS3Adapter({
						endpoint: baseUrl,
						bucket: "dente-test",
						accessKeyId: "synthetic-key",
						secretAccessKey: "synthetic-secret",
						region: "ru-1",
						forcePathStyle: true,
						requestTimeoutMs: 5000,
					});

					const bufRes = await adapter.upload("buf.bin", cyrillicPayload, "application/octet-stream");
					assert.equal(bufRes.size, cyrillicPayload.byteLength);

					const fileRes = await adapter.upload("file.bin", tmpFile, "application/octet-stream");
					assert.equal(fileRes.size, cyrillicPayload.byteLength);

					const streamRes = await adapter.upload(
						"stream.bin",
						Readable.from([cyrillicPayload.subarray(0, 12), cyrillicPayload.subarray(12)]),
						"application/octet-stream",
					);
					assert.equal(streamRes.size, cyrillicPayload.byteLength);
				},
			);
		});

		assert.equal(seen.length, 3);
		for (const item of seen) {
			assert.equal(item.method, "PUT");
			assert.equal(item.len, cyrillicPayload.byteLength);
		}
		assert.equal(seen[0]?.url, "/dente-test/buf.bin");
		assert.equal(seen[0]?.cl, String(cyrillicPayload.byteLength));
		assert.equal(seen[1]?.url, "/dente-test/file.bin");
		assert.equal(seen[1]?.cl, String(cyrillicPayload.byteLength));
		assert.equal(seen[2]?.url, "/dente-test/stream.bin");
	});

	test("defaultPushHttpTransport sends Uint8Array body without UND_ERR_INVALID_ARG via real loopback", async () => {
		const payload = Buffer.from('{"title":"Визит","body":"Напоминание о записи"}', "utf8");
		let capturedBody: Buffer = Buffer.alloc(0);
		let capturedCl: string | undefined;

		await withLoopbackServer(
			(req, body, res) => {
				capturedBody = body;
				capturedCl = req.headers["content-length"];
				res.writeHead(201, { "content-type": "text/plain" });
				res.end("created");
			},
			async (baseUrl) => {
				// Route https://fcm.googleapis.com/... through loopback purely via globalThis.fetch rewrite of origin
				const origFetch = globalThis.fetch;
				globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
					const rawUrl = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
					const parsed = new URL(rawUrl);
					const target = `${baseUrl}${parsed.pathname}${parsed.search}`;
					return origFetch(target, init);
				}) as typeof fetch;
				try {
					const result = await defaultPushHttpTransport({
						endpoint: "https://fcm.googleapis.com/fcm/send/synthetic-sub-id",
						headers: {
							"Content-Encoding": "aes128gcm",
							"Content-Type": "application/octet-stream",
						},
						body: payload,
					});
					assert.equal(result.status, 201);
					assert.equal(result.text, "created");
				} finally {
					globalThis.fetch = origFetch;
				}
			},
		);

		assert.deepEqual(capturedBody, payload);
		assert.equal(capturedCl, String(payload.byteLength));
	});
});
