#!/usr/bin/env node
"use strict";

/**
 * DENTE Dental CRM — Portable Read-Only Data Extractor CLI (`dente-migrate`)
 * Wave M8-2 / 08Z `MIG-GAP-5`:
 *   Creates deterministic, SHA-256-verified `.dente-mig` archives offline with zero outbound
 *   network calls, streaming NDJSON batches (<= 250 rows), strict read-only SQL checks,
 *   optional AES-256-GCM encryption via env key (`DENTE_MIG_ENCRYPT_KEY`), Zip-Slip / symlink /
 *   executable / decompression-bomb verification, and guaranteed temp cleanup on errors or SIGINT.
 *
 * Reuses existing repository modules (`migrationLocalBridge.cjs`, `migrationDbProbeHelpers.cjs`,
 * `pathGuard.cjs`, `yazl`, `yauzl`) — zero duplicate DB drivers and zero `readFileSync` on archives/dumps.
 *
 * Exit codes:
 *   0 — ok
 *   1 — input / missing file / missing flag error
 *   2 — invalid format / corrupt archive / Zip-Slip / forbidden CLI secret flag / SQL guard violation
 *   3 — database connection / extraction conflict or failure
 */

const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const readline = require("node:readline");
const { pipeline } = require("node:stream/promises");
const yauzl = require("yauzl");
const yazl = require("yazl");
const {
	discoverLocalCrms,
	extractToLocalNdjson,
	probeDatabaseConnection,
	scanImagingRoot,
} = require("../src/migrationLocalBridge.cjs");
const {
	assertReadOnlySql,
	clampBatchSize,
	normalizeRowObject,
	scrubSecret,
} = require("../src/migrationDbProbeHelpers.cjs");
const {
	createDesktopLogger,
} = require("../src/desktopLogger.cjs");
const {
	isBlockedExecutableName,
	validateEntryInsideRoot,
} = require("../src/pathGuard.cjs");

const logger = createDesktopLogger("DenteMigrateCli");

const FORMAT_VERSION = "dente-mig/v1";
const ENC_MAGIC = Buffer.from("DENTEMIG", "ascii"); // distinct from DENTEVL2 PG18 SQL vault backups
const ENC_VERSION = 1;
const ENC_HEADER_BYTES = ENC_MAGIC.length + 1 + 12; // magic(8) + version(1) + iv(12)
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;
const PUBLIC_SAMPLE_KEY = "DUMMY_SAMPLE_KEY_NOT_A_REAL_SECRET";

const MAX_MANIFEST_BYTES = 16 * 1024 * 1024;
const MAX_VERIFY_ENTRY_BYTES = 128 * 1024 * 1024;
const MAX_VERIFY_TOTAL_BYTES = 1024 * 1024 * 1024;
const MAX_COMPRESSION_RATIO = 100;
const LOW_DISK_WARNING_BYTES = 200 * 1024 * 1024;

const EXIT_OK = 0;
const EXIT_INPUT = 1;
const EXIT_FORMAT_OR_POLICY = 2;
const EXIT_DB_OR_CONFLICT = 3;

const FORBIDDEN_SECRET_FLAGS = new Set([
	"--password",
	"--pass",
	"-p",
	"--secret",
	"--token",
	"--encrypt-key",
	"--key",
	"--isc-password",
]);

const FORBIDDEN_MANIFEST_KEY_RE =
	/(?:^|_)(?:password|passwd|pwd|secret|token|apikey|api_key|encryptkey|encrypt_key|isc_password|authheader|authorization)(?:$|_)/i;

const PHONE_REDACT_RE =
	/(?:\+7|(?<!\d)8)[\s\-()]?\(?\d{3}\)?[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2}(?!\d)|\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3}[\s\-]?\d{2}[\s\-]?\d{2,3}(?!\d)/g;

const CONN_SECRET_REDACT_RE =
	/((?:password|passwd|pwd|secret|token|api[_-]?key)\s*[:=]\s*)[^\s;,]+/gi;

const URL_CRED_REDACT_RE = /([a-z][a-z0-9+.-]*:\/\/[^:\s/@]+:)([^@\s/]+)(@)/gi;

const HELP_TEXT = [
	"DENTE Migrate — автономная утилита безопасной выгрузки данных в пакет .dente-mig",
	"",
	"Команды:",
	"  --discover                      Найти локальные службы баз данных, файлы и папки снимков",
	"  --probe --connector <тип>       Проверить схему таблиц и связи в режиме только чтение",
	"  --extract --connector <тип> --out <путь.dente-mig>",
	"                                  Выгрузить таблицы в архив .dente-mig со сверкой SHA-256",
	"  --verify --file <путь.dente-mig>",
	"                                  Проверить целостность архива, пути записей и контрольные суммы",
	"  --help                          Показать эту справку",
	"",
	"Типы коннекторов (--connector): sqlite_ro, mssql_ro, firebird_ro, postgres_ro, mysql_ro",
	"",
	"Основные параметры:",
	"  --file <путь>                   Файл базы (SQLite / Firebird .fdb) или архив для --verify",
	"  --fbk <путь>                    Транспортная копия Firebird .fbk (через gbak во временную папку)",
	"  --host <адрес>                  Адрес сервера БД (для сетевых коннекторов)",
	"  --port <порт>                   Порт сервера БД",
	"  --database <имя>                Имя базы данных",
	"  --user <логин>                  Учётная запись с правом только на чтение",
	"  --server-instance <имя>         Экземпляр MS SQL (для mssql_ro)",
	"  --tables <t1,t2>                Список таблиц через запятую (по умолчанию — все)",
	"  --sql <запрос>                  Проверочный SELECT-запрос (строго только чтение; выгрузка для sqlite_ro)",
	"  --batch-size <1..250>           Размер пакета строк (по умолчанию 250, потолок 250)",
	"  --imaging-root <папка>          Необязательная папка снимков для подсчёта без загрузки пикселей",
	"  --timeout <мс>                  Ограничение времени поиска или подключения",
	"  --roots <d1,d2>                 Дополнительные папки поиска баз для --discover",
	"  --imaging-roots <d1,d2>         Дополнительные папки снимков для --discover",
	"  --lan <ip1,ip2>                 Локальные адреса сети клиники для --discover",
	"  --odata <url1,url2>             Адреса публикаций 1С для --discover",
	"  --encrypt                       Зашифровать .dente-mig (AES-256-GCM) ключом из DENTE_MIG_ENCRYPT_KEY",
	"  --decrypt                       Расшифровать .dente-mig при --verify ключом из DENTE_MIG_ENCRYPT_KEY",
	"  --idempotency-key <ключ>        Ключ повтора для безопасного повторного запуска --extract",
	"  --force                         Перезаписать существующий --out даже при совпадении отпечатка",
	"  --dry-run                       Проверить подключение и план без создания файлов",
	"  --json                          Вывести результат в машиночитаемом формате JSON (UTF-8)",
	"",
	"Переменные окружения для секретов (передача паролей в аргументах запрещена):",
	"  ISC_PASSWORD                    Пароль Firebird",
	"  DENTE_MIG_PASSWORD              Пароль MS SQL / PostgreSQL / MySQL",
	"  DENTE_MIG_ENCRYPT_KEY           Ключ шифрования .dente-mig (не короче 32 байт UTF-8)",
	"",
	"Коды выхода: 0 — выполнено, 1 — ошибка ввода/файла, 2 — неверный формат или защита, 3 — ошибка БД.",
].join("\n");

