/**
 * DENTE Dental CRM — Automated Local PG18 Backup Vault Runner (Wave B6)
 *
 * Triggers encrypted tenant backups via the local API or streams staged `pg_dump.exe`
 * into `userData/backups/` with DPAPI vault secrets, bounded retention, and pre-update snapshots.
 */

const fs = require("node:fs");
const https = require("node:https");
const path = require("node:path");
const crypto = require("node:crypto");
const zlib = require("node:zlib");
const { spawn } = require("node:child_process");
const { Writable } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { getCachedDesktopSecrets } = require("./desktopSecretVault.cjs");
const {
	isHttpsOrLoopbackPrivateUrl,
	isStrictLoopbackUrl,
} = require("./lanBeaconDesktopBridge.cjs");
const { resolvePg18BinPaths } = require("./pg18ProcessManager.cjs");
const {
	DEFAULT_HDD_THROTTLE_BPS,
	ElectronResourceLeaseArbitrator,
	TokenBucketThrottleTransform,
} = require("./zeroBrickFleetGuard.cjs");
const { resolveMemoryGovernorProfile } = require("./resourceLeaseArbitrator.cjs");

const logger = createDesktopLogger("AutoBackupVault");

const VAULT_MAGIC = Buffer.from("DENTEVL2", "ascii");
const VAULT_GCM_IV_BYTES = 12;
const VAULT_GCM_TAG_BYTES = 16;
const PUBLIC_SAMPLE_KEY = "DUMMY_SAMPLE_KEY_NOT_A_REAL_SECRET";
const BACKUP_VAULT_LEASE_RAM_MB = 48;
const DEFAULT_OFFSITE_DELTA_INTERVAL_MS = 10 * 60 * 1000;
const MAX_OFFSITE_BACKOFF_MS = 60 * 60 * 1000;
const MASTER_OFFSITE_BACKUP_ROLES = new Set(["solo_local", "server_host"]);
const offsitePushInFlightKeys = new Set();

function isMasterOffsiteBackupRole(nodeRole) {
	return typeof nodeRole === "string" && MASTER_OFFSITE_BACKUP_ROLES.has(nodeRole.trim());
}

/**
 * Validates offsite backup/delta push base URLs:
 * allows `https://` remote hosts or `http://` strictly on loopback/RFC1918 private hosts,
 * blocking embedded userinfo, query/fragment injection, wildcard bind hosts, and cloud metadata endpoints.
 */
function isSafeOffsiteBackupBaseUrl(rawUrl) {
	if (!isHttpsOrLoopbackPrivateUrl(rawUrl)) return false;
	try {
		const url = new URL(rawUrl);
		if (url.search || url.hash) return false;
		const host = url.hostname
			.toLowerCase()
			.replace(/^\[|\]$/g, "")
			.replace(/\.+$/, "");
		if (
			host === "metadata.google.internal" ||
			host === "metadata.goog" ||
			host.endsWith(".metadata.google.internal")
		) {
			return false;
		}
		if (host === "0.0.0.0" || host === "::" || /^fe[89ab][0-9a-f]:/.test(host)) {
			return false;
		}
		const normalized = host.startsWith("::ffff:") ? host.slice(7) : host;
		if (/^169\.254\./.test(normalized)) return false;
		if (/^a9fe:[0-9a-f]{1,4}$/.test(normalized)) return false;
		return true;
	} catch {
		return false;
	}
}

function resolveOptionStringOrFn(value) {
	if (typeof value === "function") return String(value() || "").trim();
	return String(value || "").trim();
}

function resolveVaultDirectory(options = {}) {
	if (options.vaultDir) return path.resolve(options.vaultDir);
	if (options.userDataDir) return path.join(options.userDataDir, "backups");
	return path.resolve(process.cwd(), ".dente-desktop-backups");
}

function resolvePgDumpBinary(options = {}) {
	if (options.pgDumpPath) return options.pgDumpPath;
	if (process.env.DENTE_PG_DUMP_BIN) return process.env.DENTE_PG_DUMP_BIN;
	const pg18 = resolvePg18BinPaths(options);
	if (pg18.pgDumpPath) return pg18.pgDumpPath;
	return "pg_dump";
}

function resolvePgRestoreBinary(options = {}) {
	if (options.pgRestorePath) return options.pgRestorePath;
	if (process.env.DENTE_PG_RESTORE_BIN) return process.env.DENTE_PG_RESTORE_BIN;
	const pg18 = resolvePg18BinPaths(options);
	if (pg18.pgRestorePath) return pg18.pgRestorePath;
	return "pg_restore";
}

function verifyPg18BackupBinaries(options = {}) {
	const pg18 = resolvePg18BinPaths(options);
	return {
		found: pg18.found,
		source: pg18.source,
		binDir: pg18.binDir,
		pgDumpPath: options.pgDumpPath || process.env.DENTE_PG_DUMP_BIN || pg18.pgDumpPath || null,
		pgRestorePath: options.pgRestorePath || process.env.DENTE_PG_RESTORE_BIN || pg18.pgRestorePath || null,
		hasFullBackupTools: Boolean(
			(options.pgDumpPath || process.env.DENTE_PG_DUMP_BIN || pg18.pgDumpPath) &&
				(options.pgRestorePath || process.env.DENTE_PG_RESTORE_BIN || pg18.pgRestorePath),
		),
	};
}

