/**
 * DENTE Dental CRM — Hardware Banking POS Terminal Bridge (H4)
 *
 * Protocols:
 * 1. Sberbank `sb_pilot.exe` CLI Bridge (CP866 `e`/`p` files + crash recovery journal `pos-approved-journal.jsonl`, `pinpad.ini` safe cwd).
 *    Op codes: `1` Sale, `3` Refund, `7` Settlement, `8` Void (rkeeper.ru / artix.su).
 * 2. Inpas `DCService` XML HTTP Bridge — [ЗАКРЫТАЯ СПЕКА INPAS DualConnector 2.x].
 *    Requires verification against partner PDF (`SmartSale` XML `<field id="...">` vs `SAPacket` `<Amount>/<CurrencyCode>`).
 * 3. Ingenico `Arcus2` CLI Bridge (`./arcus2TerminalBridge.cjs`, `CommandLineTool.exe`, lazy `require`
 *    to avoid cyclic CJS load): `driver: "arcus2"`, `/o1` Sale, `/o2` Void, `/o3` Refund, `/o7` Settlement.
 * 4. T-Bank SmartPOS — no public local HTTP protocol exists (`127.0.0.1:8080/v1/operation` removed).
 *    Fails closed with `POS_DRIVER_NOT_SUPPORTED` unless explicit custom gateway DI flags are supplied.
 * 5. WorkstationPosMutex ensuring serial execution per terminal without port collisions.
 */

const { execFile } = require("node:child_process");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { promisify } = require("node:util");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { isAllowedKktHost } = require("./lanBeaconDesktopBridge.cjs");
const { isProtectedDesktopDataPath } = require("./pathGuard.cjs");

const execFileAsync = promisify(execFile);
const logger = createDesktopLogger("PosTerminalBridge");

// ============================================================================
// 1. DOS CP866 CODEC (sb_pilot.exe `e` / `p` files)
// ============================================================================

function decodeCp866Buffer(buf) {
	if (!Buffer.isBuffer(buf)) return String(buf ?? "");
	let out = "";
	for (let i = 0; i < buf.length; i += 1) {
		const b = buf[i];
		if (b <= 0x7f) {
			out += String.fromCharCode(b);
		} else if (b >= 0x80 && b <= 0xaf) {
			// 'А'..'п' -> U+0410..U+043F
			out += String.fromCharCode(0x0410 + (b - 0x80));
		} else if (b >= 0xe0 && b <= 0xef) {
			// 'р'..'я' -> U+0440..U+044F
			out += String.fromCharCode(0x0440 + (b - 0xe0));
		} else if (b === 0xf0) {
			out += "Ё";
		} else if (b === 0xf1) {
			out += "ё";
		} else if (b === 0xfc) {
			out += "№";
		} else {
			out += " ";
		}
	}
	return out;
}

function encodeCp866Buffer(text) {
	const src = String(text ?? "");
	const out = Buffer.alloc(src.length);
	for (let i = 0; i < src.length; i += 1) {
		const code = src.charCodeAt(i);
		if (code <= 0x7f) {
			out[i] = code;
		} else if (code >= 0x0410 && code <= 0x043f) {
			out[i] = 0x80 + (code - 0x0410);
		} else if (code >= 0x0440 && code <= 0x044f) {
			out[i] = 0xe0 + (code - 0x0440);
		} else if (code === 0x0401) {
			out[i] = 0xf0;
		} else if (code === 0x0451) {
			out[i] = 0xf1;
		} else if (code === 0x2116) {
			out[i] = 0xfc;
		} else {
			out[i] = 0x3f;
		}
	}
	return out;
}

// ============================================================================
// 2. PER-WORKSTATION POS MUTEX (NO CONCURRENT TERMINAL CALLS)
// ============================================================================

const terminalMutexTails = new Map();

async function withTerminalMutex(key, fn) {
	const lockKey = key || "default";
	const prev = terminalMutexTails.get(lockKey) || Promise.resolve();
	const next = prev.then(fn, fn);
	const settled = next.catch((mutexErr) => {
		logger.debug("POS terminal mutex serialized error", {
			key: lockKey,
			error: mutexErr instanceof Error ? mutexErr.message : String(mutexErr),
		});
	});
	terminalMutexTails.set(lockKey, settled);
	try {
		return await next;
	} finally {
		if (terminalMutexTails.get(lockKey) === settled) {
			terminalMutexTails.delete(lockKey);
		}
	}
}

// ============================================================================
// 3. SBERBANK `sb_pilot.exe` ADAPTER (`CP866` `e` / `p` FILES + CRASH JOURNAL)
// ============================================================================