class CliError extends Error {
	constructor(exitCode, code, message) {
		super(message);
		this.name = "CliError";
		this.exitCode = exitCode;
		this.code = code;
	}
}

function collectKnownSecrets(env = process.env) {
	return [
		env.ISC_PASSWORD,
		env.DENTE_MIG_PASSWORD,
		env.PGPASSWORD,
		env.DENTE_PG_PASSWORD,
		env.DENTE_MIG_ENCRYPT_KEY,
	].filter((v) => typeof v === "string" && v.length >= 2);
}

function sanitizeDiagnostic(input, secrets = []) {
	let text = input instanceof Error ? input.message : String(input || "");
	for (const secret of secrets) {
		text = scrubSecret(text, secret);
	}
	text = text.replace(URL_CRED_REDACT_RE, "$1[скрыто]$3");
	text = text.replace(CONN_SECRET_REDACT_RE, "$1[скрыто]");
	text = text.replace(PHONE_REDACT_RE, "[телефон скрыт]");
	return text;
}

function writeUtf8(stream, text) {
	stream.write(Buffer.from(`${text}\n`, "utf8"));
}

function emitResult(opts, payload, textLines) {
	if (opts.json) {
		writeUtf8(process.stdout, JSON.stringify(payload));
		return;
	}
	for (const line of textLines) {
		writeUtf8(process.stdout, line);
	}
}

function emitError(opts, err, secrets) {
	const exitCode = err instanceof CliError ? err.exitCode : EXIT_DB_OR_CONFLICT;
	const code = err instanceof CliError ? err.code : "MIGRATION_ERROR";
	const safeMessage = sanitizeDiagnostic(err, secrets);
	if (opts && opts.json) {
		writeUtf8(
			process.stdout,
			JSON.stringify({ ok: false, exitCode, code, error: safeMessage }),
		);
	} else {
		writeUtf8(process.stderr, `Ошибка (${code}): ${safeMessage}`);
	}
	return exitCode;
}

function parseListArg(value) {
	if (typeof value !== "string" || !value.trim()) return [];
	return value
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean);
}

function parseCliArgs(argv) {
	const opts = {
		command: null,
		json: false,
		dryRun: false,
		encrypt: false,
		decrypt: false,
		force: false,
		batchSize: 250,
		tables: [],
		roots: [],
		imagingRoots: [],
		lanHosts: [],
		odataBaseUrls: [],
	};

	const setCommand = (cmd) => {
		if (opts.command && opts.command !== cmd) {
			throw new CliError(
				EXIT_INPUT,
				"CONFLICTING_COMMANDS",
				`Укажите одну команду за запуск вместо сочетания --${opts.command} и --${cmd}.`,
			);
		}
		opts.command = cmd;
	};

	const takeValue = (idx, flagName) => {
		const next = argv[idx + 1];
		if (typeof next !== "string" || !next.length || next.startsWith("--")) {
			throw new CliError(
				EXIT_INPUT,
				"MISSING_FLAG_VALUE",
				`Для параметра ${flagName} укажите значение.`,
			);
		}
		return next;
	};

	for (let i = 0; i < argv.length; i += 1) {
		const rawArg = String(argv[i]);
		const eqIdx = rawArg.indexOf("=");
		const flag = eqIdx > 0 ? rawArg.slice(0, eqIdx) : rawArg;
		const inlineValue = eqIdx > 0 ? rawArg.slice(eqIdx + 1) : null;

		if (FORBIDDEN_SECRET_FLAGS.has(flag.toLowerCase())) {
			throw new CliError(
				EXIT_FORMAT_OR_POLICY,
				"SECRET_FLAG_FORBIDDEN",
				`Передача секретов через параметр ${flag} запрещена. Используйте переменные окружения ISC_PASSWORD, DENTE_MIG_PASSWORD или DENTE_MIG_ENCRYPT_KEY.`,
			);
		}

		const consumeValue = () => {
			if (inlineValue !== null) return inlineValue;
			const val = takeValue(i, flag);
			i += 1;
			return val;
		};

		switch (flag) {
			case "--help":
			case "-h":
				setCommand("help");
				break;
			case "--discover":
				setCommand("discover");
				break;
			case "--probe":
				setCommand("probe");
				break;
			case "--extract":
				setCommand("extract");
				break;
			case "--verify":
				setCommand("verify");
				if (inlineValue !== null) {
					opts.filePath = inlineValue;
				} else if (argv[i + 1] && !String(argv[i + 1]).startsWith("-")) {
					opts.filePath = String(argv[i + 1]);
					i += 1;
				}
				break;
			case "--json":
				opts.json = true;
				break;
			case "--dry-run":
				opts.dryRun = true;
				break;
			case "--encrypt":
				opts.encrypt = true;
				break;
			case "--decrypt":
				opts.decrypt = true;
				break;
			case "--force":
				opts.force = true;
				break;
			case "--connector":
				opts.connectorKind = consumeValue().trim();
				break;
			case "--file":
				opts.filePath = consumeValue();
				break;
			case "--fbk":
				opts.fbkPath = consumeValue();
				break;
			case "--out":
				opts.outPath = consumeValue();
				break;
			case "--host":
				opts.host = consumeValue().trim();
				break;
			case "--port": {
				const rawPort = Number(consumeValue());
				if (!Number.isInteger(rawPort) || rawPort <= 0 || rawPort > 65535) {
					throw new CliError(EXIT_INPUT, "INVALID_PORT", "Порт должен быть целым числом от 1 до 65535.");
				}
				opts.port = rawPort;
				break;
			}
			case "--database":
				opts.database = consumeValue().trim();
				break;
			case "--user":
				opts.user = consumeValue().trim();
				break;
			case "--server-instance":
				opts.serverInstance = consumeValue().trim();
				break;
			case "--tables":
				opts.tables = parseListArg(consumeValue());
				break;
			case "--sql":
				opts.sql = consumeValue();
				break;
			case "--batch-size": {
				const rawBatch = Number(consumeValue());
				if (!Number.isFinite(rawBatch) || rawBatch <= 0) {
					throw new CliError(EXIT_INPUT, "INVALID_BATCH_SIZE", "Размер пакета должен быть положительным числом до 250.");
				}
				opts.batchSize = clampBatchSize(rawBatch);
				break;
			}
			case "--imaging-root":
				opts.imagingRoot = consumeValue();
				break;
			case "--timeout": {
				const rawTimeout = Number(consumeValue());
				if (!Number.isFinite(rawTimeout) || rawTimeout <= 0) {
					throw new CliError(EXIT_INPUT, "INVALID_TIMEOUT", "Таймаут должен быть положительным числом в миллисекундах.");
				}
				opts.timeoutMs = Math.floor(rawTimeout);
				break;
			}
			case "--roots":
				opts.roots = parseListArg(consumeValue());
				break;
			case "--imaging-roots":
				opts.imagingRoots = parseListArg(consumeValue());
				break;
			case "--lan":
				opts.lanHosts = parseListArg(consumeValue());
				break;
			case "--odata":
				opts.odataBaseUrls = parseListArg(consumeValue());
				break;
			case "--idempotency-key":
				opts.idempotencyKey = consumeValue().trim();
				break;
			default:
				throw new CliError(
					EXIT_INPUT,
					"UNKNOWN_ARGUMENT",
					`Неизвестный параметр ${flag}. Запустите --help, чтобы увидеть список команд.`,
				);
		}
	}

	if (!opts.command) {
		throw new CliError(
			EXIT_INPUT,
			"MISSING_COMMAND",
			"Не указана команда (--discover, --probe, --extract, --verify или --help).",
		);
	}
	return opts;
}

