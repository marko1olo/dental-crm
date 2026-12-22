import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Transform, type TransformCallback } from "node:stream";
import { pipeline } from "node:stream/promises";
import { StringDecoder } from "node:string_decoder";
import { BoundedStringSet } from "../../lib/boundedTtlMap.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	type BackupResult,
	backupsDirectory,
	CLUSTER_BACKUP_MAGIC,
	ENCRYPTION_ALGORITHM,
	GCM_AUTH_TAG_LENGTH,
	IV_LENGTH,
	pruneOldBackups,
	removePartialFile,
	resolveEncryptionKey,
} from "./backupCryptoUtils.js";

const logger = createApiLogger("backupWorker");

const COPY_HEADER_PATTERN = /^COPY\s+(\S+)\s*\([^)]*\)\s+FROM\s+stdin;\s*$/;
const COPY_TERMINATOR = "\\.";
const DUMP_COMPLETION_MARKER = "PostgreSQL database dump complete";

export interface DumpContentStats {
	copyBlocks: number;
	dataRows: number;
	populatedTables: number;
	unterminatedCopy: boolean;
	complete: boolean;
}

class DumpContentInspector extends Transform {
	private readonly decoder = new StringDecoder("utf8");
	private readonly populated = new BoundedStringSet(2000);
	private carry = "";
	private insideCopy = false;
	private currentTable = "";
	private copyBlocks = 0;
	private dataRows = 0;
	private complete = false;

	override _transform(
		chunk: Buffer,
		_encoding: BufferEncoding,
		done: TransformCallback,
	): void {
		this.consume(this.decoder.write(chunk));
		done(null, chunk);
	}

	override _flush(done: TransformCallback): void {
		this.consume(this.decoder.end());
		if (this.carry.length > 0) {
			this.inspectLine(this.carry);
			this.carry = "";
		}
		done();
	}

	private consume(text: string): void {
		if (text.length === 0) return;
		const buffered = this.carry + text;
		const lines = buffered.split("\n");
		this.carry = lines.pop() ?? "";
		for (const line of lines) this.inspectLine(line);
	}

	private inspectLine(rawLine: string): void {
		const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
		if (this.insideCopy) {
			if (line === COPY_TERMINATOR) {
				this.insideCopy = false;
				this.currentTable = "";
				return;
			}
			this.dataRows += 1;
			if (this.currentTable) this.populated.add(this.currentTable);
			return;
		}
		const copyHeader = COPY_HEADER_PATTERN.exec(line);
		if (copyHeader) {
			this.insideCopy = true;
			this.currentTable = copyHeader[1] ?? "";
			this.copyBlocks += 1;
			return;
		}
		if (line.includes(DUMP_COMPLETION_MARKER)) this.complete = true;
	}

	stats(): DumpContentStats {
		return {
			copyBlocks: this.copyBlocks,
			dataRows: this.dataRows,
			populatedTables: this.populated.size,
			unterminatedCopy: this.insideCopy,
			complete: this.complete,
		};
	}
}

function positiveIntFromEnv(name: string, fallback: number): number {
	const parsed = Number(process.env[name] ?? fallback);
	return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : fallback;
}

function rejectHollowBackup(
	stats: DumpContentStats,
	sizeBytes: number,
): string | null {
	if (sizeBytes <= CLUSTER_BACKUP_MAGIC.length + IV_LENGTH + GCM_AUTH_TAG_LENGTH) {
		return "копия состоит из одного заголовка шифрования: pg_dump не отдал ни байта.";
	}
	if (stats.unterminatedCopy) {
		return `копия оборвана внутри секции COPY (секций ${stats.copyBlocks}, строк данных ${stats.dataRows}): восстановить её нельзя.`;
	}
	if (!stats.complete) {
		return `в копии нет завершающего маркера pg_dump ("${DUMP_COMPLETION_MARKER}"): выгрузка оборвана на ${stats.dataRows} строках данных.`;
	}
	const minRows = positiveIntFromEnv("DENTE_BACKUP_MIN_DATA_ROWS", 1);
	if (stats.dataRows < minRows) {
		return `в копии ${stats.dataRows} строк данных при минимуме ${minRows}: это схема без данных, а не копия. Частая причина — роль подключения не может обойти RLS (нужен атрибут BYPASSRLS).`;
	}
	const minTables = positiveIntFromEnv("DENTE_BACKUP_MIN_POPULATED_TABLES", 1);
	if (stats.populatedTables < minTables) {
		return `строки данных нашлись только в ${stats.populatedTables} таблицах при минимуме ${minTables}: остальные таблицы выгружены пустыми.`;
	}
	return null;
}