function resolveVaultEncryptionKey(options = {}) {
	const cachedVault = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	const raw =
		resolveOptionStringOrFn(options.encryptionKey) ||
		String(cachedVault?.clinicEncryptionKey || "").trim() ||
		String(process.env.CLINIC_ENCRYPTION_KEY || "").trim();

	if (!raw || raw === PUBLIC_SAMPLE_KEY) {
		return {
			error:
				"CLINIC_ENCRYPTION_KEY не задан: нешифрованные резервные копии медицинских данных запрещены.",
		};
	}
	const keyBytes = Buffer.from(raw, "utf8");
	if (keyBytes.length < 32) {
		return {
			error: "CLINIC_ENCRYPTION_KEY короче 32 байт: шифрование резервной копии отклонено.",
		};
	}
	const key =
		keyBytes.length === 32
			? keyBytes
			: crypto.createHash("sha256").update(keyBytes).digest();
	return { key };
}

function resolveVaultPgPassword(options = {}) {
	const cachedVault = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	return (
		resolveOptionStringOrFn(options.pgPassword) ||
		String(cachedVault?.pgPassword || "").trim() ||
		String(process.env.DENTE_PG_PASSWORD || process.env.PGPASSWORD || "").trim()
	);
}

async function listVaultBackups(options = {}) {
	const vaultDir = resolveVaultDirectory(options);
	if (!fs.existsSync(vaultDir)) return [];

	const entries = await fs.promises.readdir(vaultDir, { withFileTypes: true });
	const backups = [];
	for (const entry of entries) {
		if (!entry.isFile()) continue;
		if (!/\.(dente|dentalbackup|sql\.gz\.enc|sql\.gz|dump|bak)$/i.test(entry.name)) continue;
		const fullPath = path.join(vaultDir, entry.name);
		const stat = await fs.promises.stat(fullPath);
		backups.push({
			fileName: entry.name,
			filePath: fullPath,
			sizeBytes: stat.size,
			createdAt: stat.mtime.toISOString(),
		});
	}
	backups.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
	return backups;
}

async function pruneVaultBackups(vaultDir, maxBackups = 14) {
	const files = await listVaultBackups({ vaultDir });
	const removed = [];
	for (const item of files.slice(Math.max(1, maxBackups))) {
		await fs.promises.unlink(item.filePath);
		removed.push(item.fileName);
	}
	return removed;
}

async function triggerApiBackup(apiBaseUrl, authToken, timeoutMs = 15000, options = {}) {
	const resolvedBaseUrl =
		typeof apiBaseUrl === "function" ? apiBaseUrl() : apiBaseUrl;
	const resolvedToken =
		typeof authToken === "function" ? authToken() : authToken;
	if (!resolvedBaseUrl || !resolvedToken) {
		return { ok: false, skipped: true, reason: "API URL or staff token not configured" };
	}
	const cleanBase = String(resolvedBaseUrl).replace(/\/+$/, "");
	if (!isStrictLoopbackUrl(cleanBase)) {
		logger.warn("Blocked triggerApiBackup to non-loopback apiBaseUrl");
		return { ok: false, skipped: true, reason: "untrusted_api_base_url" };
	}
	const rawCaCertPem = typeof options.caCertPem === "function" ? options.caCertPem() : options.caCertPem;
	const caCertPem = typeof rawCaCertPem === "string" && rawCaCertPem.trim() ? rawCaCertPem : null;
	if (cleanBase.startsWith("https://") && caCertPem) {
		return await new Promise((resolve) => {
			let settled = false;
			const finish = (result) => {
				if (settled) return;
				settled = true;
				resolve(result);
			};
			try {
				const parsed = new URL(`${cleanBase}/api/settings/backup/create`);
				const payload = "{}";
				const req = https.request(
					{
						hostname: parsed.hostname,
						port: parsed.port ? Number(parsed.port) : (parsed.protocol === "https:" ? 443 : 80),
						path: `${parsed.pathname}${parsed.search}`,
						method: "POST",
						ca: caCertPem,
						rejectUnauthorized: true,
						timeout: timeoutMs,
						headers: {
							Authorization: `Bearer ${resolvedToken}`,
							"Content-Type": "application/json",
							"Idempotency-Key": crypto.randomUUID(),
							"Content-Length": Buffer.byteLength(payload),
						},
					},
					(res) => {
						const chunks = [];
						res.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
						res.on("end", () => {
							const status = res.statusCode || 0;
							if (status < 200 || status >= 300) {
								finish({ ok: false, status, error: `HTTP ${status}` });
								return;
							}
							try {
								const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
								finish({ ok: true, mode: "api", data });
							} catch (parseErr) {
								finish({ ok: false, error: parseErr instanceof Error ? parseErr.message : String(parseErr) });
							}
						});
					},
				);
				req.on("timeout", () => req.destroy(new Error(`API backup timeout (${timeoutMs}ms)`)));
				req.on("error", (err) => finish({ ok: false, error: err instanceof Error ? err.message : String(err) }));
				req.end(payload);
			} catch (err) {
				finish({ ok: false, error: err instanceof Error ? err.message : String(err) });
			}
		});
	}

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	if (typeof timer.unref === "function") timer.unref();

	try {
		const res = await fetch(
			`${cleanBase}/api/settings/backup/create`,
			{
				method: "POST",
				headers: {
					Authorization: `Bearer ${resolvedToken}`,
					"Content-Type": "application/json",
					"Idempotency-Key": crypto.randomUUID(),
				},
				body: JSON.stringify({}),
				redirect: "error",
				signal: controller.signal,
			},
		);
		if (!res.ok) {
			return { ok: false, status: res.status, error: `HTTP ${res.status}` };
		}
		const data = await res.json();
		return { ok: true, mode: "api", data };
	} catch (err) {
		return { ok: false, error: err instanceof Error ? err.message : String(err) };
	} finally {
		clearTimeout(timer);
	}
}