function resolveEnvEncryptionKey(env = process.env) {
	const raw = String(env.DENTE_MIG_ENCRYPT_KEY || "").trim();
	if (!raw || raw === PUBLIC_SAMPLE_KEY) {
		throw new CliError(
			EXIT_FORMAT_OR_POLICY,
			"ENCRYPTION_KEY_MISSING",
			"Задайте переменную окружения DENTE_MIG_ENCRYPT_KEY длиной не менее 32 байт UTF-8.",
		);
	}
	const keyBytes = Buffer.from(raw, "utf8");
	if (keyBytes.length < 32) {
		throw new CliError(
			EXIT_FORMAT_OR_POLICY,
			"ENCRYPTION_KEY_TOO_SHORT",
			"Ключ DENTE_MIG_ENCRYPT_KEY короче 32 байт — шифрование и расшифровка отклонены.",
		);
	}
	return keyBytes.length === 32 ? keyBytes : crypto.createHash("sha256").update(keyBytes).digest();
}

function resolveEnvDbPassword(connectorKind, env = process.env) {
	if (connectorKind === "firebird_ro") {
		return env.ISC_PASSWORD || env.DENTE_MIG_PASSWORD || "";
	}
	return env.DENTE_MIG_PASSWORD || env.PGPASSWORD || env.DENTE_PG_PASSWORD || "";
}

function validateReadOnlySqlOrThrow(sqlText) {
	if (!sqlText) return;
	try {
		assertReadOnlySql(sqlText);
	} catch (err) {
		throw new CliError(
			EXIT_FORMAT_OR_POLICY,
			"READ_ONLY_SQL_VIOLATION",
			err instanceof Error ? err.message : String(err),
		);
	}
}

async function computeFileSha256AndSize(filePath) {
	return await new Promise((resolve, reject) => {
		const hash = crypto.createHash("sha256");
		let byteSize = 0;
		const rs = fs.createReadStream(filePath, { highWaterMark: 64 * 1024 });
		rs.on("data", (chunk) => {
			hash.update(chunk);
			byteSize += chunk.length;
		});
		rs.on("error", reject);
		rs.on("end", () => resolve({ sha256: hash.digest("hex"), byteSize }));
	});
}

async function extractLastWatermarkAndRows(ndjsonPath, watermarkColumn) {
	let rowCount = 0;
	let lastWatermark = null;
	if (!watermarkColumn) {
		const rs = fs.createReadStream(ndjsonPath, { encoding: "utf8", highWaterMark: 64 * 1024 });
		const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
		for await (const line of rl) {
			if (line.trim()) rowCount += 1;
		}
		return { rowCount, watermarkValue: null };
	}

	const rs = fs.createReadStream(ndjsonPath, { encoding: "utf8", highWaterMark: 64 * 1024 });
	const rl = readline.createInterface({ input: rs, crlfDelay: Infinity });
	for await (const line of rl) {
		if (!line.trim()) continue;
		rowCount += 1;
		const parsed = JSON.parse(line);
		const candidate = parsed && typeof parsed === "object" ? parsed[watermarkColumn] : null;
		if (candidate !== null && candidate !== undefined && String(candidate).trim() !== "") {
			const valStr = String(candidate).trim();
			if (lastWatermark === null || valStr > lastWatermark) {
				lastWatermark = valStr;
			}
		}
	}
	return { rowCount, watermarkValue: lastWatermark };
}

function assertNoSecretsInManifestObject(value, pointer = "manifest") {
	if (!value || typeof value !== "object") return;
	if (Array.isArray(value)) {
		for (let i = 0; i < value.length; i += 1) {
			assertNoSecretsInManifestObject(value[i], `${pointer}[${i}]`);
		}
		return;
	}
	for (const [k, v] of Object.entries(value)) {
		if (FORBIDDEN_MANIFEST_KEY_RE.test(k)) {
			throw new CliError(
				EXIT_FORMAT_OR_POLICY,
				"MANIFEST_CONTAINS_SECRET_KEY",
				`В manifest.json обнаружено недопустимое поле секрета (${pointer}.${k}).`,
			);
		}
		assertNoSecretsInManifestObject(v, `${pointer}.${k}`);
	}
}

async function checkDiskSpaceWarning(targetDir) {
	if (typeof fs.promises.statfs !== "function") return null;
	try {
		const stats = await fs.promises.statfs(targetDir);
		const freeBytes = Number(stats.bavail) * Number(stats.bsize);
		if (Number.isFinite(freeBytes) && freeBytes < LOW_DISK_WARNING_BYTES) {
			const freeMb = Math.max(0, Math.floor(freeBytes / (1024 * 1024)));
			return `Мало свободного места на диске (${freeMb} МБ). Для больших выгрузок освободите место или укажите другой каталог.`;
		}
	} catch (err) {
		logger.debug("Free disk space check unavailable", {
			targetDir,
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
	return null;
}

async function streamEncryptedFile(plainPath, encPartPath, key) {
	const iv = crypto.randomBytes(GCM_IV_BYTES);
	const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
	const ws = fs.createWriteStream(encPartPath, { mode: 0o600 });
	const header = Buffer.concat([ENC_MAGIC, Buffer.from([ENC_VERSION]), iv]);
	ws.write(header);

	try {
		await pipeline(fs.createReadStream(plainPath, { highWaterMark: 64 * 1024 }), cipher, ws, {
			end: false,
		});
		const authTag = cipher.getAuthTag();
		await new Promise((resolve, reject) => {
			ws.once("error", reject);
			ws.end(authTag, (endErr) => (endErr ? reject(endErr) : resolve()));
		});
	} catch (err) {
		ws.destroy();
		throw err;
	}
}

async function isEncryptedArchiveFile(filePath) {
	const fh = await fs.promises.open(filePath, "r");
	try {
		const buf = Buffer.alloc(ENC_MAGIC.length);
		const { bytesRead } = await fh.read(buf, 0, ENC_MAGIC.length, 0);
		return bytesRead === ENC_MAGIC.length && buf.equals(ENC_MAGIC);
	} finally {
		await fh.close();
	}
}

async function streamDecryptArchiveToFile(encPath, outZipPath, key) {
	const stat = await fs.promises.lstat(encPath);
	if (stat.isSymbolicLink() || !stat.isFile()) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "SYMLINK_ARCHIVE_REJECTED", "Архив не должен быть символьной ссылкой.");
	}
	const minSize = ENC_HEADER_BYTES + GCM_TAG_BYTES;
	if (stat.size < minSize) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_TRUNCATED", "Зашифрованный архив повреждён или обрезан.");
	}

	const headerBuf = Buffer.alloc(ENC_HEADER_BYTES);
	const tagBuf = Buffer.alloc(GCM_TAG_BYTES);
	const fh = await fs.promises.open(encPath, "r");
	try {
		await fh.read(headerBuf, 0, ENC_HEADER_BYTES, 0);
		await fh.read(tagBuf, 0, GCM_TAG_BYTES, stat.size - GCM_TAG_BYTES);
	} finally {
		await fh.close();
	}

	if (!headerBuf.subarray(0, ENC_MAGIC.length).equals(ENC_MAGIC) || headerBuf[ENC_MAGIC.length] !== ENC_VERSION) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_BAD_HEADER", "Неверный заголовок зашифрованного архива.");
	}
	const iv = headerBuf.subarray(ENC_MAGIC.length + 1, ENC_HEADER_BYTES);
	const cipherEnd = stat.size - GCM_TAG_BYTES - 1;
	const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
	decipher.setAuthTag(tagBuf);

	const rs = fs.createReadStream(encPath, {
		start: ENC_HEADER_BYTES,
		end: cipherEnd,
		highWaterMark: 64 * 1024,
	});
	const ws = fs.createWriteStream(outZipPath, { mode: 0o600 });
	try {
		await pipeline(rs, decipher, ws);
	} catch (err) {
		ws.destroy();
		throw new CliError(
			EXIT_FORMAT_OR_POLICY,
			"ARCHIVE_DECRYPT_FAILED",
			"Не удалось расшифровать архив: неверный ключ DENTE_MIG_ENCRYPT_KEY или файл изменён.",
		);
	}
}