function backupDatabaseUrl(): string {
	return (
		process.env.BACKUP_DATABASE_URL?.trim() || process.env.DATABASE_URL || ""
	);
}

function pgDumpMajorVersion(binary: string): number | null {
	const probe = spawnSync(binary, ["--version"], { encoding: "utf8" });
	if (probe.error || probe.status !== 0) return null;
	const match = /(\d+)(?:\.\d+)*\s*$/.exec(String(probe.stdout).trim());
	return match ? Number(match[1]) : null;
}

function resolvePgDump(
	minMajor: number | null,
): { binary: string; major: number } | { error: string } {
	const configured = process.env.PG_DUMP_PATH?.trim();
	if (configured && !fs.existsSync(configured)) {
		return {
			error: `PG_DUMP_PATH указывает на несуществующий файл (${configured}). Раньше это значение молча игнорировалось и подставлялся другой бинарь.`,
		};
	}
	const toolsPortable = path.resolve(
		process.cwd(),
		"../../.tools/pgsql/bin/pg_dump.exe",
	);
	const oldPortable = path.resolve(
		process.cwd(),
		"../../.postgres/bin/pg_dump.exe",
	);
	if (configured) {
		const major = pgDumpMajorVersion(configured);
		if (major === null) {
			return {
				error: `pg_dump из PG_DUMP_PATH не запускается (${configured}).`,
			};
		}
		if (minMajor !== null && major < minMajor) {
			return {
				error: `pg_dump из PG_DUMP_PATH версии ${major} МЛАДШЕ сервера ${minMajor} (${configured}). pg_dump отказывается выгружать сервер новее себя, поэтому копии не создаются вообще. Укажите бинарь версии ${minMajor} или новее.`,
			};
		}
		return { binary: configured, major };
	}

	const candidates = [
		fs.existsSync(toolsPortable) ? toolsPortable : null,
		fs.existsSync(oldPortable) ? oldPortable : null,
		"pg_dump",
	].filter((value): value is string => Boolean(value));

	const rejected: string[] = [];
	for (const candidate of candidates) {
		const major = pgDumpMajorVersion(candidate);
		if (major === null) {
			rejected.push(`${candidate}: не запускается`);
			continue;
		}
		if (minMajor !== null && major < minMajor) {
			rejected.push(`${candidate}: версия ${major}, требуется ${minMajor}+`);
			continue;
		}
		return { binary: candidate, major };
	}
	const versionClause =
		minMajor !== null ? ` версии ${minMajor}+` : " (работоспособный)";
	return {
		error: `Не найден pg_dump${versionClause}. Проверено: ${rejected.join("; ")}. Укажите путь в PG_DUMP_PATH.`,
	};
}

async function serverMajorVersion(): Promise<number | null> {
	try {
		const { pool } = await import("../../db/client.js");
		const result = await pool.query<{ v: string }>(
			"SELECT current_setting('server_version_num') AS v",
		);
		const numeric = Number(result.rows[0]?.v);
		return Number.isFinite(numeric) && numeric > 0
			? Math.floor(numeric / 10000)
			: null;
	} catch (error) {
		logger.warn(
			{ err: safeLogError(error) },
			"Не удалось узнать версию сервера, проверка версии pg_dump пропущена",
		);
		return null;
	}
}

export const MAX_PG_DUMP_STDERR_BYTES = 4096;

export function appendCappedStderr(
	chunks: string[],
	currentBytes: number,
	data: Buffer | string,
	maxBytes = MAX_PG_DUMP_STDERR_BYTES,
): number {
	if (currentBytes >= maxBytes) return currentBytes;
	const buf = Buffer.isBuffer(data) ? data : Buffer.from(data, "utf8");
	const remaining = maxBytes - currentBytes;
	const slice = buf.length > remaining ? buf.subarray(0, remaining) : buf;
	chunks.push(slice.toString("utf8"));
	return currentBytes + slice.length;
}

export interface PgDumpSpawnConfig {
	readonly args: string[];
	readonly env: NodeJS.ProcessEnv;
}

