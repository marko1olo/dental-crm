/**
 * arcus2TerminalBridgeWebTruth6G.test.mjs — Анти-зеркальные тесты Ingenico Arcus2 CLI.
 *
 * Источники реальных фикстур и ключей CLI:
 * - `output.dat` 9-строчный формат (`000`, `447520******7014`, `R0000009`, `738593`,
 *   `VISA`, `ОДОБРЕНО`, `500`, `12`, криптограмма):
 *   https://f-trade.ru/ (описание Arcus2 output.dat / rc.out / cheq.out / PRINTERCHARSET)
 *   https://clarionlife.net/ (пример вывода CommandLineTool.exe и output.dat)
 *   https://artix.su/ (документация интеграции Arcus2: rc.out / cheq.out / output.dat)
 * - `CommandLineTool.exe /o1 /c643 /a12345`, `ops.ini` (`1=Оплата`, `2=Отмена`,
 *   `3=Возврат`, `7=Сверка итогов`):
 *   https://kkm.solutions/ | https://techrk.ru/ | https://acquiring.su/ | https://kkmspb.ru/
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, test } from "node:test";
import {
	encodeCp866Buffer,
	executePosTerminalCommand,
} from "../src/posTerminalBridge.cjs";
import {
	ARCUS2_JOURNAL_FILENAME,
	appendArcus2CrashJournal,
	buildArcus2CommandArgs,
	decodeArcus2Buffer,
	executeArcus2Command,
	parseArcus2OutputFiles,
} from "../src/arcus2TerminalBridge.cjs";

const REAL_APPROVED_OUTPUT_DAT = [
	"000",
	"447520******7014",
	"R0000009",
	"738593",
	"VISA",
	"ОДОБРЕНО",
	"500",
	"12",
	"4816D0C8FF699AE1B7638672E880D7943DC95117598971170C1C9D921F9AF09C",
].join("\r\n");

const REAL_CP866_SLIP = [
	"        ВТБ ЭКВАЙРИНГ",
	"ТЕРМИНАЛ: R0000009",
	"ОПЛАТА ПО КАРТЕ",
	"VISA 447520******7014",
	"СУММА: 5.00 РУБ",
	"КОД АВТОРИЗАЦИИ: 738593",
	"RRN: 612345678901",
	"ОДОБРЕНО",
].join("\r\n");

const tempDirs = [];

function createTempWorkDir() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dente-arcus2-test-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(() => {
	while (tempDirs.length > 0) {
		const dir = tempDirs.pop();
		fs.rmSync(dir, { recursive: true, force: true });
	}
});

describe("Ingenico Arcus2 Terminal Bridge — WebTruth 6G Suite", () => {
	test("parseArcus2OutputFiles decodes real 9-line output.dat + CP866 cheq.out with RRN", () => {
		const cheqDecoded = decodeArcus2Buffer(encodeCp866Buffer(REAL_CP866_SLIP), "cp866");
		const parsed = parseArcus2OutputFiles({
			rcContent: "000\r\n",
			outputDatContent: REAL_APPROVED_OUTPUT_DAT,
			cheqContent: cheqDecoded,
		});

		assert.equal(parsed.approved, true);
		assert.equal(parsed.hostCode, "000");
		assert.equal(parsed.cardMask, "447520******7014");
		assert.equal(parsed.terminalId, "R0000009");
		assert.equal(parsed.authCode, "738593");
		assert.equal(parsed.cardType, "VISA");
		assert.equal(parsed.receiptNo, "12");
		assert.equal(parsed.rrn, "612345678901");
		assert.equal(
			parsed.cryptogram,
			"4816D0C8FF699AE1B7638672E880D7943DC95117598971170C1C9D921F9AF09C",
		);
		assert.match(parsed.slipText, /ОДОБРЕНО/);
	});

	test("parseArcus2OutputFiles supports windows-1251 PRINTERCHARSET slips", () => {
		// Байты CP1251 для строки "ОДОБРЕНО"
		const win1251Approved = Buffer.from([0xce, 0xc4, 0xce, 0xc1, 0xd0, 0xc5, 0xcd, 0xce]);
		assert.equal(decodeArcus2Buffer(win1251Approved, "windows-1251"), "ОДОБРЕНО");
	});

	test("parseArcus2OutputFiles strips phantom approval fields on decline and rejects mismatched rc.out", () => {
		const declined = parseArcus2OutputFiles({
			rcContent: "051\r\n",
			outputDatContent: [
				"051",
				"447520******7014",
				"R0000009",
				"738593",
				"VISA",
				"НЕДОСТАТОЧНО СРЕДСТВ",
			].join("\r\n"),
			cheqContent: "ОТКАЗ RRN: 612345678901",
		});
		assert.equal(declined.approved, false);
		assert.equal(declined.hostCode, "051");
		assert.equal(declined.rrn, undefined);
		assert.equal(declined.authCode, undefined);
		assert.equal(declined.cardMask, undefined);
		assert.equal(declined.terminalId, undefined);
		assert.equal(declined.cryptogram, undefined);
		assert.match(declined.humanMessage, /НЕДОСТАТОЧНО СРЕДСТВ/);

		const mismatch = parseArcus2OutputFiles({
			rcContent: "000",
			outputDatContent: "005\r\n447520******7014\r\nR0000009\r\n000000\r\nMIR\r\nОТКАЗ",
		});
		assert.equal(mismatch.approved, false);
		assert.equal(mismatch.hostCode, "005");
		assert.equal(mismatch.rrn, undefined);

		const invalidLongZeros = parseArcus2OutputFiles({ rcContent: "0001" });
		assert.equal(invalidLongZeros.approved, false);
		assert.equal(invalidLongZeros.hostCode, "0001");

		const emptyFile = parseArcus2OutputFiles({ rcContent: "   " });
		assert.equal(emptyFile.approved, false);
		assert.equal(emptyFile.hostCode, "EMPTY_RESULT");

		const missingFiles = parseArcus2OutputFiles({});
		assert.equal(missingFiles.approved, false);
		assert.equal(missingFiles.hostCode, "NO_RESULT_FILE");
	});

	test("buildArcus2CommandArgs matches Arcus2 ops.ini defaults and custom overrides", () => {
		assert.deepEqual(
			buildArcus2CommandArgs({ operation: "sale", amountKopecks: 12345 }),
			["/o1", "/c643", "/a12345"],
		);
		assert.deepEqual(
			buildArcus2CommandArgs({
				operation: "void",
				amountKopecks: 12345,
				rrn: "612345678901",
				authCode: "738593",
			}),
			["/o2", "/c643", "/a12345", "/r612345678901", "/v738593"],
		);
		assert.deepEqual(
			buildArcus2CommandArgs({
				operation: "refund",
				amountKopecks: 5000,
				rrn: "612345678901",
			}),
			["/o3", "/c643", "/a5000", "/r612345678901"],
		);
		assert.deepEqual(
			buildArcus2CommandArgs({ operation: "settlement" }),
			["/o7"],
		);
		assert.deepEqual(
			buildArcus2CommandArgs(
				{ operation: "settlement" },
				{ opCodes: { settlement: "10" }, currencyCode: "643" },
			),
			["/o10", "/c643"],
		);
	});

	test("executeArcus2Command runs sale with CP866 files and fsyncs crash recovery journal", async () => {
		const workDir = createTempWorkDir();
		const fakeExe = path.join(workDir, "CommandLineTool.exe");
		fs.writeFileSync(fakeExe, "stub");

		const capturedCalls = [];
		let fsyncCalls = 0;
		let closeCalls = 0;
		const origOpen = fs.promises.open.bind(fs.promises);
		const patchedOpen = async (...openArgs) => {
			const fh = await origOpen(...openArgs);
			const origSync = fh.sync.bind(fh);
			const origClose = fh.close.bind(fh);
			fh.sync = async () => {
				fsyncCalls += 1;
				return origSync();
			};
			fh.close = async () => {
				closeCalls += 1;
				return origClose();
			};
			return fh;
		};

		const journalPath = path.join(workDir, ARCUS2_JOURNAL_FILENAME);
		const result = await executeArcus2Command(
			{ sagaId: "saga-arcus-1", operation: "sale", amountKopecks: 500 },
			{ arcus2ExePath: fakeExe, workDir },
			{
				execFileAsyncFn: async (exe, args, opts) => {
					capturedCalls.push({ exe, args, opts });
					await fs.promises.writeFile(path.join(workDir, "rc.out"), "000\r\n", "utf8");
					await fs.promises.writeFile(
						path.join(workDir, "output.dat"),
						encodeCp866Buffer(REAL_APPROVED_OUTPUT_DAT),
					);
					await fs.promises.writeFile(
						path.join(workDir, "cheq.out"),
						encodeCp866Buffer(REAL_CP866_SLIP),
					);
				},
				appendJournalFn: async (jp, entry) => {
					const fh = await patchedOpen(jp, "a", 0o600);
					try {
						await fh.write(`${JSON.stringify(entry)}\n`, null, "utf8");
						await fh.sync();
					} finally {
						await fh.close();
					}
				},
			},
		);

		assert.equal(capturedCalls.length, 1);
		assert.equal(capturedCalls[0].exe, fakeExe);
		assert.deepEqual(capturedCalls[0].args, ["/o1", "/c643", "/a500"]);
		assert.equal(capturedCalls[0].opts.cwd, workDir);
		assert.equal(capturedCalls[0].opts.windowsHide, true);
		assert.equal(capturedCalls[0].opts.shell, undefined);

		assert.equal(result.approved, true);
		assert.equal(result.rrn, "612345678901");
		assert.equal(result.authCode, "738593");
		assert.equal(fsyncCalls, 1);
		assert.equal(closeCalls, 1);

		const journalLines = fs.readFileSync(journalPath, "utf8").trim().split(/\r?\n/);
		assert.equal(journalLines.length, 1);
		const saved = JSON.parse(journalLines[0]);
		assert.equal(saved.sagaId, "saga-arcus-1");
		assert.equal(saved.amountKopecks, 500);
		assert.equal(saved.rrn, "612345678901");
		assert.equal(saved.terminalId, "R0000009");
	});

	test("executeArcus2Command handles refund, void, settlement, decline without journal, and missing exe", async () => {
		const workDir = createTempWorkDir();
		const fakeExe = path.join(workDir, "CommandLineTool.exe");

		const missingRes = await executeArcus2Command(
			{ operation: "sale", amountKopecks: 100 },
			{ arcus2ExePath: fakeExe, workDir },
		);
		assert.equal(missingRes.approved, false);
		assert.equal(missingRes.hostCode, "EXEC_NOT_FOUND");

		fs.writeFileSync(fakeExe, "stub");
		const journalPath = path.join(workDir, ARCUS2_JOURNAL_FILENAME);

		// Отказ не пишет в crash-journal и не отдаёт rrn
		const declinedRes = await executeArcus2Command(
			{ sagaId: "saga-decline", operation: "refund", amountKopecks: 500, rrn: "612345678901" },
			{ arcus2ExePath: fakeExe, workDir },
			{
				execFileAsyncFn: async (_exe, args) => {
					assert.deepEqual(args, ["/o3", "/c643", "/a500", "/r612345678901"]);
					fs.writeFileSync(path.join(workDir, "rc.out"), "051");
					throw new Error("exit code 1");
				},
			},
		);
		assert.equal(declinedRes.approved, false);
		assert.equal(declinedRes.hostCode, "051");
		assert.equal(declinedRes.rrn, undefined);
		assert.equal(fs.existsSync(journalPath), false);

		// Void + Settlement
		const voidArgsSeen = [];
		const voidRes = await executeArcus2Command(
			{ sagaId: "saga-void", operation: "void", amountKopecks: 500, rrn: "612345678901", authCode: "738593" },
			{ arcus2ExePath: fakeExe, workDir },
			{
				execFileAsyncFn: async (_exe, args) => {
					voidArgsSeen.push(args);
					fs.writeFileSync(path.join(workDir, "rc.out"), "000");
				},
			},
		);
		assert.equal(voidRes.approved, true);
		assert.deepEqual(voidArgsSeen[0], ["/o2", "/c643", "/a500", "/r612345678901", "/v738593"]);

		const settleRes = await executeArcus2Command(
			{ sagaId: "saga-settle", operation: "settlement" },
			{ arcus2ExePath: fakeExe, workDir },
			{
				execFileAsyncFn: async (_exe, args) => {
					assert.deepEqual(args, ["/o7"]);
					fs.writeFileSync(path.join(workDir, "rc.out"), "000");
				},
			},
		);
		assert.equal(settleRes.approved, true);
	});

	test("executeArcus2Command rejects command/switch injection and invalid amounts before spawn", async () => {
		const workDir = createTempWorkDir();
		const fakeExe = path.join(workDir, "CommandLineTool.exe");
		fs.writeFileSync(fakeExe, "stub");

		let spawnCount = 0;
		const badInputs = [
			{ cmd: { operation: "refund", amountKopecks: 100, rrn: "12345 /o1 /a1 & calc.exe" }, cfg: {} },
			{ cmd: { operation: "void", amountKopecks: 100, authCode: "738593;dir" }, cfg: {} },
			{ cmd: { operation: "sale", amountKopecks: 100, currencyCode: "643 /o1" }, cfg: {} },
			{ cmd: { operation: "sale", amountKopecks: -100 }, cfg: {} },
			{ cmd: { operation: "sale", amountKopecks: 12.5 }, cfg: {} },
			{ cmd: { operation: "sale", amountKopecks: Number.NaN }, cfg: {} },
			{ cmd: { operation: "sale", amountKopecks: 100 }, cfg: { opCodes: { sale: "1 & whoami" } } },
			{ cmd: { operation: "dropdb", amountKopecks: 100 }, cfg: {} },
		];

		for (const bad of badInputs) {
			const res = await executeArcus2Command(
				bad.cmd,
				{ arcus2ExePath: fakeExe, workDir, ...bad.cfg },
				{
					execFileAsyncFn: async () => {
						spawnCount += 1;
					},
				},
			);
			assert.equal(res.approved, false);
			assert.equal(res.hostCode, "INVALID_COMMAND");
		}
		assert.equal(spawnCount, 0);
	});

	test("executeArcus2Command cleans stale rc.out and fails closed on locked stale file or timeout", async () => {
		const workDir = createTempWorkDir();
		const fakeExe = path.join(workDir, "CommandLineTool.exe");
		fs.writeFileSync(fakeExe, "stub");

		// Старый rc.out=000 не должен просочиться, если новый запуск упал без записи файлов
		fs.writeFileSync(path.join(workDir, "rc.out"), "000");
		const timeoutRes = await executeArcus2Command(
			{ sagaId: "saga-timeout", operation: "sale", amountKopecks: 100 },
			{ arcus2ExePath: fakeExe, workDir },
			{
				execFileAsyncFn: async () => {
					const err = new Error("Command timed out");
					err.killed = true;
					err.code = "ETIMEDOUT";
					throw err;
				},
			},
		);
		assert.equal(timeoutRes.approved, false);
		assert.equal(timeoutRes.hostCode, "POS_TIMEOUT");

		// Заблокированный старый rc.out -> STALE_FILE_LOCKED без запуска процесса
		fs.writeFileSync(path.join(workDir, "rc.out"), "000");
		let spawnCalled = false;
		const lockedRes = await executeArcus2Command(
			{ sagaId: "saga-locked", operation: "sale", amountKopecks: 100 },
			{ arcus2ExePath: fakeExe, workDir },
			{
				unlinkSyncFn: () => {
					const err = new Error("EBUSY");
					err.code = "EBUSY";
					throw err;
				},
				execFileAsyncFn: async () => {
					spawnCalled = true;
				},
			},
		);
		assert.equal(lockedRes.approved, false);
		assert.equal(lockedRes.hostCode, "STALE_FILE_LOCKED");
		assert.equal(spawnCalled, false);
	});

	test("executeArcus2Command serializes concurrent operations via withTerminalMutex", async () => {
		const workDir = createTempWorkDir();
		const fakeExe = path.join(workDir, "CommandLineTool.exe");
		fs.writeFileSync(fakeExe, "stub");

		const timeline = [];
		let inFlight = 0;
		let maxInFlight = 0;

		const runOne = (id) =>
			executeArcus2Command(
				{ sagaId: id, operation: "sale", amountKopecks: 100 },
				{ arcus2ExePath: fakeExe, workDir },
				{
					execFileAsyncFn: async () => {
						inFlight += 1;
						maxInFlight = Math.max(maxInFlight, inFlight);
						timeline.push(`start:${id}`);
						await new Promise((resolve) => setTimeout(resolve, 35));
						fs.writeFileSync(path.join(workDir, "rc.out"), "000");
						timeline.push(`end:${id}`);
						inFlight -= 1;
					},
				},
			);

		const [first, second] = await Promise.all([runOne("tx-1"), runOne("tx-2")]);
		assert.equal(first.approved, true);
		assert.equal(second.approved, true);
		assert.equal(maxInFlight, 1);
		assert.deepEqual(timeline, ["start:tx-1", "end:tx-1", "start:tx-2", "end:tx-2"]);
	});

	test("appendArcus2CrashJournal creates dir, fsyncs JSONL with mode 0600, and closes handle in finally even on write failure", async () => {
		const events = [];
		const okFs = {
			mkdir: async (dir, opts) => {
				events.push({ step: "mkdir", dir, recursive: opts.recursive });
			},
			open: async (filePath, flags, mode) => {
				events.push({ step: "open", filePath, flags, mode });
				return {
					write: async (text) => {
						events.push({ step: "write", text });
					},
					sync: async () => {
						events.push({ step: "sync" });
					},
					close: async () => {
						events.push({ step: "close" });
					},
				};
			},
		};

		await appendArcus2CrashJournal("C:\\Arcus2\\out\\arcus2-approved-journal.jsonl", { sagaId: "s-1", rrn: "612345678901" }, okFs);
		assert.deepEqual(
			events.map((e) => e.step),
			["mkdir", "open", "write", "sync", "close"],
		);
		assert.equal(events[1].flags, "a");
		assert.equal(events[1].mode, 0o600);
		assert.equal(JSON.parse(events[2].text.trim()).sagaId, "s-1");

		const failEvents = [];
		const failingFs = {
			mkdir: async () => undefined,
			open: async () => ({
				write: async () => {
					failEvents.push("write");
					throw new Error("ENOSPC");
				},
				sync: async () => {
					failEvents.push("sync");
				},
				close: async () => {
					failEvents.push("close");
				},
			}),
		};
		await appendArcus2CrashJournal("C:\\Arcus2\\out\\arcus2-approved-journal.jsonl", { sagaId: "s-2" }, failingFs);
		assert.deepEqual(failEvents, ["write", "close"]);
	});

	test("executePosTerminalCommand routes driver=arcus2 lazily and passes opCodes/slipEncoding/deps", async () => {
		const workDir = createTempWorkDir();
		const fakeExe = path.join(workDir, "CommandLineTool.exe");
		fs.writeFileSync(fakeExe, "stub");

		const recordedArgs = [];
		const res = await executePosTerminalCommand(
			{ sagaId: "saga-dispatch-arcus2", operation: "sale", amountKopecks: 500 },
			{
				driver: "ARCUS2",
				arcus2ExePath: fakeExe,
				workDir,
				slipEncoding: "cp866",
				opCodes: { sale: "1" },
			},
			{
				execFileAsyncFn: async (_exe, args) => {
					recordedArgs.push(args);
					fs.writeFileSync(path.join(workDir, "rc.out"), "000\r\n", "utf8");
					fs.writeFileSync(
						path.join(workDir, "output.dat"),
						encodeCp866Buffer(REAL_APPROVED_OUTPUT_DAT),
					);
					fs.writeFileSync(
						path.join(workDir, "cheq.out"),
						encodeCp866Buffer(REAL_CP866_SLIP),
					);
				},
			},
		);

		assert.deepEqual(recordedArgs, [["/o1", "/c643", "/a500"]]);
		assert.equal(res.approved, true);
		assert.equal(res.rrn, "612345678901");
		assert.equal(res.authCode, "738593");
		assert.equal(res.terminalId, "R0000009");
	});
});