async function writeZipFromFiles(fileEntries, manifestObj, zipOutPath) {
	assertNoSecretsInManifestObject(manifestObj);
	const zipfile = new yazl.ZipFile();
	const ws = fs.createWriteStream(zipOutPath, { mode: 0o600 });

	const donePromise = pipeline(zipfile.outputStream, ws);
	const fixedDate = new Date("2026-01-01T00:00:00.000Z");

	const sortedEntries = [...fileEntries].sort((a, b) => a.entryName.localeCompare(b.entryName));
	for (const entry of sortedEntries) {
		zipfile.addFile(entry.localPath, entry.entryName, {
			mtime: fixedDate,
			compress: true,
		});
	}
	const manifestBuf = Buffer.from(`${JSON.stringify(manifestObj, null, 2)}\n`, "utf8");
	zipfile.addBuffer(manifestBuf, "manifest.json", { mtime: fixedDate, compress: true });
	zipfile.end();
	await donePromise;
}

function isSymlinkZipEntry(entry) {
	const mode = (Number(entry.externalFileAttributes || 0) >>> 16) & 0o170000;
	return mode === 0o120000;
}

async function verifyZipArchiveStreaming(zipPath, secrets) {
	const stat = await fs.promises.lstat(zipPath);
	if (stat.isSymbolicLink() || !stat.isFile()) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "SYMLINK_ARCHIVE_REJECTED", "Архив не должен быть символьной ссылкой.");
	}
	if (stat.size < 22) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_CORRUPT", "Файл архива пуст или обрезан.");
	}

	const tempGuardRoot = path.join(os.tmpdir(), "dente-mig-verify-root");
	const actualFiles = new Map();
	let manifestBuffer = null;
	let totalBytes = 0;

	await new Promise((resolve, reject) => {
		yauzl.open(zipPath, { lazyEntries: true, validateEntrySizes: true }, (openErr, zipfile) => {
			if (openErr || !zipfile) {
				reject(
					new CliError(
						EXIT_FORMAT_OR_POLICY,
						"ARCHIVE_CORRUPT",
						`Архив повреждён или имеет неподдерживаемый формат: ${sanitizeDiagnostic(openErr || "не удалось открыть ZIP", secrets)}`,
					),
				);
				return;
			}
			let finished = false;
			const finish = (err) => {
				if (finished) return;
				finished = true;
				try {
					zipfile.close();
				} catch (closeErr) {
					logger.debug("ZIP handle already closed", {
						error: closeErr instanceof Error ? closeErr.message : String(closeErr),
					});
				}
				if (err) reject(err);
				else resolve();
			};

			zipfile.on("error", (zipErr) => {
				const msg = zipErr instanceof Error ? zipErr.message : String(zipErr);
				if (/invalid relative path|absolute path/i.test(msg)) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "ZIP_SLIP_BLOCKED", "Архив отклонён: обнаружен небезопасный путь записи (Zip-Slip)."));
					return;
				}
				finish(new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_CORRUPT", `Архив повреждён: ${sanitizeDiagnostic(zipErr, secrets)}`));
			});
			zipfile.on("end", () => finish(null));
			zipfile.on("entry", (entry) => {
				if (finished) return;
				const entryName = String(entry.fileName || "");
				if (isSymlinkZipEntry(entry)) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "SYMLINK_ENTRY_BLOCKED", `Архив отклонён: запись «${entryName}» является символьной ссылкой.`));
					return;
				}
				const containment = validateEntryInsideRoot(tempGuardRoot, entryName);
				if (!containment.allowed) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "ZIP_SLIP_BLOCKED", `Архив отклонён: опасный путь «${entryName}» (${containment.reason}).`));
					return;
				}
				if (entryName.endsWith("/") || entryName.endsWith("\\")) {
					zipfile.readEntry();
					return;
				}
				if (isBlockedExecutableName(entryName)) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "EXECUTABLE_ENTRY_BLOCKED", `Архив отклонён: найден запрещённый исполняемый файл «${entryName}».`));
					return;
				}
				if (entry.uncompressedSize > MAX_VERIFY_ENTRY_BYTES || totalBytes + entry.uncompressedSize > MAX_VERIFY_TOTAL_BYTES) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_BOMB_LIMIT", "Архив отклонён: превышен безопасный лимит распакованного размера."));
					return;
				}
				if (entry.compressedSize >= 4096 && entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_BOMB_RATIO", "Архив отклонён: подозрительная степень сжатия записи."));
					return;
				}
				if (entry.compressedSize === 0 && entry.uncompressedSize > 64 * 1024) {
					finish(new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_BOMB_RATIO", "Архив отклонён: аномальный нулевой сжатый размер записи."));
					return;
				}

				const normalizedName = entryName.replace(/\\/g, "/");
				zipfile.openReadStream(entry, (streamErr, rs) => {
					if (streamErr || !rs) {
						finish(new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_CORRUPT", `Ошибка чтения записи «${normalizedName}».`));
						return;
					}
					const hash = crypto.createHash("sha256");
					const manifestChunks = normalizedName === "manifest.json" ? [] : null;
					let entryBytes = 0;

					rs.on("data", (chunk) => {
						entryBytes += chunk.length;
						totalBytes += chunk.length;
						if (entryBytes > MAX_VERIFY_ENTRY_BYTES || totalBytes > MAX_VERIFY_TOTAL_BYTES) {
							rs.destroy(new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_BOMB_LIMIT", "Архив отклонён: превышен безопасный лимит при чтении."));
							return;
						}
						if (manifestChunks) {
							if (entryBytes > MAX_MANIFEST_BYTES) {
								rs.destroy(new CliError(EXIT_FORMAT_OR_POLICY, "MANIFEST_TOO_LARGE", "Файл manifest.json превышает лимит 16 МБ."));
								return;
							}
							manifestChunks.push(chunk);
						}
						hash.update(chunk);
					});
					rs.on("error", (readErr) => {
						finish(
							readErr instanceof CliError
								? readErr
								: new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_CORRUPT", `Ошибка распаковки «${normalizedName}»: ${sanitizeDiagnostic(readErr, secrets)}`),
						);
					});
					rs.on("end", () => {
						if (manifestChunks) {
							manifestBuffer = Buffer.concat(manifestChunks);
						} else {
							actualFiles.set(normalizedName, {
								byteSize: entryBytes,
								sha256: hash.digest("hex"),
							});
						}
						zipfile.readEntry();
					});
				});
			});
			zipfile.readEntry();
		});
	});

	if (!manifestBuffer) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "MANIFEST_MISSING", "В архиве отсутствует файл manifest.json.");
	}
	let manifest;
	try {
		manifest = JSON.parse(manifestBuffer.toString("utf8"));
	} catch (parseErr) {
		logger.debug("Invalid manifest JSON in archive", {
			error: parseErr instanceof Error ? parseErr.message : String(parseErr),
		});
		throw new CliError(EXIT_FORMAT_OR_POLICY, "MANIFEST_INVALID_JSON", "Файл manifest.json повреждён (неверный JSON).");
	}
	if (!manifest || typeof manifest !== "object" || manifest.format !== FORMAT_VERSION) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "MANIFEST_UNSUPPORTED_FORMAT", "Неподдерживаемый формат manifest.json.");
	}
	assertNoSecretsInManifestObject(manifest);

	const listedTables = Array.isArray(manifest.tables) ? manifest.tables : [];
	const verifiedFiles = [];
	for (const tbl of listedTables) {
		const entryName = typeof tbl.entryName === "string" ? tbl.entryName.replace(/\\/g, "/") : "";
		const actual = actualFiles.get(entryName);
		if (!actual) {
			throw new CliError(EXIT_FORMAT_OR_POLICY, "MANIFEST_ENTRY_MISSING", `В архиве отсутствует файл «${entryName}», указанный в manifest.json.`);
		}
		if (actual.sha256 !== tbl.sha256) {
			throw new CliError(EXIT_FORMAT_OR_POLICY, "SHA256_MISMATCH", `Не совпала контрольная сумма SHA-256 для «${entryName}».`);
		}
		if (Number.isFinite(tbl.byteSize) && actual.byteSize !== tbl.byteSize) {
			throw new CliError(EXIT_FORMAT_OR_POLICY, "SIZE_MISMATCH", `Не совпал размер файла «${entryName}».`);
		}
		verifiedFiles.push({
			entryName,
			sourceKey: tbl.sourceKey || entryName,
			rowCount: Number(tbl.rowCount || 0),
			byteSize: actual.byteSize,
			sha256: actual.sha256,
			watermarkColumn: tbl.watermarkColumn || null,
			watermarkValue: tbl.watermarkValue || null,
		});
		actualFiles.delete(entryName);
	}
	if (actualFiles.size > 0) {
		const extras = [...actualFiles.keys()].join(", ");
		throw new CliError(EXIT_FORMAT_OR_POLICY, "UNLISTED_ARCHIVE_ENTRIES", `В архиве обнаружены лишние файлы вне manifest.json: ${extras}.`);
	}

	return { manifest, verifiedFiles, totalBytes };
}