function resolveBackupPerformanceTuning(options = {}) {
	const memoryProfile =
		options.memoryProfile ||
		resolveMemoryGovernorProfile({
			totalMemoryBytes: options.totalMemoryBytes,
			explicitTier: options.memoryTier,
		});
	const defaultBps = Math.min(
		DEFAULT_HDD_THROTTLE_BPS,
		Number(memoryProfile?.hddThrottleBps) || DEFAULT_HDD_THROTTLE_BPS,
	);
	const throttleBytesPerSec = Math.max(
		64 * 1024,
		Math.min(
			DEFAULT_HDD_THROTTLE_BPS,
			Number(options.throttleBytesPerSec) || defaultBps,
		),
	);
	const defaultGzipLevel = memoryProfile?.tier === "pro" ? 6 : 1;
	const gzipLevel = Number.isInteger(options.gzipLevel)
		? Math.max(1, Math.min(9, options.gzipLevel))
		: defaultGzipLevel;
	return {
		memoryTier: memoryProfile?.tier || "standard",
		throttleBytesPerSec,
		gzipLevel,
	};
}

async function runPgDumpStreamBackup(options = {}) {
	const keyResult = resolveVaultEncryptionKey(options);
	if ("error" in keyResult) {
		return {
			success: false,
			mode: "pg_dump",
			error: keyResult.error,
		};
	}

	const tuning = resolveBackupPerformanceTuning(options);
	const resourceArbitrator = options.resourceArbitrator || new ElectronResourceLeaseArbitrator();
	const abortController = new AbortController();
	let evictedByPriority = false;
	const lease = resourceArbitrator.acquire({
		workload: "backup_vault",
		holderId: options.leaseHolderId || `auto_backup_${process.pid}_${Date.now()}`,
		requestedRamMb: BACKUP_VAULT_LEASE_RAM_MB,
		ttlMs: 15 * 60_000,
		onEvict: () => {
			evictedByPriority = true;
			abortController.abort(new Error("BACKUP_PREEMPTED_BY_PRIORITY_WORKLOAD"));
		},
	});
	if (!lease.granted) {
		logger.info("Deferred local pg_dump backup due to higher-priority clinical workload", {
			reason: lease.reason,
		});
		return {
			success: false,
			paused: true,
			mode: "pg_dump",
			reason: lease.reason,
			error: "Резервное копирование отложено: приоритет отдан активной работе кассы или приёму.",
		};
	}

	const releaseBackupLease = () => {
		const leaseId = lease?.lease?.leaseId;
		if (leaseId) {
			resourceArbitrator.release(leaseId);
		}
	};

	const vaultDir = resolveVaultDirectory(options);
	await fs.promises.mkdir(vaultDir, { recursive: true });

	const pg18Check = verifyPg18BackupBinaries(options);
	const pgDumpBin = resolvePgDumpBinary(options);
	if (pg18Check.found && !pg18Check.pgDumpPath && !options.pgDumpPath && !process.env.DENTE_PG_DUMP_BIN) {
		logger.warn("PG18 bundle lacks pg_dump.exe; falling back to PATH pg_dump", {
			source: pg18Check.source,
			binDir: pg18Check.binDir,
		});
	}
	const host = options.pgHost || process.env.DENTE_PG_HOST || "127.0.0.1";
	const port = String(options.pgPort || process.env.DENTE_PG_PORT || "5432");
	const database = options.pgDatabase || process.env.DENTE_PG_DATABASE || "dental_crm";
	const user = options.pgUser || process.env.DENTE_PG_USER || "postgres";
	const password = resolveVaultPgPassword(options);

	const stamp = new Date().toISOString().replace(/[:.]/g, "-");
	const prefix = options.filePrefix ? String(options.filePrefix).replace(/[^a-zA-Z0-9._-]/g, "-") : "dente-pg18";
	const fileName = `${prefix}-${stamp}.sql.gz.enc`;
	const outPath = path.join(vaultDir, fileName);
	const partPath = `${outPath}.part`;

	const iv = crypto.randomBytes(VAULT_GCM_IV_BYTES);
	const cipher = crypto.createCipheriv("aes-256-gcm", keyResult.key, iv);
	const childEnv = { ...process.env };
	if (password) {
		childEnv.PGPASSWORD = password;
	}

	const spawnFn = typeof options.spawnFn === "function" ? options.spawnFn : spawn;

	try {
		return await new Promise((resolve) => {
			const child = spawnFn(
				pgDumpBin,
				["-h", host, "-p", port, "-U", user, "-d", database, "--no-owner", "--no-privileges"],
				{
					env: childEnv,
					stdio: ["ignore", "pipe", "pipe"],
					windowsHide: true,
				},
			);

			let stderr = "";
			child.stderr.on("data", (chunk) => {
				if (stderr.length < 4096) stderr += chunk.toString("utf8");
			});

			const gzip = zlib.createGzip({ level: tuning.gzipLevel });
			const throttle = new TokenBucketThrottleTransform({
				bytesPerSec: tuning.throttleBytesPerSec,
			});
			const outStream = fs.createWriteStream(partPath, { mode: 0o600 });
			outStream.write(Buffer.concat([VAULT_MAGIC, iv]));

			const sink = new Writable({
				write(chunk, _encoding, callback) {
					if (!outStream.write(chunk)) {
						outStream.once("drain", callback);
					} else {
						callback();
					}
				},
			});

			const onAbort = () => {
				if (child && !child.killed) {
					child.kill();
				}
			};
			abortController.signal.addEventListener("abort", onAbort, { once: true });

			let settled = false;
			const finish = (result) => {
				if (settled) return;
				settled = true;
				abortController.signal.removeEventListener("abort", onAbort);
				resolve(result);
			};

			const cleanupPart = async () => {
				try {
					if (fs.existsSync(partPath)) {
						await fs.promises.unlink(partPath);
					}
				} catch (unlinkErr) {
					logger.debug("Cleanup of failed pg_dump partial output skipped", unlinkErr);
				}
			};

			const pipePromise = (async () => {
				try {
					await pipeline(child.stdout, gzip, cipher, throttle, sink, {
						signal: abortController.signal,
					});
					const authTag = cipher.getAuthTag();
					await new Promise((res, rej) => {
						outStream.once("error", rej);
						outStream.end(authTag, (endErr) => (endErr ? rej(endErr) : res()));
					});
				} catch (pipeErr) {
					outStream.destroy();
					if (child && !child.killed) {
						child.kill();
					}
					throw pipeErr;
				}
			})();

			child.on("error", async (err) => {
				outStream.destroy();
				await cleanupPart();
				finish({
					success: false,
					mode: "pg_dump",
					error: `pg_dump unavailable (${err.message})`,
				});
			});

			child.on("close", async (code) => {
				let pipeError = null;
				try {
					await pipePromise;
				} catch (pipeErr) {
					pipeError = pipeErr;
					logger.warn("Backup stream pipeline error", pipeErr);
				}
				if (evictedByPriority) {
					outStream.destroy();
					await cleanupPart();
					finish({
						success: false,
						paused: true,
						mode: "pg_dump",
						reason: "preempted_by_priority_workload",
						error: "Резервное копирование приостановлено ради приоритетной клинической задачи.",
					});
					return;
				}
				if (code !== 0 || pipeError) {
					outStream.destroy();
					await cleanupPart();
					finish({
						success: false,
						mode: "pg_dump",
						exitCode: code,
						error:
							(pipeError instanceof Error ? pipeError.message : null) ||
							stderr.trim() ||
							`pg_dump exited with code ${code}`,
					});
					return;
				}

				let fh = null;
				try {
					fh = await fs.promises.open(partPath, "r+");
					await fh.sync();
					await fh.close();
					fh = null;
					await fs.promises.rename(partPath, outPath);
				} catch (fsErr) {
					if (fh) {
						try {
							await fh.close();
						} catch (closeErr) {
							logger.debug("Failed to close pg_dump partial handle", closeErr);
						}
					}
					await cleanupPart();
					finish({
						success: false,
						mode: "pg_dump",
						error: fsErr instanceof Error ? fsErr.message : String(fsErr),
					});
					return;
				}

				const stat = await fs.promises.stat(outPath);
				const pruned = options.skipPrune
					? []
					: await pruneVaultBackups(vaultDir, options.maxBackups || 14);
				finish({
					success: true,
					mode: "pg_dump",
					encryption: "aes-256-gcm",
					memoryTier: tuning.memoryTier,
					gzipLevel: tuning.gzipLevel,
					throttleBytesPerSec: tuning.throttleBytesPerSec,
					filePath: outPath,
					fileName,
					sizeBytes: stat.size,
					pruned,
					createdAt: new Date().toISOString(),
				});
			});
		});
	} finally {
		releaseBackupLease();
	}
}