export function buildPgDumpSpawnConfig(
	rawDatabaseUrl: string = backupDatabaseUrl(),
	baseEnv: NodeJS.ProcessEnv = process.env,
): PgDumpSpawnConfig {
	const baseArgs = ["--clean", "--if-exists", "--no-owner", "--no-acl"];
	const env: NodeJS.ProcessEnv = { ...baseEnv };
	const trimmed = rawDatabaseUrl.trim();
	if (trimmed) {
		try {
			const parsed = new URL(trimmed);
			if (parsed.password) {
				env.PGPASSWORD = decodeURIComponent(parsed.password);
				parsed.password = "";
			}
			const args: string[] = [];
			const socketHost = parsed.searchParams.get("host");
			if (socketHost) {
				args.push("-h", socketHost);
			} else if (parsed.hostname) {
				args.push("-h", parsed.hostname);
			}
			if (parsed.port) args.push("-p", parsed.port);
			if (parsed.username) args.push("-U", decodeURIComponent(parsed.username));
			const dbName = parsed.pathname.replace(/^\/+/, "");
			if (dbName) args.push("-d", decodeURIComponent(dbName));
			const sslMode = parsed.searchParams.get("sslmode");
			if (sslMode) env.PGSSLMODE = sslMode;
			const sslRootCert = parsed.searchParams.get("sslrootcert");
			if (sslRootCert) env.PGSSLROOTCERT = sslRootCert;
			const sslCert = parsed.searchParams.get("sslcert");
			if (sslCert) env.PGSSLCERT = sslCert;
			const sslKey = parsed.searchParams.get("sslkey");
			if (sslKey) env.PGSSLKEY = sslKey;
			const appName = parsed.searchParams.get("application_name");
			if (appName) env.PGAPPNAME = appName;
			return { args: [...args, ...baseArgs], env };
		} catch (urlErr) {
			logger.debug(
				{ err: safeLogError(urlErr) },
				"BACKUP_DATABASE_URL is not a standard URL; stripping password from libpq conninfo into PGPASSWORD",
			);
			let extractedPassword: string | undefined;
			const sanitizedConninfo = trimmed.replace(
				/\bpassword\s*=\s*(?:'([^']*)'|(\S+))/i,
				(_match, quoted: string | undefined, bare: string | undefined) => {
					extractedPassword = quoted ?? bare ?? "";
					return "";
				},
			).replace(/\s+/g, " ").trim();
			if (extractedPassword) {
				env.PGPASSWORD = extractedPassword;
			}
			return { args: ["--dbname", sanitizedConninfo, ...baseArgs], env };
		}
	}
	return {
		args: [
			"-U",
			baseEnv.POSTGRES_USER || "dental",
			"-d",
			baseEnv.POSTGRES_DB || "dental_crm",
			...baseArgs,
		],
		env,
	};
}

function diagnoseRlsFailure(stderrText: string): string | null {
	if (!/row-level security policy/i.test(stderrText)) return null;
	const table = /policy for table "([^"]+)"/i.exec(stderrText)?.[1];
	const where = table ? ` (оборвалось на таблице "${table}")` : "";
	return (
		`pg_dump остановлен политиками RLS${where}. ` +
		`Роль подключения не имеет атрибута BYPASSRLS, а таблицы защищены ` +
		`FORCE ROW LEVEL SECURITY, поэтому владелец таблиц тоже подчиняется политикам. ` +
		`Копия НЕПОЛНАЯ и удалена. Заведите отдельную роль только для копий и укажите её в BACKUP_DATABASE_URL: ` +
		`CREATE ROLE dente_backup LOGIN BYPASSRLS PASSWORD '...'; GRANT pg_read_all_data TO dente_backup;`
	);
}