function parseSbPilotResultFiles(eContent, pContent) {
	const raw = String(eContent || "");
	const lines = raw.split(/\r?\n/).map((l) => l.trim());
	const headerLine = lines[0] ?? "";
	if (!headerLine) {
		return {
			approved: false,
			hostCode: "EMPTY_RESULT",
			...(pContent ? { slipText: pContent } : {}),
			humanMessage: "Терминал Сбер вернул пустой файл результата 'e'.",
		};
	}

	// Official sb_pilot.exe CP866 `e` file (rkeeper.ru / pcnews.ru / bankomatchik.ru):
	// Line 1: `0,Успешно` (CSV) or bare `0` / `00`. Reject `01`, `09`, `000`, `2000,...`, etc.
	const headerMatch = headerLine.match(/^(-?\d+)(?:\s*[,;]\s*(.*))?$/);
	const codeRaw = headerMatch ? headerMatch[1] : headerLine;
	const headerDesc = headerMatch?.[2]?.trim() || "";
	const approved = /^0{1,2}(?:[,;\s]|$)/.test(headerLine);

	if (!approved) {
		return {
			approved: false,
			hostCode: codeRaw,
			...(pContent ? { slipText: pContent } : {}),
			humanMessage: headerDesc || lines[1] || `Терминал отклонил операцию (код ${codeRaw})`,
		};
	}

	const labeledRrn = lines.find((l) => /^RRN\s*[:=]/i.test(l))?.split(/[:=]/)[1]?.trim();
	const labeledAuth = lines.find((l) => /^AUTH/i.test(l))?.split(/[:=]/)[1]?.trim();
	const maskedCardLine = lines.find((l) => /\*{4}/.test(l));

	// Standard 11-line sb_pilot.exe result file:
	// 1: 0,Успешно | 2: masked PAN | 3: expiry | 4: AuthCode | 5: TransNo | 6: card type
	// 7: sber flag | 8: terminal id | 9: datetime | 10: RRN | 11: card hash
	const isCsvPositionalLayout = headerLine.includes(",") || lines.length >= 10;
	const rrn = isCsvPositionalLayout
		? labeledRrn || lines[9] || undefined
		: labeledRrn || (lines[2] && !lines[2].includes("/") ? lines[2] : undefined);
	const authCode = labeledAuth || lines[3] || undefined;
	const cardMask = isCsvPositionalLayout
		? maskedCardLine || lines[1] || undefined
		: maskedCardLine || lines[4] || undefined;

	return {
		approved: true,
		hostCode: codeRaw,
		...(rrn ? { rrn } : {}),
		...(authCode ? { authCode } : {}),
		...(cardMask ? { cardMask } : {}),
		...(pContent ? { slipText: pContent } : {}),
		humanMessage: "Оплата картой одобрена терминалом Сбер",
	};
}

const MAX_POS_HTTP_RESPONSE_BYTES = 4 * 1024 * 1024;
const MAX_SB_PILOT_RESULT_BYTES = 1024 * 1024;