function createAutoBackupScheduler(options = {}) {
	let intervalHandle = null;
	let deltaTimerHandle = null;
	let stopped = true;
	let backupInFlight = false;
	let deltaInFlight = false;
	let consecutiveDeltaFailures = 0;
	let lastDeltaStatus = null;
	let lastDeltaError = null;
	let lastDeltaAuthError = false;
	let lastDeltaAt = null;
	let lastBackupFallbackReason = null;
	let lastBackupApiStatus = null;
	const minIntervalMs = options.allowShortIntervalForTest ? 10 : 60_000;
	const intervalMs = Math.max(minIntervalMs, Number(options.intervalMs || 6 * 60 * 60 * 1000));
	const deltaIntervalMs = Math.max(
		minIntervalMs,
		Number(options.deltaIntervalMs || DEFAULT_OFFSITE_DELTA_INTERVAL_MS),
	);
	const isMasterNode = isMasterOffsiteBackupRole(options.nodeRole);
	const onBackupAlert =
		typeof options.onBackupAlert === "function" ? options.onBackupAlert : null;
	const emitBackupAlert = (alert) => {
		if (!onBackupAlert) return;
		try {
			onBackupAlert(alert);
		} catch (alertErr) {
			logger.warn("onBackupAlert listener failed", {
				error: alertErr instanceof Error ? alertErr.message : String(alertErr),
			});
		}
	};
	const runCycle =
		typeof options.runBackupCycleFn === "function"
			? options.runBackupCycleFn
			: runVaultBackupCycle;
	const runOffsitePush =
		typeof options.triggerOffsitePushFn === "function"
			? options.triggerOffsitePushFn
			: triggerOffsiteBackupAndDeltaPush;

	const scheduleNextDeltaTick = () => {
		if (stopped || !isMasterNode || deltaTimerHandle) return;
		const backoffFactor = Math.min(6, Math.pow(2, consecutiveDeltaFailures));
		const nextDelayMs = Math.min(MAX_OFFSITE_BACKOFF_MS, deltaIntervalMs * backoffFactor);
		deltaTimerHandle = setTimeout(() => {
			deltaTimerHandle = null;
			if (stopped || deltaInFlight) return;
			deltaInFlight = true;
			void runOffsitePush({
				...options,
				mode: "delta",
			})
				.then((res) => {
					lastDeltaAt = new Date().toISOString();
					if (res && res.ok) {
						consecutiveDeltaFailures = 0;
						lastDeltaStatus = "ok";
						lastDeltaError = null;
						lastDeltaAuthError = false;
						return;
					}
					if (res && res.skipped) {
						lastDeltaStatus = "skipped";
						lastDeltaError = res.reason || null;
						return;
					}
					const statusCode = Number(res?.status || 0);
					const isAuthError = statusCode === 401 || statusCode === 403;
					consecutiveDeltaFailures = Math.min(6, consecutiveDeltaFailures + 1);
					lastDeltaAuthError = isAuthError;
					lastDeltaStatus = isAuthError
						? "auth_failed"
						: res?.paused
							? "paused"
							: res?.deferred
								? "deferred"
								: "failed";
					lastDeltaError = res?.messageRu || res?.error || res?.reason || "offsite_delta_failed";
					if (isAuthError) {
						logger.warn("Offsite delta push rejected by auth; backing off scheduler", {
							status: statusCode,
							consecutiveDeltaFailures,
						});
						emitBackupAlert({
							kind: "offsite_auth_failed",
							status: statusCode,
							consecutiveFailures: consecutiveDeltaFailures,
							messageRu:
								res?.messageRu ||
								"Служба резервного копирования не смогла подтвердить доступ к локальному серверу. Проверьте настройки программы или обратитесь в поддержку.",
						});
					} else if (consecutiveDeltaFailures >= 3) {
						emitBackupAlert({
							kind: "offsite_delta_failing",
							status: statusCode || null,
							consecutiveFailures: consecutiveDeltaFailures,
							messageRu:
								res?.messageRu ||
								"Не удаётся отправить свежие резервные копии в защищённое хранилище. Повторим попытку автоматически.",
						});
					}
				})
				.catch((err) => {
					lastDeltaAt = new Date().toISOString();
					consecutiveDeltaFailures = Math.min(6, consecutiveDeltaFailures + 1);
					lastDeltaStatus = "error";
					lastDeltaAuthError = false;
					lastDeltaError = err instanceof Error ? err.message : String(err);
					logger.warn("Scheduled offsite delta push failed", err);
				})
				.finally(() => {
					deltaInFlight = false;
					scheduleNextDeltaTick();
				});
		}, nextDelayMs);
		if (typeof deltaTimerHandle.unref === "function") {
			deltaTimerHandle.unref();
		}
	};

	return {
		start() {
			stopped = false;
			if (!intervalHandle) {
				intervalHandle = setInterval(() => {
					if (stopped || backupInFlight) return;
					backupInFlight = true;
					void runCycle(options)
						.then(async (cycleRes) => {
							if (cycleRes && cycleRes.apiFallbackReason) {
								lastBackupFallbackReason = cycleRes.apiFallbackReason;
								lastBackupApiStatus = cycleRes.apiStatus ?? null;
								emitBackupAlert({
									kind: "backup_api_fallback",
									status: cycleRes.apiStatus ?? null,
									messageRu:
										cycleRes.apiStatus === 401 || cycleRes.apiStatus === 403
											? "Сервер клиники отклонил запрос резервного копирования — выполнена локальная шифрованная копия базы."
											: "Не удалось создать полную копию через сервер — выполнена локальная шифрованная копия базы.",
								});
							} else if (cycleRes?.success) {
								lastBackupFallbackReason = null;
								lastBackupApiStatus = null;
							}
							if (!stopped && isMasterNode) {
								await runOffsitePush({
									...options,
									mode: "both",
								});
							}
						})
						.catch((err) => {
							logger.warn("Scheduled backup vault cycle failed", err);
						})
						.finally(() => {
							backupInFlight = false;
						});
				}, intervalMs);
				if (typeof intervalHandle.unref === "function") {
					intervalHandle.unref();
				}
			}
			if (isMasterNode && !deltaTimerHandle) {
				scheduleNextDeltaTick();
			}
		},
		getStatus() {
			return {
				running: !stopped,
				isMasterNode,
				consecutiveDeltaFailures,
				lastDeltaStatus,
				lastDeltaError,
				lastDeltaAuthError,
				lastDeltaAt,
				lastBackupFallbackReason,
				lastBackupApiStatus,
				lastBackupAuthError:
					lastDeltaAuthError ||
					lastBackupApiStatus === 401 ||
					lastBackupApiStatus === 403,
			};
		},
		triggerOffsiteNow(mode = "delta") {
			consecutiveDeltaFailures = 0;
			lastDeltaAuthError = false;
			return runOffsitePush({
				...options,
				mode,
			});
		},
		stop() {
			stopped = true;
			if (intervalHandle) {
				clearInterval(intervalHandle);
				intervalHandle = null;
			}
			if (deltaTimerHandle) {
				clearTimeout(deltaTimerHandle);
				deltaTimerHandle = null;
			}
		},
	};
}