export async function createEncryptedBackup(): Promise<BackupResult> {
	const keyResult = resolveEncryptionKey();
	if ("error" in keyResult) {
		logger.error(
			{ err: keyResult.error },
			"CLINIC_ENCRYPTION_KEY invalid or missing",
		);
		return { success: false, error: keyResult.error };
	}

	let filePath = "";
	let partPath = "";
	try {
		const backupsDir = backupsDirectory();
		await fsp.mkdir(backupsDir, { recursive: true });

		const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
		filePath = path.join(backupsDir, `dente_crm_backup_${timestamp}.sql.enc`);
		partPath = `${filePath}.part`;

		const serverMajor = await serverMajorVersion();
		const dumpTool = resolvePgDump(serverMajor);
		if ("error" in dumpTool) {
			logger.error(
				{ err: dumpTool.error },
				"Копия НЕ создана: pg_dump resolution error",
			);
			return { success: false, error: dumpTool.error };
		}

		if (serverMajor !== null && dumpTool.major < serverMajor) {
			const error =
				`pg_dump версии ${dumpTool.major} МЛАДШЕ сервера ${serverMajor} (${dumpTool.binary}). ` +
				`pg_dump отказывается выгружать сервер новее себя, поэтому копии не создаются вообще. ` +
				`Задайте PG_DUMP_PATH на бинарь версии ${serverMajor} или новее.`;
			logger.error(
				{ err: error, serverMajor, dumpMajor: dumpTool.major },
				"pg_dump version mismatch",
			);
			return { success: false, error };
		}

		const iv = crypto.randomBytes(IV_LENGTH);
		const cipher = crypto.createCipheriv(
			ENCRYPTION_ALGORITHM,
			keyResult.key,
			iv,
		);
		const partWriteStream = fs.createWriteStream(partPath, {
			flags: "w",
			mode: 0o600,
		});
		partWriteStream.write(CLUSTER_BACKUP_MAGIC);
		partWriteStream.write(iv);

		const spawnConfig = buildPgDumpSpawnConfig();
		const pgDump = spawn(dumpTool.binary, spawnConfig.args, {
			env: spawnConfig.env,
		});

		const inspector = new DumpContentInspector();
		const stderrChunks: string[] = [];
		let stderrBytes = 0;
		pgDump.stderr.on("data", (data) => {
			const text = String(data);
			stderrBytes = appendCappedStderr(stderrChunks, stderrBytes, text);
			logger.warn({ stderr: text.trim().slice(0, 512) }, "pg_dump stderr stream warning");
		});

		const closePromise = new Promise<{
			spawnError?: Error;
			exitCode: number | null;
		}>((resolve) => {
			let settled = false;
			pgDump.once("error", (error) => {
				if (settled) return;
				settled = true;
				resolve({
					spawnError: error instanceof Error ? error : new Error(String(error)),
					exitCode: null,
				});
			});
			pgDump.once("close", (code) => {
				if (settled) return;
				settled = true;
				resolve({ exitCode: code });
			});
		});

		let pipelineError: unknown = null;
		try {
			await pipeline(pgDump.stdout, inspector, cipher, partWriteStream);
		} catch (pipeErr) {
			pipelineError = pipeErr;
			partWriteStream.destroy();
			if (!pgDump.killed) {
				pgDump.kill();
			}
		}

		const procOutcome = await closePromise;
		let outcome: BackupResult;
		if (procOutcome.spawnError) {
			outcome = {
				success: false,
				error: `Не удалось запустить pg_dump (${procOutcome.spawnError.message}). Укажите путь в PG_DUMP_PATH.`,
			};
		} else if (procOutcome.exitCode !== 0) {
			const stderrText = stderrChunks.join(" ").trim();
			const rlsDiagnosis = diagnoseRlsFailure(stderrText);
			outcome = {
				success: false,
				error: rlsDiagnosis
					? `${rlsDiagnosis} Код возврата pg_dump: ${procOutcome.exitCode}.`
					: `pg_dump завершился с кодом ${procOutcome.exitCode}. ${stderrText}`.trim(),
			};
		} else if (pipelineError) {
			outcome = {
				success: false,
				error: `Ошибка конвейера копии: ${pipelineError instanceof Error ? pipelineError.message : String(pipelineError)}`,
			};
		} else {
			outcome = { success: true, filePath };
		}

		if (!outcome.success) {
			await removePartialFile(partPath);
			logger.error(
				{ err: outcome.error },
				"Копия НЕ создана: pg_dump execution failed",
			);
			return outcome;
		}

		let authTag: Buffer;
		try {
			authTag = cipher.getAuthTag();
		} catch (tagErr) {
			await removePartialFile(partPath);
			return {
				success: false,
				error: `Ошибка финализации AuthTag: ${tagErr instanceof Error ? tagErr.message : String(tagErr)}`,
			};
		}

		const fh = await fsp.open(partPath, "a");
		try {
			await fh.writeFile(authTag);
			await fh.sync();
		} finally {
			await fh.close();
		}

		const sizeBytes = (await fsp.stat(partPath)).size;
		const stats = inspector.stats();
		const rejection = rejectHollowBackup(stats, sizeBytes);
		if (rejection) {
			await removePartialFile(partPath);
			const error = `Копия признана недействительной и удалена: ${rejection}`;
			logger.error(
				{ err: error, stats, sizeBytes },
				"Резервная копия отклонена как пустая или неполная",
			);
			return { success: false, error };
		}

		await fsp.rename(partPath, filePath);

		logger.info(
			{
				filePath,
				sizeKb: Math.round(sizeBytes / 1024),
				copyBlocks: stats.copyBlocks,
				dataRows: stats.dataRows,
				populatedTables: stats.populatedTables,
			},
			"Резервная копия базы успешно создана и зашифрована",
		);
		await pruneOldBackups();
		return outcome;
	} catch (error) {
		if (partPath) await removePartialFile(partPath);
		if (filePath) await removePartialFile(filePath);
		const message = error instanceof Error ? error.message : String(error);
		logger.error(
			{ err: safeLogError(error), filePath },
			"Исключение при создании копии",
		);
		return { success: false, error: message };
	}
}