async function readSbPilotResultFileSafe(filePath, maxBytes = MAX_SB_PILOT_RESULT_BYTES) {
	let st;
	try {
		st = await fs.promises.lstat(filePath);
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code === "ENOENT" || code === "ENOTDIR") {
			return { ok: true, buffer: null };
		}
		logger.warn("Failed to lstat sb_pilot result file", {
			filePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			ok: false,
			code: "RESULT_FILE_READ_FAILED",
			error: "Не удалось проверить файл результата терминала Сбербанка.",
		};
	}
	if (st.isSymbolicLink()) {
		return {
			ok: false,
			code: "UNTRUSTED_RESULT_FILE",
			error: "Файл результата терминала Сбербанка не может быть символической ссылкой.",
		};
	}
	if (!st.isFile()) {
		return {
			ok: false,
			code: "UNTRUSTED_RESULT_FILE",
			error: "Файл результата терминала Сбербанка должен быть обычным файлом.",
		};
	}
	if (st.size > maxBytes) {
		return {
			ok: false,
			code: "RESULT_FILE_TOO_LARGE",
			error: `Файл результата терминала Сбербанка превышает лимит ${maxBytes} байт.`,
		};
	}
	const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0);
	let fh = null;
	try {
		fh = await fs.promises.open(filePath, openFlags);
		const fdStat = await fh.stat();
		if (!fdStat.isFile()) {
			return {
				ok: false,
				code: "UNTRUSTED_RESULT_FILE",
				error: "Файл результата терминала Сбербанка должен быть обычным файлом.",
			};
		}
		if (fdStat.size > maxBytes) {
			return {
				ok: false,
				code: "RESULT_FILE_TOO_LARGE",
				error: `Файл результата терминала Сбербанка превышает лимит ${maxBytes} байт.`,
			};
		}
		const chunks = [];
		let totalRead = 0;
		const readChunk = Buffer.alloc(Math.min(64 * 1024, Math.max(1, fdStat.size || 1)));
		while (true) {
			const { bytesRead } = await fh.read(readChunk, 0, readChunk.length, null);
			if (bytesRead <= 0) break;
			totalRead += bytesRead;
			if (totalRead > maxBytes) {
				return {
					ok: false,
					code: "RESULT_FILE_TOO_LARGE",
					error: `Файл результата терминала Сбербанка превышает лимит ${maxBytes} байт.`,
				};
			}
			chunks.push(Buffer.from(readChunk.subarray(0, bytesRead)));
		}
		return { ok: true, buffer: Buffer.concat(chunks) };
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code === "ELOOP") {
			return {
				ok: false,
				code: "UNTRUSTED_RESULT_FILE",
				error: "Файл результата терминала Сбербанка не может быть символической ссылкой.",
			};
		}
		logger.warn("Failed to read sb_pilot result file safely", {
			filePath,
			error: err instanceof Error ? err.message : String(err),
		});
		return {
			ok: false,
			code: "RESULT_FILE_READ_FAILED",
			error: "Не удалось прочитать файл результата терминала Сбербанка.",
		};
	} finally {
		if (fh) {
			try {
				await fh.close();
			} catch (closeErr) {
				logger.warn("Failed to close sb_pilot result file handle", {
					filePath,
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			}
		}
	}
}

async function appendCrashJournalEntry(journalPath, entry) {
	let fh = null;
	try {
		await fs.promises.mkdir(path.dirname(journalPath), { recursive: true });
		fh = await fs.promises.open(journalPath, "a", 0o600);
		await fh.write(`${JSON.stringify(entry)}\n`, null, "utf8");
		await fh.sync();
	} catch (err) {
		logger.warn("Failed to append POS approved crash journal", {
			journalPath,
			error: err instanceof Error ? err.message : String(err),
		});
	} finally {
		if (fh) {
			try {
				await fh.close();
			} catch (closeErr) {
				logger.warn("Failed to close POS crash journal handle", {
					journalPath,
					error: closeErr instanceof Error ? closeErr.message : String(closeErr),
				});
			}
		}
	}
}

const SUPPORTED_SB_PILOT_OPS = Object.freeze({
	sale: "1",
	refund: "3",
	void: "8",
	settlement: "7",
});
const SUPPORTED_INPAS_OPS = Object.freeze({
	sale: 1,
	refund: 2,
	void: 3,
	ping: 53,
	settlement: 59,
	status: 26,
});
const SAFE_RRN_RE = /^[A-Za-z0-9_-]{1,32}$/;
const ALLOWED_SB_PILOT_BASENAMES = new Set(["sb_pilot.exe", "pilot_nt.exe"]);

function isPosTimeoutError(err) {
	if (!err || typeof err !== "object") return false;
	return (
		err.killed === true ||
		err.code === "ETIMEDOUT" ||
		err.signal === "SIGTERM" ||
		/timed?\s*out/i.test(String(err.message || ""))
	);
}

function hasUnsafePosPath(rawPath) {
	if (typeof rawPath !== "string" || !rawPath.trim()) return true;
	const trimmed = rawPath.trim();
	if (/[\r\n\0]/.test(trimmed)) return true;
	if (trimmed.startsWith("\\\\") || trimmed.startsWith("//")) return true;
	return trimmed.split(/[\\/]+/).includes("..");
}

function validatePosExecutablePath(rawExe, { allowedBasenames, protectedDirs = [], platform = process.platform } = {}) {
	if (typeof rawExe !== "string" || !rawExe.trim()) {
		return { ok: false, code: "UNTRUSTED_EXECUTABLE_PATH", error: "Не указан путь к исполняемому файлу терминала." };
	}
	const trimmed = rawExe.trim();
	if (hasUnsafePosPath(trimmed) || !path.isAbsolute(trimmed)) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: "Путь к модулю терминала должен быть локальным абсолютным путём без сетевых адресов и переходов '..'.",
		};
	}
	const resolvedExe = path.resolve(trimmed);
	const baseLower = path.basename(resolvedExe).toLowerCase();
	if (!(allowedBasenames instanceof Set) || !allowedBasenames.has(baseLower)) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: `Файл «${path.basename(resolvedExe)}» не входит в список разрешённых модулей терминала.`,
		};
	}
	if (platform === "win32" && path.extname(baseLower) !== ".exe") {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: "На Windows разрешён запуск только файлов .exe модуля терминала.",
		};
	}
	if (isProtectedDesktopDataPath(resolvedExe, protectedDirs)) {
		return {
			ok: false,
			code: "UNTRUSTED_EXECUTABLE_PATH",
			error: "Запрещён запуск модуля терминала из защищённых каталогов приложения.",
		};
	}
	const parsed = path.parse(resolvedExe);
	let current = parsed.root;
	const relParts = resolvedExe.slice(parsed.root.length).split(path.sep).filter(Boolean);
	for (const part of relParts) {
		current = path.join(current, part);
		let st;
		try {
			st = fs.lstatSync(current);
		} catch (err) {
			const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
			if (code === "ENOENT" || code === "ENOTDIR") break;
			return { ok: false, code: "UNTRUSTED_EXECUTABLE_PATH", error: err instanceof Error ? err.message : String(err) };
		}
		if (st.isSymbolicLink()) {
			return {
				ok: false,
				code: "UNTRUSTED_EXECUTABLE_PATH",
				error: "Запрещено использовать символические ссылки в пути к модулю терминала.",
			};
		}
	}
	try {
		const targetStat = fs.lstatSync(resolvedExe);
		if (targetStat.isSymbolicLink() || !targetStat.isFile()) {
			return {
				ok: false,
				code: "UNTRUSTED_EXECUTABLE_PATH",
				error: "Указанный путь к модулю терминала не является обычным файлом.",
			};
		}
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? String(err.code) : "";
		if (code !== "ENOENT" && code !== "ENOTDIR") {
			return { ok: false, code: "UNTRUSTED_EXECUTABLE_PATH", error: err instanceof Error ? err.message : String(err) };
		}
	}
	return { ok: true, resolvedExe };
}