/**
 * Quietly triggers encrypted offsite snapshot + incremental sync delta push on Master PCs
 * (`solo_local` / `server_host`) under `ElectronResourceLeaseArbitrator` (`backup_vault`,
 * <= 15 MB/s throttle, immediate pause when OS free RAM < 400 MB or KKT/STT/CBCT active).
 * Strictly skipped (0 calls) for `client_workstation` and `cloud_saas`.
 */
async function triggerOffsiteBackupAndDeltaPush(options = {}) {
	if (options.nodeRole !== undefined && !isMasterOffsiteBackupRole(options.nodeRole)) {
		return {
			ok: true,
			skipped: true,
			reason: "role_not_master",
			nodeRole: options.nodeRole,
		};
	}

	const resolvedBaseUrl =
		typeof options.apiBaseUrl === "function" ? options.apiBaseUrl() : options.apiBaseUrl;
	const cachedVault = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	const resolvedToken =
		(typeof options.authToken === "function" ? options.authToken() : options.authToken) ||
		cachedVault?.vaultServiceToken ||
		"";
	if (!resolvedBaseUrl || !resolvedToken) {
		return {
			ok: false,
			skipped: true,
			reason: "api_or_token_not_configured",
		};
	}

	const cleanBase = String(resolvedBaseUrl).replace(/\/+$/, "");
	if (!isSafeOffsiteBackupBaseUrl(cleanBase)) {
		logger.warn("Blocked triggerOffsiteBackupAndDeltaPush to untrusted apiBaseUrl");
		return {
			ok: false,
			skipped: true,
			reason: "untrusted_api_base_url",
		};
	}

	const lockKey = `${cleanBase}::${String(options.nodeId || "master")}`;
	if (offsitePushInFlightKeys.has(lockKey)) {
		return {
			ok: true,
			skipped: true,
			reason: "already_in_progress",
		};
	}
	offsitePushInFlightKeys.add(lockKey);

	const tuning = resolveBackupPerformanceTuning(options);
	const resourceArbitrator = options.resourceArbitrator || new ElectronResourceLeaseArbitrator();
	const memPressure =
		typeof resourceArbitrator.evaluateOsMemoryPressure === "function"
			? resourceArbitrator.evaluateOsMemoryPressure(options.freeMemoryBytes)
			: { lowSpecEmergency: false, freeMemMb: null };
	if (memPressure?.lowSpecEmergency) {
		offsitePushInFlightKeys.delete(lockKey);
		logger.info("Deferred offsite backup/delta push: OS free RAM below 400 MB", {
			freeMemMb: memPressure.freeMemMb,
		});
		return {
			ok: false,
			paused: true,
			reason: "low_os_memory_under_400mb",
			freeMemMb: memPressure.freeMemMb,
		};
	}

	const abortController = new AbortController();
	let evictedByPriority = false;
	const lease = resourceArbitrator.acquire({
		workload: "backup_vault",
		holderId: options.leaseHolderId || `offsite_push_${process.pid}_${Date.now()}`,
		requestedRamMb: BACKUP_VAULT_LEASE_RAM_MB,
		ttlMs: 10 * 60_000,
		onEvict: () => {
			evictedByPriority = true;
			abortController.abort(new Error("OFFSITE_BACKUP_PREEMPTED_BY_PRIORITY_WORKLOAD"));
		},
	});
	if (!lease.granted) {
		offsitePushInFlightKeys.delete(lockKey);
		logger.info("Deferred offsite backup/delta push due to higher-priority clinical workload", {
			reason: lease.reason,
		});
		return {
			ok: false,
			paused: true,
			reason: lease.reason,
		};
	}

	const releaseLease = () => {
		offsitePushInFlightKeys.delete(lockKey);
		const leaseId = lease?.lease?.leaseId;
		if (leaseId) {
			resourceArbitrator.release(leaseId);
		}
	};

	const timeoutMs = Math.max(1000, Number(options.timeoutMs || 30_000));
	const idempotencyKey =
		typeof options.idempotencyKey === "string" && options.idempotencyKey.trim()
			? options.idempotencyKey.trim()
			: crypto.randomUUID();
	const mode =
		options.mode === "snapshot" || options.mode === "delta" || options.mode === "both"
			? options.mode
			: "delta";
	const bodyObj = {
		mode,
		...(options.nodeId ? { nodeId: String(options.nodeId).trim() } : {}),
		...(options.backupType ? { backupType: options.backupType } : {}),
		...(Number.isInteger(options.fencingEpoch) && options.fencingEpoch > 0
			? { fencingEpoch: options.fencingEpoch }
			: {}),
		...(Number.isInteger(options.batchSize) && options.batchSize > 0
			? { batchSize: Math.min(250, options.batchSize) }
			: {}),
		...(Number.isInteger(options.maxBatches) && options.maxBatches > 0
			? { maxBatches: Math.min(50, options.maxBatches) }
			: {}),
	};
	const payloadJson = JSON.stringify(bodyObj);
	const caCertPem =
		typeof options.caCertPem === "function"
			? options.caCertPem()
			: typeof options.caCertPem === "string" && options.caCertPem.trim()
				? options.caCertPem
				: null;

	try {
		if (cleanBase.startsWith("https://") && caCertPem && typeof options.fetchFn !== "function") {
			return await new Promise((resolve) => {
				let settled = false;
				let onAbort = null;
				const finish = (result) => {
					if (settled) return;
					settled = true;
					if (onAbort) {
						abortController.signal.removeEventListener("abort", onAbort);
						onAbort = null;
					}
					resolve(result);
				};
				try {
					const parsed = new URL(`${cleanBase}/api/settings/backup/offsite-push`);
					const req = https.request(
						{
							hostname: parsed.hostname,
							port: parsed.port ? Number(parsed.port) : (parsed.protocol === "https:" ? 443 : 80),
							path: `${parsed.pathname}${parsed.search}`,
							method: "POST",
							ca: caCertPem,
							rejectUnauthorized: true,
							timeout: timeoutMs,
							headers: {
								Authorization: `Bearer ${resolvedToken}`,
								"Content-Type": "application/json",
								"Idempotency-Key": idempotencyKey,
								"Content-Length": Buffer.byteLength(payloadJson),
							},
						},
						(res) => {
							const chunks = [];
							res.on("data", (chunk) =>
								chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)),
							);
							res.on("end", () => {
								const status = res.statusCode || 0;
								if (status < 200 || status >= 300) {
									const isAuthFailed = status === 401 || status === 403;
									finish({
										ok: false,
										status,
										authFailed: isAuthFailed,
										deferred: status >= 500,
										error: `HTTP ${status}`,
										...(isAuthFailed
											? {
													messageRu:
														"Локальный сервер отклонил запрос резервного копирования. Проверьте настройки доступа.",
												}
											: {}),
									});
									return;
								}
								try {
									const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
									finish({
										ok: true,
										mode,
										idempotencyKey,
										throttleBytesPerSec: tuning.throttleBytesPerSec,
										data,
									});
								} catch (parseErr) {
									finish({
										ok: false,
										error: parseErr instanceof Error ? parseErr.message : String(parseErr),
									});
								}
							});
						},
					);
					onAbort = () => req.destroy(new Error("OFFSITE_BACKUP_PREEMPTED"));
					abortController.signal.addEventListener("abort", onAbort, { once: true });
					req.on("timeout", () => req.destroy(new Error(`Offsite push timeout (${timeoutMs}ms)`)));
					req.on("error", (err) => {
						finish({
							ok: false,
							paused: evictedByPriority,
							deferred: !evictedByPriority,
							reason: evictedByPriority ? "preempted_by_priority_workload" : "network_unavailable",
							error: err instanceof Error ? err.message : String(err),
						});
					});
					req.end(payloadJson);
				} catch (err) {
					finish({
						ok: false,
						deferred: true,
						reason: "network_unavailable",
						error: err instanceof Error ? err.message : String(err),
					});
				}
			});
		}

		const fetchImpl = typeof options.fetchFn === "function" ? options.fetchFn : globalThis.fetch;
		const timer = setTimeout(() => abortController.abort(new Error(`Offsite push timeout (${timeoutMs}ms)`)), timeoutMs);
		if (typeof timer.unref === "function") timer.unref();
		try {
			const res = await fetchImpl(`${cleanBase}/api/settings/backup/offsite-push`, {
				method: "POST",
				headers: {
					Authorization: `Bearer ${resolvedToken}`,
					"Content-Type": "application/json",
					"Idempotency-Key": idempotencyKey,
				},
				body: payloadJson,
				redirect: "error",
				signal: abortController.signal,
			});
			if (!res.ok) {
				const isAuthFailed = res.status === 401 || res.status === 403;
				return {
					ok: false,
					status: res.status,
					authFailed: isAuthFailed,
					deferred: res.status >= 500,
					error: `HTTP ${res.status}`,
					...(isAuthFailed
						? {
								messageRu:
									"Локальный сервер отклонил запрос резервного копирования. Проверьте настройки доступа.",
							}
						: {}),
				};
			}
			const data = await res.json();
			return {
				ok: true,
				mode,
				idempotencyKey,
				throttleBytesPerSec: tuning.throttleBytesPerSec,
				data,
			};
		} catch (err) {
			return {
				ok: false,
				paused: evictedByPriority,
				deferred: !evictedByPriority,
				reason: evictedByPriority ? "preempted_by_priority_workload" : "network_unavailable",
				error: err instanceof Error ? err.message : String(err),
			};
		} finally {
			clearTimeout(timer);
		}
	} finally {
		releaseLease();
	}
}

