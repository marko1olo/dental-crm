/**
 * DENTE Dental CRM — Ingenico Arcus2 POS Terminal CLI Bridge
 *
 * Проверено по открытым инструкциям интеграторов Arcus2 (`artix.su`, `f-trade.ru`,
 * `acquiring.su`, `techrk.ru`, `kkmspb.ru`, `kkm.solutions`, `clarionlife.net`):
 * - Исполняемый файл: `CommandLineTool.exe` (также встречается `CommandLine.exe` /
 *   `CommandLineToolEx.exe` в `C:\Arcus2\CommandLineTool\BIN\`).
 * - Ключи запуска:
 *   `/o<opCode>` (из `ops.ini`), `/c<ISO4217>` (RUB = `643`),
 *   `/a<amountKopecks>` (целые копейки без разделителей), `/r<rrn>`, `/v<authCode>`.
 * - [ВАРИАЦИИ СБОРОК ARCUS2 / ЗАКРЫТАЯ СПЕКА БАНКА]:
 *   1) Таблица `ops.ini` зависит от банка (ВТБ / Альфа / Газпромбанк / Открытие):
 *      в типовой `kkm.solutions` / `clarionlife.net`: `1=Оплата`, `2=Отмена`,
 *      `3=Возврат`, `7=Сверка итогов` (в отдельных сборках сверка — `10` или `11`,
 *      отмена — `8`). Все коды переопределяются через `config.opCodes`.
 *   2) Кодировка `cheq.out` зависит от `PRINTERCHARSET` в `cashreg.ini`
 *      (`CP866` по умолчанию, также `windows-1251` или `utf-8`).
 *   3) `output.dat` (Windows/DOS; `output.out` в Linux) — фиксированные 9+ строк:
 *      [0] responseCode (`000` одобрено), [1] masked PAN, [2] terminalId,
 *      [3] authCode, [4] cardType, [5] statusMessage, [6] amountKopecks,
 *      [7] terminalReceiptNo, [8] cardCryptogram; RRN нередко пишется в `cheq.out`
 *      или в доп. строки `output.dat` (зависит от параметризации банка).
 *   4) TLS/`stunnel` до процессинга банка настраивается во внешнем `cashreg.ini`.
 *
 * Переиспользует `decodeCp866Buffer` и `withTerminalMutex` из `./posTerminalBridge.cjs`.
 */

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isProtectedDesktopDataPath } = require("./pathGuard.cjs");
const {
	decodeCp866Buffer,
	hasUnsafePosPath,
	isPosTimeoutError,
	validatePosExecutablePath,
	withTerminalMutex,
} = require("./posTerminalBridge.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("Arcus2TerminalBridge");

const DEFAULT_ARCUS2_EXE_PATH = "C:\\Arcus2\\CommandLineTool\\BIN\\CommandLineTool.exe";
const ALLOWED_ARCUS2_BASENAMES = new Set(["commandlinetool.exe", "commandline.exe", "commandlinetoolex.exe"]);
const DEFAULT_ARCUS2_CURRENCY_CODE = "643";
const DEFAULT_ARCUS2_TIMEOUT_MS = 65_000;
const ARCUS2_JOURNAL_FILENAME = "arcus2-approved-journal.jsonl";

const DEFAULT_ARCUS2_OP_CODES = Object.freeze({
	sale: "1",
	void: "2",
	refund: "3",
	settlement: "7",
});

const SUPPORTED_OPERATIONS = new Set(["sale", "refund", "void", "settlement"]);
const SAFE_REF_TOKEN_RE = /^[A-Za-z0-9_-]{1,32}$/;
const SAFE_CURRENCY_RE = /^\d{3}$/;
const SAFE_OP_CODE_RE = /^\d{1,3}$/;
const APPROVED_CODE_RE = /^0{1,3}$/;

let cachedWin1251Decoder = null;

function decodeArcus2Buffer(buf, encoding = "cp866") {
	if (!Buffer.isBuffer(buf)) return String(buf ?? "");
	const norm = String(encoding || "cp866").trim().toLowerCase();
	if (norm === "utf8" || norm === "utf-8") {
		return buf.toString("utf8");
	}
	if (norm === "win1251" || norm === "windows-1251" || norm === "cp1251") {
		if (!cachedWin1251Decoder) {
			cachedWin1251Decoder = new TextDecoder("windows-1251");
		}
		return cachedWin1251Decoder.decode(buf);
	}
	return decodeCp866Buffer(buf);
}

function normalizeOpCode(operation, configOpCodes) {
	if (!SUPPORTED_OPERATIONS.has(operation)) {
		throw new Error(`Неподдерживаемая операция Arcus2: ${String(operation)}`);
	}
	const override =
		configOpCodes && typeof configOpCodes === "object"
			? configOpCodes[operation]
			: undefined;
	const candidate = String(override ?? DEFAULT_ARCUS2_OP_CODES[operation]).trim();
	if (!SAFE_OP_CODE_RE.test(candidate)) {
		throw new Error(`Некорректный код операции Arcus2 (/o): ${candidate}`);
	}
	return candidate;
}

function normalizeCurrencyCode(rawCurrency) {
	const code = String(rawCurrency ?? DEFAULT_ARCUS2_CURRENCY_CODE).trim();
	if (!SAFE_CURRENCY_RE.test(code)) {
		throw new Error(`Некорректный код валюты ISO 4217 для Arcus2: ${code}`);
	}
	return code;
}

function normalizeAmountKopecks(operation, rawAmount) {
	if (operation === "settlement") {
		return null;
	}
	if (typeof rawAmount !== "number" || !Number.isFinite(rawAmount) || !Number.isInteger(rawAmount) || rawAmount < 0) {
		throw new Error("Некорректная сумма в копейках для терминала Arcus2.");
	}
	return rawAmount;
}

function sanitizeReferenceToken(raw, label) {
	if (raw === undefined || raw === null || raw === "") {
		return null;
	}
	const text = String(raw).trim();
	if (!SAFE_REF_TOKEN_RE.test(text)) {
		throw new Error(`Недопустимые символы в поле ${label} для Arcus2.`);
	}
	return text;
}

function buildArcus2CommandArgs(command, config = {}) {
	const operation = String(command.operation || "");
	const opCode = normalizeOpCode(operation, config.opCodes);
	const currencyCode = normalizeCurrencyCode(command.currencyCode ?? config.currencyCode);
	const amountKopecks = normalizeAmountKopecks(operation, command.amountKopecks);

	const args = [`/o${opCode}`];
	if (operation !== "settlement" || command.currencyCode !== undefined || config.currencyCode !== undefined) {
		args.push(`/c${currencyCode}`);
	}
	if (amountKopecks !== null) {
		args.push(`/a${amountKopecks}`);
	}
	if (operation === "refund" || operation === "void") {
		const rrn = sanitizeReferenceToken(command.rrn, "RRN");
		const authCode = sanitizeReferenceToken(command.authCode, "код авторизации");
		if (rrn) {
			args.push(`/r${rrn}`);
		}
		if (authCode) {
			args.push(`/v${authCode}`);
		}
	}
	return args;
}

function extractLabeledValue(text, pattern) {
	const match = String(text || "").match(pattern);
	const value = match && match[1] ? match[1].trim() : "";
	return value || undefined;
}

function parseOutputDatLines(outputDatContent) {
	const raw = String(outputDatContent ?? "");
	if (!raw.trim()) {
		return null;
	}
	const lines = raw.split(/\r?\n/).map((line) => line.trim());
	const responseCode = lines[0] ?? "";
	const cardMask = lines[1] || undefined;
	const terminalId = lines[2] || undefined;
	const authCode = lines[3] || undefined;
	const cardType = lines[4] || undefined;
	const statusMessage = lines[5] || undefined;
	const amountRaw = lines[6] || undefined;
	const receiptNo = lines[7] || undefined;
	const cryptogram = lines[8] || undefined;

	const extraText = lines.slice(9).join("\n");
	const labeledRrn = extraText
		? extractLabeledValue(extraText, /\bRRN\s*[:=#]?\s*([A-Za-z0-9]{6,24})/i)
		: undefined;

	return {
		responseCode,
		cardMask,
		terminalId,
		authCode,
		cardType,
		statusMessage,
		amountRaw,
		receiptNo,
		cryptogram,
		labeledRrn,
	};
}

/**
 * Разбирает выходные файлы Arcus2 (`rc.out`, `output.dat`, `cheq.out`).
 * При любом отказе, пустом файле или несовпадении кодов между `rc.out` и `output.dat`
 * возвращает `approved: false` без фантомных `rrn` / `authCode` / `cardMask`.
 */
function parseArcus2OutputFiles(input) {
	const rcContent = input && input.rcContent !== undefined ? input.rcContent : undefined;
	const outputDatContent =
		input && input.outputDatContent !== undefined ? input.outputDatContent : undefined;
	const cheqContent =
		input && input.cheqContent !== undefined && String(input.cheqContent).trim()
			? String(input.cheqContent)
			: undefined;

	const rcTrimmed = rcContent !== undefined ? String(rcContent).trim() : "";
	const rcCode = rcTrimmed ? rcTrimmed.split(/\r?\n/)[0].trim() : "";
	const outputData = outputDatContent !== undefined ? parseOutputDatLines(outputDatContent) : null;

	if (!rcCode && !outputData) {
		const isEmptyFile = rcContent !== undefined || outputDatContent !== undefined;
		return {
			approved: false,
			hostCode: isEmptyFile ? "EMPTY_RESULT" : "NO_RESULT_FILE",
			...(cheqContent ? { slipText: cheqContent } : {}),
			humanMessage: isEmptyFile
				? "Терминал Arcus2 вернул пустой файл результата."
				: "Терминал Arcus2 не сформировал файлы результата (rc.out / output.dat).",
		};
	}

	const rcApproved = rcCode ? APPROVED_CODE_RE.test(rcCode) : true;
	const outApproved =
		outputData && outputData.responseCode
			? APPROVED_CODE_RE.test(outputData.responseCode)
			: true;

	if (rcCode && outputData && outputData.responseCode && rcApproved !== outApproved) {
		const mismatchCode = !outApproved ? outputData.responseCode : rcCode;
		return {
			approved: false,
			hostCode: mismatchCode || "CODE_MISMATCH",
			...(cheqContent ? { slipText: cheqContent } : {}),
			humanMessage:
				outputData.statusMessage ||
				`Несовпадение кода ответа терминала Arcus2 (rc.out=${rcCode}, output.dat=${outputData.responseCode}).`,
		};
	}

	const effectiveCode = rcCode || (outputData ? outputData.responseCode : "");
	const approved = Boolean(effectiveCode) && APPROVED_CODE_RE.test(effectiveCode) && outApproved;

	if (!approved) {
		return {
			approved: false,
			hostCode: effectiveCode || "INVALID_RESULT",
			...(cheqContent ? { slipText: cheqContent } : {}),
			humanMessage:
				(outputData && outputData.statusMessage) ||
				`Операция отклонена терминалом Arcus2 (код ${effectiveCode || "неизвестен"}).`,
		};
	}

	const rrnFromSlip = cheqContent
		? extractLabeledValue(
				cheqContent,
				/(?:\bRRN|ССЫЛКА|НОМЕР\s+ССЫЛКИ)\s*[:=#]?\s*([A-Za-z0-9]{6,24})/i,
			)
		: undefined;
	const authFromSlip = cheqContent
		? extractLabeledValue(
				cheqContent,
				/(?:КОД\s+АВТОРИЗАЦИИ|AUTH(?:\s*CODE)?)\s*[:=#]?\s*([A-Za-z0-9]{4,12})/i,
			)
		: undefined;

	const rrn = (outputData && outputData.labeledRrn) || rrnFromSlip || undefined;
	const authCode = (outputData && outputData.authCode) || authFromSlip || undefined;
	const cardMask = outputData && outputData.cardMask ? outputData.cardMask : undefined;
	const terminalId = outputData && outputData.terminalId ? outputData.terminalId : undefined;
	const cardType = outputData && outputData.cardType ? outputData.cardType : undefined;
	const receiptNo = outputData && outputData.receiptNo ? outputData.receiptNo : undefined;
	const cryptogram = outputData && outputData.cryptogram ? outputData.cryptogram : undefined;

	return {
		approved: true,
		hostCode: effectiveCode,
		...(rrn ? { rrn } : {}),
		...(authCode ? { authCode } : {}),
		...(cardMask ? { cardMask } : {}),
		...(terminalId ? { terminalId } : {}),
		...(cardType ? { cardType } : {}),
		...(receiptNo ? { receiptNo } : {}),
		...(cryptogram ? { cryptogram } : {}),
		...(cheqContent ? { slipText: cheqContent } : {}),
		humanMessage:
			(outputData && outputData.statusMessage) ||
			"Операция одобрена терминалом Arcus2",
	};
}

async function appendArcus2CrashJournal(journalPath, entry, fsPromisesImpl = fs.promises) {
	let fh = null;
	try {
		await fsPromisesImpl.mkdir(path.dirname(journalPath), { recursive: true });
		fh = await fsPromisesImpl.open(journalPath, "a", 0o600);
		await fh.write(`${JSON.stringify(entry)}\n`, null, "utf8");
		await fh.sync();
	} catch (err) {
		logger.warn("Failed to append Arcus2 approved crash journal", {
			journalPath,
			error: err instanceof Error ? err.message : String(err),
		});
	} finally {
		if (fh) {
			try {
				await fh.close();
			} catch (closeErr) {
				logger.warn("Failed to close Arcus2 crash journal handle", {
					journalPath,
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			}
		}
	}
}

async function readOptionalFile(filePath, existsFn, readFileFn) {
	if (!existsFn(filePath)) {
		return undefined;
	}
	return readFileFn(filePath);
}

function isTimeoutExecError(err) {
	return isPosTimeoutError(err);
}

async function executeArcus2Command(command, config = {}, deps = {}) {
	let args;
	try {
		args = buildArcus2CommandArgs(command || {}, config);
	} catch (validationErr) {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage:
				validationErr instanceof Error
					? validationErr.message
					: "Некорректные параметры команды Arcus2.",
		};
	}

	const rawExePath = String(
		config.arcus2ExePath || config.commandLineExePath || DEFAULT_ARCUS2_EXE_PATH,
	).trim();
	const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
	const exeCheck = validatePosExecutablePath(rawExePath, {
		allowedBasenames: ALLOWED_ARCUS2_BASENAMES,
		protectedDirs,
	});
	if (!exeCheck.ok) {
		return {
			approved: false,
			hostCode: exeCheck.code,
			humanMessage: exeCheck.error,
		};
	}
	const exePath = exeCheck.resolvedExe;
	const workDir = String(config.workDir || path.dirname(exePath));
	const outputDir = String(config.outputDir || workDir);
	if (
		hasUnsafePosPath(workDir) ||
		hasUnsafePosPath(outputDir) ||
		isProtectedDesktopDataPath(workDir, protectedDirs) ||
		isProtectedDesktopDataPath(outputDir, protectedDirs)
	) {
		return {
			approved: false,
			hostCode: "UNTRUSTED_EXECUTABLE_PATH",
			humanMessage: "Рабочая папка терминала Arcus2 недопустима или защищена.",
		};
	}
	const slipEncoding = String(config.slipEncoding || "cp866");
	const journalPath = String(
		deps.journalPath || config.journalPath || path.join(outputDir, ARCUS2_JOURNAL_FILENAME),
	);
	const timeoutMs = Math.max(
		500,
		Number((command && command.timeoutMs) || config.timeoutMs || DEFAULT_ARCUS2_TIMEOUT_MS),
	);

	const existsFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
	const unlinkFn = typeof deps.unlinkSyncFn === "function" ? deps.unlinkSyncFn : fs.unlinkSync;
	const readFileFn =
		typeof deps.readFileFn === "function" ? deps.readFileFn : (p) => fs.promises.readFile(p);
	const execFn = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
	const appendJournalFn =
		typeof deps.appendJournalFn === "function" ? deps.appendJournalFn : appendArcus2CrashJournal;

	return withTerminalMutex(`arcus2:${outputDir}`, async () => {
		if (!existsFn(exePath)) {
			return {
				approved: false,
				hostCode: "EXEC_NOT_FOUND",
				humanMessage: `Исполняемый файл терминала Arcus2 не найден: ${exePath}`,
			};
		}

		const rcPath = path.join(outputDir, String(config.resultFileName || "rc.out"));
		const outputDatPath = path.join(outputDir, String(config.outputDataFileName || "output.dat"));
		const cheqPath = path.join(outputDir, String(config.receiptFileName || "cheq.out"));

		for (const stalePath of [rcPath, outputDatPath, cheqPath]) {
			if (!existsFn(stalePath)) continue;
			try {
				unlinkFn(stalePath);
			} catch (cleanupErr) {
				if (cleanupErr && cleanupErr.code === "ENOENT") {
					continue;
				}
				logger.warn("Failed to remove stale Arcus2 output file", {
					stalePath,
					error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
				});
				return {
					approved: false,
					hostCode: "STALE_FILE_LOCKED",
					humanMessage:
						"Не удалось очистить предыдущий файл результата терминала Arcus2. Повторите попытку.",
				};
			}
		}

		let execError = null;
		try {
			await execFn(exePath, args, {
				cwd: workDir,
				timeout: timeoutMs,
				windowsHide: true,
			});
		} catch (err) {
			// Arcus2 может вернуть ненулевой exit code при отказе банка, записав rc.out.
			execError = err;
			logger.debug("Arcus2 CLI exited with non-zero status", {
				error: err instanceof Error ? err.message : String(err),
			});
		}

		const rcBuf = await readOptionalFile(rcPath, existsFn, readFileFn);
		const outputDatBuf = await readOptionalFile(outputDatPath, existsFn, readFileFn);
		const cheqBuf = await readOptionalFile(cheqPath, existsFn, readFileFn);

		if (rcBuf === undefined && outputDatBuf === undefined) {
			if (execError) {
				const timedOut = isTimeoutExecError(execError);
				if (timedOut) {
					return {
						approved: false,
						hostCode: "POS_TIMEOUT",
						ambiguous: true,
						requiresReconciliation: true,
						humanMessage:
							"Терминал Arcus2 не ответил вовремя. Операция могла пройти — проверьте чек на терминале или выполните сверку перед повторной оплатой.",
					};
				}
				return {
					approved: false,
					hostCode: "EXEC_FAILED",
					humanMessage: "Не удалось выполнить команду терминала Arcus2.",
				};
			}
			return {
				approved: false,
				hostCode: "NO_RESULT_FILE",
				humanMessage: "Терминал Arcus2 не сформировал файлы результата (rc.out / output.dat).",
			};
		}

		const result = parseArcus2OutputFiles({
			rcContent: rcBuf !== undefined ? decodeArcus2Buffer(rcBuf, "utf8") : undefined,
			outputDatContent:
				outputDatBuf !== undefined ? decodeArcus2Buffer(outputDatBuf, slipEncoding) : undefined,
			cheqContent: cheqBuf !== undefined ? decodeArcus2Buffer(cheqBuf, slipEncoding) : undefined,
		});

		if (result.approved) {
			await appendJournalFn(journalPath, {
				sagaId: command.sagaId,
				operation: command.operation,
				amountKopecks: command.amountKopecks,
				currencyCode: normalizeCurrencyCode(command.currencyCode ?? config.currencyCode),
				rrn: result.rrn,
				authCode: result.authCode,
				cardMask: result.cardMask,
				terminalId: result.terminalId,
				receiptNo: result.receiptNo,
				recordedAt: new Date().toISOString(),
			});
		}

		return result;
	});
}

module.exports = {
	ALLOWED_ARCUS2_BASENAMES,
	DEFAULT_ARCUS2_EXE_PATH,
	DEFAULT_ARCUS2_OP_CODES,
	ARCUS2_JOURNAL_FILENAME,
	decodeArcus2Buffer,
	buildArcus2CommandArgs,
	parseArcus2OutputFiles,
	appendArcus2CrashJournal,
	executeArcus2Command,
};