function escapeXmlText(value) {
	return String(value ?? "")
		.replace(/&/g, "&amp;")
		.replace(/</g, "&lt;")
		.replace(/>/g, "&gt;")
		.replace(/"/g, "&quot;")
		.replace(/'/g, "&apos;");
}

function decodeXmlEntities(value) {
	return String(value ?? "").replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (full, ent) => {
		if (ent === "amp") return "&";
		if (ent === "lt") return "<";
		if (ent === "gt") return ">";
		if (ent === "quot") return '"';
		if (ent === "apos") return "'";
		if (ent.startsWith("#x") || ent.startsWith("#X")) {
			const cp = Number.parseInt(ent.slice(2), 16);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
		}
		if (ent.startsWith("#")) {
			const cp = Number.parseInt(ent.slice(1), 10);
			return Number.isFinite(cp) && cp >= 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : full;
		}
		return full;
	});
}

function validatePosAmountKopecks(operation, rawAmount) {
	if (operation === "settlement" || operation === "ping" || operation === "status") {
		if (rawAmount === undefined || rawAmount === null) return 0;
		if (typeof rawAmount !== "number" || !Number.isSafeInteger(rawAmount) || rawAmount < 0) {
			return null;
		}
		return rawAmount;
	}
	if (typeof rawAmount !== "number" || !Number.isSafeInteger(rawAmount) || rawAmount <= 0) {
		return null;
	}
	return rawAmount;
}

function normalizePosDriver(rawDriver) {
	if (rawDriver === undefined || rawDriver === null || String(rawDriver).trim() === "") {
		return "sb_pilot";
	}
	return String(rawDriver).trim().toLowerCase();
}

async function executeSbPilotCommand(command, config = {}, deps = {}) {
	if (!command || typeof command !== "object") {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage: "Команда для терминала Сбербанка не передана.",
		};
	}
	const operation = String(command.operation || "").trim().toLowerCase();
	if (!Object.prototype.hasOwnProperty.call(SUPPORTED_SB_PILOT_OPS, operation)) {
		return {
			approved: false,
			hostCode: "UNSUPPORTED_OPERATION",
			humanMessage: `Операция «${operation || "не указана"}» не поддерживается локальным модулем sb_pilot.exe.`,
		};
	}
	const amountKopecks = validatePosAmountKopecks(operation, command.amountKopecks);
	if (amountKopecks === null) {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage: "Сумма операции должна быть положительным целым числом в копейках.",
		};
	}
	if ((operation === "refund" || operation === "void") && command.rrn !== undefined && command.rrn !== "") {
		if (!SAFE_RRN_RE.test(String(command.rrn).trim())) {
			return {
				approved: false,
				hostCode: "INVALID_COMMAND",
				humanMessage: "Недопустимый формат RRN для команды терминала Сбербанка.",
			};
		}
	}

	const rawExePath = String(config.sbPilotPath || "C:\\sc552\\sb_pilot.exe").trim();
	const protectedDirs = Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [];
	const exeCheck = validatePosExecutablePath(rawExePath, {
		allowedBasenames: ALLOWED_SB_PILOT_BASENAMES,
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
	if (hasUnsafePosPath(workDir) || isProtectedDesktopDataPath(workDir, protectedDirs)) {
		return {
			approved: false,
			hostCode: "UNTRUSTED_EXECUTABLE_PATH",
			humanMessage: "Рабочая папка терминала Сбербанка недопустима или защищена.",
		};
	}
	const mutexKey = `sbpilot:${workDir}`;

	return withTerminalMutex(mutexKey, async () => {
		const opNum = SUPPORTED_SB_PILOT_OPS[operation];
		const args = [opNum, String(amountKopecks)];
		if ((operation === "refund" || operation === "void") && command.rrn) {
			args.push(String(command.rrn).trim());
		}

		const existsFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;
		if (!existsFn(exePath)) {
			return {
				approved: false,
				hostCode: "EXEC_NOT_FOUND",
				humanMessage: `Исполняемый файл терминала не найден: ${exePath}`,
			};
		}

		const eFilePath = path.join(workDir, "e");
		const pFilePath = path.join(workDir, "p");
		const unlinkFn = typeof deps.unlinkSyncFn === "function" ? deps.unlinkSyncFn : fs.unlinkSync;
		for (const stalePath of [eFilePath, pFilePath]) {
			if (!existsFn(stalePath)) continue;
			try {
				unlinkFn(stalePath);
			} catch (cleanupErr) {
				if (cleanupErr && cleanupErr.code === "ENOENT") {
					continue;
				}
				logger.warn("Failed to remove stale sb_pilot result file before transaction", {
					workDir,
					stalePath,
					error: cleanupErr instanceof Error ? cleanupErr.message : String(cleanupErr),
				});
				return {
					approved: false,
					hostCode: "STALE_FILE_LOCKED",
					humanMessage:
						"Не удалось очистить предыдущий файл результата терминала Сбербанка. Повторите попытку.",
				};
			}
		}

		const execFn = typeof deps.execFileAsyncFn === "function" ? deps.execFileAsyncFn : execFileAsync;
		let execError = null;
		try {
			await execFn(exePath, args, {
				cwd: workDir,
				timeout: Number(command.timeoutMs || 65000),
				windowsHide: true,
			});
		} catch (err) {
			// sb_pilot may return non-zero exit code on declined card while still writing `e`
			execError = err;
			logger.debug("sb_pilot exited with status", {
				error: err instanceof Error ? err.message : String(err),
			});
		}

		const maxResultBytes =
			typeof deps.maxResultFileBytes === "number" && Number.isFinite(deps.maxResultFileBytes) && deps.maxResultFileBytes > 0
				? Math.trunc(deps.maxResultFileBytes)
				: MAX_SB_PILOT_RESULT_BYTES;
		const eRead = await readSbPilotResultFileSafe(eFilePath, maxResultBytes);
		if (!eRead.ok) {
			return {
				approved: false,
				hostCode: eRead.code,
				humanMessage: eRead.error,
			};
		}
		const pRead = await readSbPilotResultFileSafe(pFilePath, maxResultBytes);
		if (!pRead.ok) {
			return {
				approved: false,
				hostCode: pRead.code,
				humanMessage: pRead.error,
			};
		}
		const eBuf = eRead.buffer;
		const pBuf = pRead.buffer;
		if (!eBuf) {
			if (isPosTimeoutError(execError)) {
				return {
					approved: false,
					hostCode: "POS_TIMEOUT",
					ambiguous: true,
					requiresReconciliation: true,
					humanMessage:
						"Терминал Сбербанка не успел вернуть ответ. Операция могла пройти — проверьте чек на терминале или выполните сверку перед повторной оплатой.",
				};
			}
			return {
				approved: false,
				hostCode: "NO_RESULT_FILE",
				humanMessage: "Терминал Сбер (sb_pilot.exe) не сформировал файл результата 'e'.",
			};
		}

		const result = parseSbPilotResultFiles(
			decodeCp866Buffer(eBuf),
			pBuf ? decodeCp866Buffer(pBuf) : undefined,
		);
		if (result.approved) {
			const journalPath = path.join(workDir, "pos-approved-journal.jsonl");
			await appendCrashJournalEntry(journalPath, {
				sagaId: command.sagaId,
				operation: command.operation,
				amountKopecks: command.amountKopecks,
				rrn: result.rrn,
				authCode: result.authCode,
				cardMask: result.cardMask,
				recordedAt: new Date().toISOString(),
			});
		}
		return result;
	});
}

// ============================================================================
// 4. INPAS `DCService` XML HTTP ADAPTER — [ЗАКРЫТАЯ СПЕКА INPAS DualConnector 2.x]
// WARNING: Field IDs below follow observed SmartSale logs (`00`=amount, `04`=currency 643,
// `25`=opCode, `27`=terminalId, `39`=hostCode, `14`=RRN, `13`=authCode, `10`=cardMask,
// `90`=slipText). Standard ISO 8583 defines `04`=Amount and `49`=Currency, while INPAS
// SAPacket XML uses named tags `<Amount>`, `<CurrencyCode>643</CurrencyCode>`, `<TerminalID>`.
// Verify against partner PDF `INPAS DualConnector 2.x` and real hardware trace before live use.
// ============================================================================

function buildInpasDcServiceXml(opCode, command = {}, terminalId = "00000001") {
	const fields = [
		`<field id="25">${escapeXmlText(opCode)}</field>`,
		`<field id="27">${escapeXmlText(terminalId)}</field>`,
	];
	if (opCode === 1 || opCode === 2 || opCode === 3) {
		const rawAmount = command.amountKopecks;
		if (typeof rawAmount !== "number" || !Number.isFinite(rawAmount) || rawAmount < 0) {
			throw new Error("Некорректная сумма в копейках для терминала Inpas.");
		}
		fields.push(`<field id="00">${Math.round(rawAmount)}</field>`);
		fields.push(`<field id="04">643</field>`);
	}
	if (command.rrn) {
		fields.push(`<field id="14">${escapeXmlText(command.rrn)}</field>`);
	}
	return `<?xml version="1.0" encoding="utf-8"?><request>${fields.join("")}</request>`;
}

function parseInpasDcServiceXml(xmlText) {
	const readField = (id) => {
		const m = String(xmlText || "").match(
			new RegExp(`<field\\s+id=["']${id}["'][^>]*>([\\s\\S]*?)<\\/field>`, "i"),
		);
		return m ? decodeXmlEntities(m[1].trim()) : undefined;
	};
	const hostCode = readField("39") ?? readField("15") ?? "99";
	const rrn = readField("14");
	const authCode = readField("13");
	const cardMask = readField("10");
	const slipText = readField("90");
	const statusMsg = readField("19");
	// [ЗАКРЫТАЯ СПЕКА INPAS DualConnector 2.x]: code "1" ("01") excluded until confirmed by partner PDF (ISO 8583 "01" = refer to issuer).
	const approved = hostCode === "00" || hostCode === "0";

	return {
		approved,
		hostCode,
		...(rrn ? { rrn } : {}),
		...(authCode ? { authCode } : {}),
		...(cardMask ? { cardMask } : {}),
		...(slipText ? { slipText } : {}),
		humanMessage: approved
			? statusMsg || "Операция одобрена POS-терминалом Inpas"
			: statusMsg || `Отказ POS-терминала Inpas (код ${hostCode})`,
	};
}

function httpPostText({ host, port, pathName = "/", body, contentType, timeoutMs }) {
	return new Promise((resolve, reject) => {
		const safeTimeoutMs = Math.max(50, Number(timeoutMs) || 60000);
		const buf = Buffer.from(body, "utf8");
		let settled = false;
		let req = null;

		const finish = (err, value) => {
			if (settled) return;
			settled = true;
			clearTimeout(deadlineTimer);
			if (err) {
				if (req && !req.destroyed) req.destroy();
				reject(err);
				return;
			}
			resolve(value);
		};

		const deadlineTimer = setTimeout(() => {
			const timeoutErr = new Error(`POS timeout ${host}:${port} (${safeTimeoutMs}ms)`);
			timeoutErr.code = "POS_TIMEOUT";
			finish(timeoutErr);
		}, safeTimeoutMs);
		if (typeof deadlineTimer.unref === "function") deadlineTimer.unref();

		req = http.request(
			{
				host,
				port,
				method: "POST",
				path: pathName,
				headers: {
					"Content-Type": contentType,
					"Content-Length": String(buf.length),
					Connection: "close",
				},
				timeout: safeTimeoutMs,
			},
			(res) => {
				const chunks = [];
				let totalBytes = 0;
				res.on("data", (c) => {
					if (settled) return;
					const bufChunk = Buffer.isBuffer(c) ? c : Buffer.from(c);
					totalBytes += bufChunk.length;
					if (totalBytes > MAX_POS_HTTP_RESPONSE_BYTES) {
						const overflowErr = new Error(
							`POS response exceeded ${MAX_POS_HTTP_RESPONSE_BYTES} bytes (${host}:${port})`,
						);
						overflowErr.code = "POS_RESPONSE_OVERFLOW";
						finish(overflowErr);
						return;
					}
					chunks.push(bufChunk);
				});
				res.on("error", (resErr) => {
					finish(resErr);
				});
				res.on("aborted", () => {
					const abortErr = new Error(`POS response aborted (${host}:${port})`);
					abortErr.code = "POS_CONNECTION_ABORTED";
					finish(abortErr);
				});
				res.on("end", () => {
					finish(null, {
						statusCode: res.statusCode ?? 0,
						body: Buffer.concat(chunks).toString("utf8"),
					});
				});
			},
		);
		req.on("timeout", () => {
			const timeoutErr = new Error(`POS timeout ${host}:${port}`);
			timeoutErr.code = "POS_TIMEOUT";
			finish(timeoutErr);
		});
		req.on("error", (err) => finish(err));
		req.write(buf);
		req.end();
	});
}

async function executeInpasDcServiceCommand(command, config = {}) {
	if (!command || typeof command !== "object") {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage: "Команда для терминала Inpas не передана.",
		};
	}
	const operation = String(command.operation || "").trim().toLowerCase();
	if (!Object.prototype.hasOwnProperty.call(SUPPORTED_INPAS_OPS, operation)) {
		return {
			approved: false,
			hostCode: "UNSUPPORTED_OPERATION",
			humanMessage: `Операция «${operation || "не указана"}» не поддерживается адаптером Inpas DCService.`,
		};
	}
	const amountKopecks = validatePosAmountKopecks(operation, command.amountKopecks);
	if (amountKopecks === null) {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage: "Сумма операции должна быть положительным целым числом в копейках.",
		};
	}

	const host = String(config.host || "127.0.0.1").trim();
	if (!isAllowedKktHost(host)) {
		return {
			approved: false,
			hostCode: "POS_HOST_FORBIDDEN",
			humanMessage:
				"Адрес службы терминала Inpas должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники.",
		};
	}
	const port = config.port === undefined ? 27015 : Number(config.port);
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage: "Порт службы терминала Inpas должен быть целым числом от 1 до 65535.",
		};
	}
	const terminalId = String(config.terminalId || "00000001");
	const timeoutMs = Number(command.timeoutMs || config.timeoutMs || 60000);

	return withTerminalMutex(`inpas:${host}:${port}`, async () => {
		const opCode = SUPPORTED_INPAS_OPS[operation];
		const xmlReq = buildInpasDcServiceXml(
			opCode,
			{ ...command, amountKopecks },
			terminalId,
		);
		const res = await httpPostText({
			host,
			port,
			pathName: "/",
			body: xmlReq,
			contentType: "application/xml; charset=utf-8",
			timeoutMs,
		});
		if (res.statusCode >= 400) {
			return {
				approved: false,
				hostCode: `INPAS_HTTP_${res.statusCode}`,
				humanMessage: `Ошибка связи с DCService Inpas (HTTP ${res.statusCode})`,
			};
		}
		return parseInpasDcServiceXml(res.body);
	});
}