async function runVaultBackupCycle(options = {}) {
	if (options.nodeRole !== undefined && options.nodeRole !== null && !isMasterOffsiteBackupRole(options.nodeRole)) {
		return {
			success: false,
			mode: "vault",
			code: "BACKUP_ROLE_FORBIDDEN",
			error: "Локальное резервное копирование базы данных разрешено только на главном компьютере клиники.",
		};
	}
	const hasExplicitNullVault =
		Object.prototype.hasOwnProperty.call(options, "vaultSecrets") && options.vaultSecrets === null;
	if (hasExplicitNullVault) {
		return {
			success: false,
			mode: "vault",
			code: "VAULT_NOT_INITIALIZED",
			error: "Защищённое хранилище секретов не инициализировано. Выполните запуск локального сервера или разблокируйте хранилище.",
		};
	}
	const resolvedBaseUrl =
		typeof options.apiBaseUrl === "function"
			? options.apiBaseUrl()
			: options.apiBaseUrl;
	const cachedVault = options.vaultSecrets || getCachedDesktopSecrets(options.userDataDir);
	const resolvedEnvKey = resolveOptionStringOrFn(options.encryptionKey) || String(process.env.CLINIC_ENCRYPTION_KEY || "").trim();
	const hasUsableEncryptionKey = Boolean(resolvedEnvKey && resolvedEnvKey !== PUBLIC_SAMPLE_KEY);
	if (options.requireVaultSecrets === true && !cachedVault && !hasUsableEncryptionKey) {
		return {
			success: false,
			mode: "vault",
			code: "VAULT_NOT_INITIALIZED",
			error: "Защищённое хранилище секретов не инициализировано. Выполните запуск локального сервера или разблокируйте хранилище.",
		};
	}
	const resolvedToken =
		(typeof options.authToken === "function"
			? options.authToken()
			: options.authToken) ||
		cachedVault?.vaultServiceToken ||
		"";

	let apiFallbackReason = null;
	let apiStatus = null;
	if (resolvedBaseUrl && resolvedToken) {
		const caCertPem = typeof options.caCertPem === "function" ? options.caCertPem() : options.caCertPem;
		const apiRes = await triggerApiBackup(resolvedBaseUrl, resolvedToken, 15000, { caCertPem });
		if (apiRes.ok) {
			return { success: true, mode: "api", details: apiRes.data };
		}
		apiStatus = Number(apiRes.status || 0) || null;
		apiFallbackReason = apiRes.error || apiRes.reason || "api_backup_failed";
		logger.warn("API backup cycle failed; falling back to local encrypted pg_dump", {
			status: apiStatus,
			reason: apiFallbackReason,
		});
	}
	const dumpResult = await runPgDumpStreamBackup(options);
	if (apiFallbackReason) {
		return {
			...dumpResult,
			apiFallbackReason,
			apiStatus,
		};
	}
	return dumpResult;
}