async function runCustomSqliteQueryToNdjson(filePath, sqlText, outPath, batchSize, signal) {
	const { DatabaseSync } = require("node:sqlite");
	validateReadOnlySqlOrThrow(sqlText);
	const db = new DatabaseSync(filePath, { readOnly: true });
	const ws = fs.createWriteStream(outPath, { encoding: "utf8", mode: 0o600 });
	let rowCount = 0;
	try {
		const stmt = db.prepare(sqlText);
		const safeBatch = clampBatchSize(batchSize);
		let pending = [];
		for (const row of stmt.iterate()) {
			if (signal && signal.aborted) {
				const abortErr = new Error("Выгрузка отменена.");
				abortErr.name = "AbortError";
				throw abortErr;
			}
			pending.push(JSON.stringify(normalizeRowObject(row)));
			rowCount += 1;
			if (pending.length >= safeBatch) {
				const chunk = `${pending.join("\n")}\n`;
				pending = [];
				if (!ws.write(chunk)) {
					await new Promise((res, rej) => {
						ws.once("drain", res);
						ws.once("error", rej);
					});
				}
			}
		}
		if (pending.length > 0) {
			const chunk = `${pending.join("\n")}\n`;
			if (!ws.write(chunk)) {
				await new Promise((res, rej) => {
					ws.once("drain", res);
					ws.once("error", rej);
				});
			}
		}
	} finally {
		if (!ws.destroyed) {
			await new Promise((resolve, reject) => {
				ws.end(() => resolve());
				ws.once("error", reject);
			});
		}
		db.close();
	}
	return rowCount;
}

async function ensureReadableFile(filePath, labelRu) {
	if (!filePath || !String(filePath).trim()) {
		throw new CliError(EXIT_INPUT, "MISSING_FILE", `Не указан путь (${labelRu}).`);
	}
	const resolved = path.resolve(filePath);
	let st;
	try {
		st = await fs.promises.lstat(resolved);
	} catch (statErr) {
		logger.debug("Input file not accessible", {
			resolved,
			error: statErr instanceof Error ? statErr.message : String(statErr),
		});
		throw new CliError(EXIT_INPUT, "FILE_NOT_FOUND", `Файл не найден: ${resolved}`);
	}
	if (st.isSymbolicLink() || !st.isFile()) {
		throw new CliError(EXIT_FORMAT_OR_POLICY, "NOT_REGULAR_FILE", `Путь должен указывать на обычный файл, не на ссылку: ${resolved}`);
	}
	return resolved;
}

function registerCleanupHandlers(cleanupState) {
	const abortController = new AbortController();
	const onSignal = (sigName) => {
		abortController.abort(new Error(`Операция прервана (${sigName}).`));
		for (const file of cleanupState.files) {
			try {
				fs.rmSync(file, { force: true });
			} catch (rmErr) {
				if (!rmErr || rmErr.code !== "ENOENT") {
					logger.warn("Temp file cleanup failed on signal", {
						file,
						error: rmErr instanceof Error ? rmErr.message : String(rmErr),
					});
				}
			}
		}
		for (const dir of cleanupState.dirs) {
			try {
				fs.rmSync(dir, { recursive: true, force: true });
			} catch (rmErr) {
				if (!rmErr || rmErr.code !== "ENOENT") {
					logger.warn("Temp dir cleanup failed on signal", {
						dir,
						error: rmErr instanceof Error ? rmErr.message : String(rmErr),
					});
				}
			}
		}
		process.exit(130);
	};
	process.once("SIGINT", onSignal);
	process.once("SIGTERM", onSignal);
	return {
		abortController,
		detach() {
			process.off("SIGINT", onSignal);
			process.off("SIGTERM", onSignal);
		},
	};
}