async function executeTbankSmartPosCommand(command, config = {}) {
	// No public local HTTP protocol exists for T-Bank SmartPOS (previous 127.0.0.1:8080/v1/operation
	// default was unverified). Fail closed unless an explicit custom gateway URL is opted in via DI.
	const customUrlRaw =
		config && config.allowCustomGateway === true && typeof config.customEndpointUrl === "string"
			? config.customEndpointUrl.trim()
			: "";
	if (!customUrlRaw) {
		return {
			approved: false,
			hostCode: "POS_DRIVER_NOT_SUPPORTED",
			humanMessage:
				"Прямой локальный протокол T-Bank SmartPOS не поддерживается без внешнего шлюза (kkmserver / DualConnector / Arcus2).",
		};
	}

	let parsedUrl;
	try {
		parsedUrl = new URL(customUrlRaw);
	} catch (urlErr) {
		logger.warn("Invalid custom T-Bank gateway endpoint URL", {
			error: urlErr instanceof Error ? urlErr.message : String(urlErr),
		});
		return {
			approved: false,
			hostCode: "POS_DRIVER_NOT_SUPPORTED",
			humanMessage:
				"Указан некорректный адрес внешнего шлюза для T-Bank SmartPOS (требуется http://).",
		};
	}

	if (parsedUrl.protocol !== "http:" || parsedUrl.username || parsedUrl.password) {
		return {
			approved: false,
			hostCode: "POS_DRIVER_NOT_SUPPORTED",
			humanMessage:
				"Внешний локальный шлюз для T-Bank SmartPOS поддерживает только HTTP-подключение без логина и пароля в адресе.",
		};
	}

	const host = parsedUrl.hostname;
	if (!isAllowedKktHost(host)) {
		return {
			approved: false,
			hostCode: "POS_HOST_FORBIDDEN",
			humanMessage:
				"Адрес внешнего шлюза терминала должен указывать на локальный компьютер (127.0.0.1) или частную сеть клиники.",
		};
	}
	const port = parsedUrl.port ? Number(parsedUrl.port) : 80;
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		return {
			approved: false,
			hostCode: "INVALID_COMMAND",
			humanMessage: "Порт внешнего шлюза терминала должен быть целым числом от 1 до 65535.",
		};
	}
	const pathName = `${parsedUrl.pathname || "/"}${parsedUrl.search || ""}`;
	const timeoutMs = Number(command.timeoutMs || config.timeoutMs || 60000);

	return withTerminalMutex(`tbank:${host}:${port}`, async () => {
		const res = await httpPostText({
			host,
			port,
			pathName,
			body: JSON.stringify({
				sagaId: command.sagaId,
				operation: command.operation,
				amountKopecks: command.amountKopecks,
				...(command.rrn ? { rrn: command.rrn } : {}),
			}),
			contentType: "application/json",
			timeoutMs,
		});
		let parsed = {};
		try {
			parsed = JSON.parse(res.body || "{}");
		} catch (parseErr) {
			logger.warn("Failed to parse custom T-Bank gateway JSON response", {
				statusCode: res.statusCode,
				error: parseErr instanceof Error ? parseErr.message : String(parseErr),
			});
			parsed = {};
		}
		const approved = res.statusCode < 400 && parsed.approved === true;
		return {
			approved,
			...(parsed.rrn ? { rrn: String(parsed.rrn) } : {}),
			...(parsed.authCode ? { authCode: String(parsed.authCode) } : {}),
			...(parsed.cardMask ? { cardMask: String(parsed.cardMask) } : {}),
			...(parsed.slipText ? { slipText: String(parsed.slipText) } : {}),
			hostCode: String(parsed.hostCode ?? (approved ? "00" : String(res.statusCode))),
			humanMessage: String(
				parsed.humanMessage ||
					(approved ? "Оплата одобрена через шлюз Т-Банк" : "Отказ шлюза Т-Банк"),
			),
		};
	});
}