async function createPreUpdateBackupSnapshot(options = {}) {
	const preUpdateDir = options.userDataDir
		? path.join(path.resolve(options.userDataDir), "backups", "pre-update")
		: resolveVaultDirectory(options);
	const targetVersion = String(options.targetVersion || "next").replace(/[^a-zA-Z0-9._-]/g, "-");
	return await runVaultBackupCycle({
		...options,
		vaultDir: preUpdateDir,
		filePrefix: `pre-update-v${targetVersion}`,
		skipPrune: true,
	});
}

module.exports = {
	VAULT_MAGIC,
	VAULT_GCM_IV_BYTES,
	VAULT_GCM_TAG_BYTES,
	BACKUP_VAULT_LEASE_RAM_MB,
	resolveVaultDirectory,
	resolvePgDumpBinary,
	resolvePgRestoreBinary,
	verifyPg18BackupBinaries,
	resolveVaultEncryptionKey,
	resolveVaultPgPassword,
	resolveBackupPerformanceTuning,
	listVaultBackups,
	pruneVaultBackups,
	triggerApiBackup,
	triggerOffsiteBackupAndDeltaPush,
	isMasterOffsiteBackupRole,
	isSafeOffsiteBackupBaseUrl,
	MASTER_OFFSITE_BACKUP_ROLES,
	runPgDumpStreamBackup,
	runVaultBackupCycle,
	createPreUpdateBackupSnapshot,
	createAutoBackupScheduler,
};