async function cleanupTempPaths(cleanupState) {
	for (const file of cleanupState.files) {
		await fs.promises.rm(file, { force: true }).catch((rmErr) => {
			if (!rmErr || rmErr.code !== "ENOENT") {
				logger.warn("Temp file cleanup failed", {
					file,
					error: rmErr instanceof Error ? rmErr.message : String(rmErr),
				});
			}
		});
	}
	for (const dir of cleanupState.dirs) {
		await fs.promises.rm(dir, { recursive: true, force: true }).catch((rmErr) => {
			if (!rmErr || rmErr.code !== "ENOENT") {
				logger.warn("Temp dir cleanup failed", {
					dir,
					error: rmErr instanceof Error ? rmErr.message : String(rmErr),
				});
			}
		});
	}
}

async function handleDiscover(opts, secrets) {
	const res = await discoverLocalCrms({
		...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
		...(opts.roots.length > 0 ? { programRoots: opts.roots.map((dir) => ({ vendor: "unknown", titleRu: "Указанная папка", connectorKind: "file_bundle", dirs: [path.resolve(dir)] })) } : {}),
		...(opts.imagingRoots.length > 0 ? { imagingRoots: opts.imagingRoots.map((dir) => path.resolve(dir)) } : {}),
		...(opts.lanHosts.length > 0 ? { lanHosts: opts.lanHosts } : {}),
		...(opts.odataBaseUrls.length > 0 ? { odataBaseUrls: opts.odataBaseUrls } : {}),
	});

	const safeWarnings = (res.warnings || []).map((w) => sanitizeDiagnostic(w, secrets));
	const payload = {
		ok: true,
		command: "discover",
		platform: res.platform,
		elapsedMs: res.elapsedMs,
		timedOut: res.timedOut,
		hasLocalDb: res.hasLocalDb,
		hasGbak: res.hasGbak,
		dbFiles: res.dbFiles,
		imagingFolders: res.imagingFolders,
		items: res.items,
		suggestedNextStepRu: sanitizeDiagnostic(res.suggestedNextStepRu, secrets),
		platformHints: res.platformHints || [],
		warnings: safeWarnings,
	};
	const lines = [
		`Поиск завершён (${res.platform}, ${res.elapsedMs} мс). Найдено источников: ${res.items.length}, файлов баз: ${res.dbFiles.length}, папок снимков: ${res.imagingFolders.length}.`,
		payload.suggestedNextStepRu,
		...safeWarnings.map((w) => `Предупреждение: ${w}`),
	];
	emitResult(opts, payload, lines);
	return EXIT_OK;
}

async function handleProbe(opts, secrets) {
	if (!opts.connectorKind) {
		throw new CliError(EXIT_INPUT, "MISSING_CONNECTOR", "Для --probe укажите --connector <тип>.");
	}
	validateReadOnlySqlOrThrow(opts.sql);

	const password = resolveEnvDbPassword(opts.connectorKind);
	let resolvedFilePath;
	if (opts.filePath) {
		resolvedFilePath = await ensureReadableFile(opts.filePath, "--file");
	}
	const probeRes = await probeDatabaseConnection({
		connectorKind: opts.connectorKind,
		...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
		...(opts.host ? { host: opts.host } : {}),
		...(opts.port ? { port: opts.port } : {}),
		...(opts.database ? { database: opts.database } : {}),
		...(opts.user ? { user: opts.user } : {}),
		...(opts.serverInstance ? { serverInstance: opts.serverInstance } : {}),
		...(password ? { password } : {}),
		...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
	});

	if (!probeRes.ok) {
		throw new CliError(
			EXIT_DB_OR_CONFLICT,
			probeRes.missingDriver ? "MISSING_DRIVER" : "PROBE_FAILED",
			sanitizeDiagnostic(probeRes.error || "Не удалось подключиться к источнику данных.", secrets),
		);
	}

	const payload = {
		ok: true,
		command: "probe",
		connectorKind: probeRes.connectorKind,
		readOnlyVerified: true,
		vendorHint: probeRes.vendorHint || null,
		serverVersion: probeRes.serverVersion || null,
		tables: probeRes.tables || [],
		foreignKeys: probeRes.foreignKeys || [],
		warnings: (probeRes.warnings || []).map((w) => sanitizeDiagnostic(w, secrets)),
	};
	const lines = [
		`Проверка схемы (${payload.connectorKind}): таблиц — ${payload.tables.length}, связей — ${payload.foreignKeys.length}.`,
		...payload.tables.map((t) => `  - ${t.sourceKey}: ~${t.estimatedRows} строк`),
	];
	emitResult(opts, payload, lines);
	return EXIT_OK;
}

async function handleVerify(opts, secrets) {
	const archivePath = await ensureReadableFile(opts.filePath, "--verify / --file");
	const cleanupState = { dirs: [], files: [] };
	const guard = registerCleanupHandlers(cleanupState);
	try {
		const isEnc = await isEncryptedArchiveFile(archivePath);
		let zipToVerify = archivePath;
		if (isEnc || opts.decrypt) {
			if (!isEnc) {
				throw new CliError(EXIT_FORMAT_OR_POLICY, "ARCHIVE_NOT_ENCRYPTED", "Указан --decrypt, но файл не является зашифрованным пакетом .dente-mig.");
			}
			const key = resolveEnvEncryptionKey();
			const tempDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-verify-"));
			cleanupState.dirs.push(tempDir);
			zipToVerify = path.join(tempDir, "decrypted.zip");
			await streamDecryptArchiveToFile(archivePath, zipToVerify, key);
		}
		const verified = await verifyZipArchiveStreaming(zipToVerify, secrets);
		const payload = {
			ok: true,
			command: "verify",
			archivePath,
			encrypted: isEnc,
			format: verified.manifest.format,
			connectorKind: verified.manifest.connectorKind,
			vendorHint: verified.manifest.vendorHint || null,
			totalRows: verified.manifest.totalRows || 0,
			totalBytes: verified.totalBytes,
			filesVerified: verified.verifiedFiles.length,
			files: verified.verifiedFiles,
			watermarks: verified.verifiedFiles
				.filter((f) => f.watermarkColumn && f.watermarkValue)
				.map((f) => ({ sourceKey: f.sourceKey, column: f.watermarkColumn, value: f.watermarkValue })),
		};
		const lines = [
			`Архив проверен: ${archivePath} (${isEnc ? "зашифрован AES-256-GCM" : "открытый ZIP"}).`,
			`Файлов сверено по SHA-256: ${payload.filesVerified}, строк: ${payload.totalRows}.`,
		];
		emitResult(opts, payload, lines);
		return EXIT_OK;
	} finally {
		guard.detach();
		await cleanupTempPaths(cleanupState);
	}
}

function computeSourceFingerprint({ connectorKind, resolvedFilePath, host, port, database, tables, sqlText, imagingRoot }) {
	const hash = crypto.createHash("sha256");
	hash.update(
		JSON.stringify({
			connectorKind,
			filePath: resolvedFilePath ? path.basename(resolvedFilePath) : null,
			host: host || null,
			port: port || null,
			database: database || null,
			tables: [...tables].sort(),
			sqlSha256: sqlText ? crypto.createHash("sha256").update(sqlText, "utf8").digest("hex") : null,
			imagingRoot: imagingRoot ? path.basename(imagingRoot) : null,
		}),
		"utf8",
	);
	return hash.digest("hex");
}