async function probePosTerminalAvailability(config = {}, deps = {}) {
	const driver = normalizePosDriver(config?.driver);
	const existsFn = typeof deps.existsSyncFn === "function" ? deps.existsSyncFn : fs.existsSync;

	if (driver === "sb_pilot") {
		const rawExePath = String(config.sbPilotPath || "C:\\sc552\\sb_pilot.exe").trim();
		const exeCheck = validatePosExecutablePath(rawExePath, {
			allowedBasenames: ALLOWED_SB_PILOT_BASENAMES,
			protectedDirs: Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [],
		});
		if (!exeCheck.ok) {
			return {
				ok: false,
				online: false,
				status: "driver_unavailable",
				driver,
				hostCode: exeCheck.code,
				humanMessage: exeCheck.error,
			};
		}
		const exePath = exeCheck.resolvedExe;
		if (!existsFn(exePath)) {
			return {
				ok: false,
				online: false,
				status: "driver_unavailable",
				driver,
				hostCode: "EXEC_NOT_FOUND",
				humanMessage: `Модуль оплаты Сбербанка не найден по пути ${exePath}. Установите драйвер терминала или укажите путь в настройках.`,
			};
		}
		return {
			ok: true,
			online: true,
			status: "ready",
			driver,
			hostCode: "00",
			humanMessage: "Модуль оплаты Сбербанка найден на этом компьютере.",
		};
	}

	if (driver === "arcus2") {
		const { ALLOWED_ARCUS2_BASENAMES, DEFAULT_ARCUS2_EXE_PATH } = require("./arcus2TerminalBridge.cjs");
		const rawExePath = String(
			config.arcus2ExePath || config.commandLineExePath || DEFAULT_ARCUS2_EXE_PATH,
		).trim();
		const exeCheck = validatePosExecutablePath(rawExePath, {
			allowedBasenames: ALLOWED_ARCUS2_BASENAMES,
			protectedDirs: Array.isArray(deps.protectedDirs) ? deps.protectedDirs : [],
		});
		if (!exeCheck.ok) {
			return {
				ok: false,
				online: false,
				status: "driver_unavailable",
				driver,
				hostCode: exeCheck.code,
				humanMessage: exeCheck.error,
			};
		}
		const exePath = exeCheck.resolvedExe;
		if (!existsFn(exePath)) {
			return {
				ok: false,
				online: false,
				status: "driver_unavailable",
				driver,
				hostCode: "EXEC_NOT_FOUND",
				humanMessage: `Модуль терминала Arcus2 не найден по пути ${exePath}. Проверьте установку.`,
			};
		}
		return {
			ok: true,
			online: true,
			status: "ready",
			driver,
			hostCode: "00",
			humanMessage: "Модуль терминала Arcus2 найден на этом компьютере.",
		};
	}

	if (driver === "inpas_dcservice") {
		// [ЗАКРЫТАЯ СПЕКА INPAS DualConnector 2.x] — do not probe unconfigured DCService port blindly.
		if (config.allowInpasProbe !== true || !String(config.host || "").trim()) {
			return {
				ok: false,
				online: false,
				status: "not_configured",
				driver,
				hostCode: "POS_DRIVER_NOT_SUPPORTED",
				humanMessage:
					"Протокол INPAS DualConnector не настроен: требуется официальная спецификация банка и адрес локальной службы DCService.",
			};
		}
		try {
			const res = await executeInpasDcServiceCommand(
				{ operation: "ping", timeoutMs: Math.min(2000, Number(config.timeoutMs) || 2000) },
				config,
			);
			return {
				ok: Boolean(res.approved),
				online: Boolean(res.approved),
				status: res.approved ? "ready" : "driver_unavailable",
				driver,
				hostCode: res.hostCode,
				humanMessage: res.humanMessage,
			};
		} catch (err) {
			return {
				ok: false,
				online: false,
				status: "driver_unavailable",
				driver,
				hostCode: "POS_TIMEOUT",
				humanMessage:
					err instanceof Error
						? `Служба DCService Inpas недоступна: ${err.message}`
						: "Служба DCService Inpas недоступна.",
			};
		}
	}

	if (driver === "tbank_smartpos") {
		const hasCustomGateway =
			config.allowCustomGateway === true &&
			typeof config.customEndpointUrl === "string" &&
			/^http:\/\//i.test(config.customEndpointUrl.trim());
		return {
			ok: false,
			online: false,
			status: hasCustomGateway ? "not_configured" : "driver_unavailable",
			driver,
			hostCode: "POS_DRIVER_NOT_SUPPORTED",
			humanMessage: hasCustomGateway
				? "Внешний шлюз для T-Bank SmartPOS задан, но автоматическая проверка его готовности не поддерживается."
				: "Прямой локальный протокол T-Bank SmartPOS не поддерживается без внешнего шлюза (kkmserver / DualConnector / Arcus2).",
		};
	}

	return {
		ok: false,
		online: false,
		status: "not_configured",
		driver,
		hostCode: "POS_DRIVER_NOT_SUPPORTED",
		humanMessage: `Драйвер терминала «${driver}» не поддерживается локальным агентом.`,
	};
}

async function executePosTerminalCommand(command, config = {}, deps = {}) {
	const driver = normalizePosDriver(config?.driver);
	if (driver === "sb_pilot") {
		return executeSbPilotCommand(command, config, deps);
	}
	if (driver === "inpas_dcservice") {
		return executeInpasDcServiceCommand(command, config);
	}
	if (driver === "tbank_smartpos") {
		return executeTbankSmartPosCommand(command, config);
	}
	if (driver === "arcus2") {
		// Lazy require breaks cyclic dependency (arcus2TerminalBridge imports decodeCp866Buffer & withTerminalMutex).
		const { executeArcus2Command } = require("./arcus2TerminalBridge.cjs");
		return executeArcus2Command(command, config, deps);
	}
	return {
		approved: false,
		hostCode: "POS_DRIVER_NOT_SUPPORTED",
		humanMessage: `Драйвер терминала «${driver}» не поддерживается локальным агентом.`,
	};
}

module.exports = {
	MAX_POS_HTTP_RESPONSE_BYTES,
	MAX_SB_PILOT_RESULT_BYTES,
	readSbPilotResultFileSafe,
	ALLOWED_SB_PILOT_BASENAMES,
	isPosTimeoutError,
	hasUnsafePosPath,
	validatePosExecutablePath,
	decodeXmlEntities,
	decodeCp866Buffer,
	encodeCp866Buffer,
	withTerminalMutex,
	parseSbPilotResultFiles,
	executeSbPilotCommand,
	buildInpasDcServiceXml,
	parseInpasDcServiceXml,
	executeInpasDcServiceCommand,
	executeTbankSmartPosCommand,
	probePosTerminalAvailability,
	executePosTerminalCommand,
};