async function handleExtract(opts, secrets) {
	if (!opts.connectorKind) {
		throw new CliError(EXIT_INPUT, "MISSING_CONNECTOR", "Для --extract укажите --connector <тип>.");
	}
	if (!opts.outPath) {
		throw new CliError(EXIT_INPUT, "MISSING_OUT", "Для --extract укажите --out <путь.dente-mig>.");
	}
	validateReadOnlySqlOrThrow(opts.sql);

	const encryptionKey = opts.encrypt ? resolveEnvEncryptionKey() : null;
	const password = resolveEnvDbPassword(opts.connectorKind);
	const resolvedFilePath = opts.filePath ? await ensureReadableFile(opts.filePath, "--file") : undefined;
	const resolvedFbkPath = opts.fbkPath ? await ensureReadableFile(opts.fbkPath, "--fbk") : undefined;
	const outPath = path.resolve(opts.outPath);
	const outDir = path.dirname(outPath);

	if (opts.sql && opts.connectorKind !== "sqlite_ro") {
		throw new CliError(
			EXIT_INPUT,
			"SQL_MODE_UNSUPPORTED",
			"Произвольный проверочный SELECT (--sql) для выгрузки сейчас поддерживается для sqlite_ro. Для остальных СУБД укажите --tables.",
		);
	}

	const probeRes = await probeDatabaseConnection({
		connectorKind: opts.connectorKind,
		...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
		...(opts.host ? { host: opts.host } : {}),
		...(opts.port ? { port: opts.port } : {}),
		...(opts.database ? { database: opts.database } : {}),
		...(opts.user ? { user: opts.user } : {}),
		...(opts.serverInstance ? { serverInstance: opts.serverInstance } : {}),
		...(password ? { password } : {}),
		...(opts.timeoutMs ? { timeoutMs: opts.timeoutMs } : {}),
	});
	if (!probeRes.ok) {
		throw new CliError(
			EXIT_DB_OR_CONFLICT,
			probeRes.missingDriver ? "MISSING_DRIVER" : "PROBE_FAILED",
			sanitizeDiagnostic(probeRes.error || "Не удалось подключиться к источнику данных.", secrets),
		);
	}

	const allTableMap = new Map((probeRes.tables || []).map((t) => [t.sourceKey, t]));
	const selectedTables = opts.sql
		? []
		: opts.tables.length > 0
			? opts.tables
			: [...allTableMap.keys()];

	if (!opts.sql && opts.tables.length > 0) {
		const missingTables = selectedTables.filter((tbl) => !allTableMap.has(tbl));
		if (missingTables.length > 0) {
			throw new CliError(
				EXIT_DB_OR_CONFLICT,
				"TABLE_NOT_FOUND",
				`Указанные таблицы не найдены в источнике: ${missingTables.join(", ")}.`,
			);
		}
	}

	const diskWarning = await checkDiskSpaceWarning(fs.existsSync(outDir) ? outDir : os.tmpdir());
	const sourceFingerprint = computeSourceFingerprint({
		connectorKind: opts.connectorKind,
		resolvedFilePath,
		host: opts.host,
		port: opts.port,
		database: opts.database,
		tables: selectedTables,
		sqlText: opts.sql || null,
		imagingRoot: opts.imagingRoot || null,
	});

	if (opts.dryRun) {
		const estimatedRows = opts.sql
			? null
			: selectedTables.reduce((sum, key) => sum + Number(allTableMap.get(key)?.estimatedRows || 0), 0);
		const payload = {
			ok: true,
			command: "extract",
			dryRun: true,
			writtenBytes: 0,
			filesCreated: 0,
			outPath,
			connectorKind: opts.connectorKind,
			vendorHint: probeRes.vendorHint || null,
			encrypted: Boolean(opts.encrypt),
			batchSize: clampBatchSize(opts.batchSize),
			tables: opts.sql ? ["custom_query"] : selectedTables,
			estimatedRows,
			sourceFingerprint,
			...(diskWarning ? { warning: diskWarning } : {}),
		};
		const lines = [
			`Пробный запуск (--dry-run): файлы не создавались.`,
			`Источник: ${payload.connectorKind}, таблиц к выгрузке: ${payload.tables.length}, пакет: ${payload.batchSize} строк.`,
			...(diskWarning ? [`Предупреждение: ${diskWarning}`] : []),
		];
		emitResult(opts, payload, lines);
		return EXIT_OK;
	}

	if (!opts.force && fs.existsSync(outPath)) {
		try {
			const existingIsEnc = await isEncryptedArchiveFile(outPath);
			let tempCheckDir = null;
			try {
				let zipToCheck = outPath;
				if (existingIsEnc && encryptionKey) {
					tempCheckDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-idem-"));
					zipToCheck = path.join(tempCheckDir, "check.zip");
					await streamDecryptArchiveToFile(outPath, zipToCheck, encryptionKey);
				}
				if (!existingIsEnc || encryptionKey) {
					const existing = await verifyZipArchiveStreaming(zipToCheck, secrets);
					const sameFingerprint = existing.manifest.sourceFingerprint === sourceFingerprint;
					const sameKey = !opts.idempotencyKey || existing.manifest.idempotencyKey === opts.idempotencyKey;
					if (sameFingerprint && sameKey) {
						const stat = await fs.promises.stat(outPath);
						const payload = {
							ok: true,
							command: "extract",
							idempotentSkipped: true,
							outPath,
							encrypted: existingIsEnc,
							byteSize: stat.size,
							totalRows: existing.manifest.totalRows || 0,
							filesCount: existing.verifiedFiles.length,
							sourceFingerprint,
						};
						emitResult(opts, payload, [
							`Пакет уже создан ранее для этого же источника: ${outPath} (повтор пропущен, дублей нет).`,
						]);
						return EXIT_OK;
					}
				}
			} finally {
				if (tempCheckDir) {
					await fs.promises.rm(tempCheckDir, { recursive: true, force: true }).catch((rmErr) => {
						if (!rmErr || rmErr.code !== "ENOENT") {
							logger.warn("Idempotency temp dir cleanup failed", {
								tempCheckDir,
								error: rmErr instanceof Error ? rmErr.message : String(rmErr),
							});
						}
					});
				}
			}
		} catch (reuseErr) {
			// If existing file is stale/corrupt, proceed to replace atomically via .part -> rename
			logger.debug("Existing archive could not be reused; rebuilding atomically", {
				outPath,
				error: sanitizeDiagnostic(reuseErr, secrets),
			});
		}
	}

	await fs.promises.mkdir(outDir, { recursive: true });
	const cleanupState = { dirs: [], files: [] };
	const guard = registerCleanupHandlers(cleanupState);
	const outPartPath = `${outPath}.part`;
	cleanupState.files.push(outPartPath);

	try {
		const tempWorkDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "dente-mig-work-"));
		cleanupState.dirs.push(tempWorkDir);

		const fileEntries = [];
		const manifestTables = [];
		let totalRows = 0;

		if (opts.sql) {
			if (!resolvedFilePath) {
				throw new CliError(EXIT_INPUT, "MISSING_FILE", "Для --sql укажите файл базы (--file).");
			}
			const queryOut = path.join(tempWorkDir, "custom_query.ndjson");
			await runCustomSqliteQueryToNdjson(
				resolvedFilePath,
				opts.sql,
				queryOut,
				opts.batchSize,
				guard.abortController.signal,
			);
			const { sha256, byteSize } = await computeFileSha256AndSize(queryOut);
			const { rowCount } = await extractLastWatermarkAndRows(queryOut, null);
			fileEntries.push({ localPath: queryOut, entryName: "data/custom_query.ndjson" });
			manifestTables.push({
				sourceKey: "custom_query",
				entryName: "data/custom_query.ndjson",
				rowCount,
				byteSize,
				sha256,
				watermarkColumn: null,
				watermarkValue: null,
			});
			totalRows += rowCount;
		} else {
			const extractRes = await extractToLocalNdjson({
				outputDir: tempWorkDir,
				connectorKind: opts.connectorKind,
				...(resolvedFilePath ? { filePath: resolvedFilePath } : {}),
				...(resolvedFbkPath ? { fbkPath: resolvedFbkPath } : {}),
				...(opts.host ? { host: opts.host } : {}),
				...(opts.port ? { port: opts.port } : {}),
				...(opts.database ? { database: opts.database } : {}),
				...(opts.user ? { user: opts.user } : {}),
				...(opts.serverInstance ? { serverInstance: opts.serverInstance } : {}),
				...(password ? { password } : {}),
				tables: selectedTables,
				batchSize: opts.batchSize,
				signal: guard.abortController.signal,
			});
			if (!extractRes.ok) {
				throw new CliError(
					EXIT_DB_OR_CONFLICT,
					extractRes.aborted ? "ABORTED" : "EXTRACT_FAILED",
					sanitizeDiagnostic(extractRes.error || "Не удалось выгрузить таблицы.", secrets),
				);
			}

			for (const fileInfo of extractRes.files) {
				const tableMeta = allTableMap.get(fileInfo.sourceKey);
				const watermarkColumn = tableMeta ? tableMeta.watermarkColumn || null : null;
				const { sha256, byteSize } = await computeFileSha256AndSize(fileInfo.ndjsonPath);
				const { rowCount, watermarkValue } = await extractLastWatermarkAndRows(fileInfo.ndjsonPath, watermarkColumn);
				const entryName = `data/${path.basename(fileInfo.ndjsonPath)}`;
				fileEntries.push({ localPath: fileInfo.ndjsonPath, entryName });
				manifestTables.push({
					sourceKey: fileInfo.sourceKey,
					entryName,
					rowCount,
					byteSize,
					sha256,
					watermarkColumn,
					watermarkValue,
				});
				totalRows += rowCount;
			}
		}

		let imagingSummary = null;
		if (opts.imagingRoot) {
			const resolvedImagingRoot = path.resolve(opts.imagingRoot);
			const scanRes = await scanImagingRoot({ rootDir: resolvedImagingRoot });
			if (scanRes.ok) {
				imagingSummary = {
					studiesCount: Array.isArray(scanRes.studies) ? scanRes.studies.length : 0,
					filesCount: Array.isArray(scanRes.files) ? scanRes.files.length : 0,
					totalBytes: Number(scanRes.totalBytes || 0),
					truncated: Boolean(scanRes.truncated),
				};
			}
		}

		const manifestObj = {
			format: FORMAT_VERSION,
			createdAt: new Date().toISOString(),
			connectorKind: opts.connectorKind,
			vendorHint: probeRes.vendorHint || null,
			batchSize: clampBatchSize(opts.batchSize),
			encrypted: Boolean(opts.encrypt),
			sourceFingerprint,
			...(opts.idempotencyKey ? { idempotencyKey: opts.idempotencyKey } : {}),
			outboundNetworkCalls: 0,
			totalRows,
			tables: manifestTables.sort((a, b) => a.entryName.localeCompare(b.entryName)),
			...(imagingSummary ? { imagingSummary } : {}),
		};
		assertNoSecretsInManifestObject(manifestObj);

	const finalFileEntries = fileEntries;
	const finalManifestTables = manifestTables;
	if (!opts.sql && selectedTables.length > 0 && finalManifestTables.length !== selectedTables.length) {
		throw new CliError(
			EXIT_DB_OR_CONFLICT,
			"INCOMPLETE_EXTRACT",
			`Выгружено ${finalManifestTables.length} из ${selectedTables.length} запрошенных таблиц.`,
		);
	}
		const plainZipPath = encryptionKey ? path.join(tempWorkDir, "bundle.plain.zip") : outPartPath;
		await writeZipFromFiles(finalFileEntries, manifestObj, plainZipPath);
		if (encryptionKey) {
			await streamEncryptedFile(plainZipPath, outPartPath, encryptionKey);
		}

		const fh = await fs.promises.open(outPartPath, "r+");
		try {
			await fh.sync();
		} finally {
			await fh.close();
		}
		await fs.promises.rename(outPartPath, outPath);
		const finalIdx = cleanupState.files.indexOf(outPartPath);
		if (finalIdx >= 0) cleanupState.files.splice(finalIdx, 1);

		const finalStat = await fs.promises.stat(outPath);
		const payload = {
			ok: true,
			command: "extract",
			idempotentSkipped: false,
			outPath,
			encrypted: Boolean(opts.encrypt),
			format: FORMAT_VERSION,
			connectorKind: opts.connectorKind,
			vendorHint: probeRes.vendorHint || null,
			batchSize: clampBatchSize(opts.batchSize),
			byteSize: finalStat.size,
			totalRows,
			tablesCount: manifestTables.length,
			sourceFingerprint,
			watermarks: manifestTables
				.filter((t) => t.watermarkColumn && t.watermarkValue)
				.map((t) => ({ sourceKey: t.sourceKey, column: t.watermarkColumn, value: t.watermarkValue })),
			...(imagingSummary ? { imagingSummary } : {}),
			...(diskWarning ? { warning: diskWarning } : {}),
		};
		const lines = [
			`Выгрузка завершена: ${outPath} (${payload.byteSize} байт, ${payload.encrypted ? "AES-256-GCM" : "ZIP"}).`,
			`Таблиц: ${payload.tablesCount}, строк: ${payload.totalRows}, пакет: ${payload.batchSize} строк.`,
			...(diskWarning ? [`Предупреждение: ${diskWarning}`] : []),
		];
		emitResult(opts, payload, lines);
		return EXIT_OK;
	} finally {
		guard.detach();
		await cleanupTempPaths(cleanupState);
	}
}

async function main() {
	const rawArgs = process.argv.slice(2);
	const secrets = collectKnownSecrets(process.env);
	let opts = { json: rawArgs.includes("--json") };
	try {
		opts = parseCliArgs(rawArgs);
		if (opts.command === "help") {
			writeUtf8(process.stdout, HELP_TEXT);
			return EXIT_OK;
		}
		if (opts.command === "discover") {
			return await handleDiscover(opts, secrets);
		}
		if (opts.command === "probe") {
			return await handleProbe(opts, secrets);
		}
		if (opts.command === "verify") {
			return await handleVerify(opts, secrets);
		}
		if (opts.command === "extract") {
			return await handleExtract(opts, secrets);
		}
		throw new CliError(EXIT_INPUT, "UNKNOWN_COMMAND", "Неподдерживаемая команда.");
	} catch (err) {
		return emitError(opts, err, secrets);
	}
}

module.exports = {
	CliError,
	parseCliArgs,
	sanitizeDiagnostic,
	computeSourceFingerprint,
	verifyZipArchiveStreaming,
	main,
};

if (require.main === module) {
	main().then((code) => {
		process.exitCode = code;
	});
}
