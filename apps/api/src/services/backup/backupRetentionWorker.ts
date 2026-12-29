import { createApiLogger, safeLogError } from "../../observability/index.js";
import { pruneOldBackups, resolveEncryptionKey } from "./backupCryptoUtils.js";
import { createEncryptedBackup } from "./pgDumpClusterBackup.js";
import { createTenantEncryptedBackup } from "./tenantSnapshotSerializer.js";

const logger = createApiLogger("backupWorker");

let backupInterval: NodeJS.Timeout | null = null;
let firstRunTimeout: NodeJS.Timeout | null = null;
let backupCycleInFlight = false;
let backupStopRequested = false;

function backupIntervalMs(): number {
	const configured = Number(process.env.DENTE_BACKUP_INTERVAL_HOURS ?? 24);
	const hours = Number.isFinite(configured) && configured > 0 ? configured : 24;
	return hours * 60 * 60 * 1000;
}

export async function runScheduledBackupCycle(): Promise<void> {
	if (backupCycleInFlight) {
		logger.warn("Плановый цикл резервного копирования уже выполняется, повторный тик пропущен");
		return;
	}
	const mode = (process.env.DENTE_BACKUP_MODE ?? "both").trim().toLowerCase();
	if (mode === "off" || mode === "none" || mode === "disabled") {
		logger.info({ mode }, "Плановый цикл резервного копирования пропущен согласно DENTE_BACKUP_MODE");
		return;
	}
	backupCycleInFlight = true;
	const startedAt = Date.now();
	let tenantSucceeded = 0;
	let tenantFailed = 0;
	let aborted = false;
	try {
		if (mode !== "cluster") {
			try {
				const { listActiveOrganizationIds } = await import("../../db/tenantIterator.js");
				const orgIds = await listActiveOrganizationIds();
				for (const orgId of orgIds) {
					if (backupStopRequested) {
						aborted = true;
						break;
					}
					const result = await createTenantEncryptedBackup(orgId, {
						skipPrune: true,
					});
					if (result.success) tenantSucceeded += 1;
					else tenantFailed += 1;
				}
			} catch (error) {
				logger.warn(
					{ err: safeLogError(error) },
					"Изолированное по-арендное резервное копирование пропущено из-за недоступности БД",
				);
			}
		}

		if (!backupStopRequested && mode !== "tenant") {
			await createEncryptedBackup();
		} else if (backupStopRequested) {
			aborted = true;
		}

		if (!backupStopRequested && mode === "tenant") {
			await pruneOldBackups();
		} else if (!backupStopRequested && tenantSucceeded + tenantFailed > 0) {
			// Run retention scan once per cycle instead of O(N^2) after every organization.
			await pruneOldBackups();
		}

		logger.info(
			{
				mode,
				tenantSucceeded,
				tenantFailed,
				aborted,
				durationMs: Date.now() - startedAt,
			},
			"Плановый цикл резервного копирования завершён",
		);
	} finally {
		backupCycleInFlight = false;
	}
}

export function startBackupDaemon(): void {
	if (backupInterval || firstRunTimeout) return;
	backupStopRequested = false;

	const keyResult = resolveEncryptionKey();
	if ("error" in keyResult) {
		logger.error(
			{ err: keyResult.error },
			"Резервное копирование ОТКЛЮЧЕНО: отсутствует или недействителен ключ шифрования",
		);
		return;
	}

	const startupMode = (process.env.DENTE_BACKUP_MODE ?? "both").trim().toLowerCase();
	if (startupMode === "off" || startupMode === "none" || startupMode === "disabled") {
		logger.info(
			{ mode: startupMode },
			"Резервное копирование ОТКЛЮЧЕНО согласно DENTE_BACKUP_MODE",
		);
		return;
	}

	logger.info("Резервное копирование включено");

	const firstRunDelayMs = Number(
		process.env.DENTE_BACKUP_FIRST_RUN_DELAY_MS ?? 120_000,
	);
	firstRunTimeout = setTimeout(
		() => {
			firstRunTimeout = null;
			void runScheduledBackupCycle().catch((err) => {
				logger.error(
					{ err: safeLogError(err) },
					"Uncaught error during initial backup run",
				);
			});
		},
		Math.max(0, firstRunDelayMs),
	);
	firstRunTimeout?.unref();

	const interval = setInterval(() => {
		void runScheduledBackupCycle().catch((err) => {
			logger.error(
				{ err: safeLogError(err) },
				"Uncaught error during scheduled backup cycle",
			);
		});
	}, backupIntervalMs());
	interval.unref();
	backupInterval = interval;
}

export function stopBackupDaemon(): void {
	backupStopRequested = true;
	if (firstRunTimeout) {
		clearTimeout(firstRunTimeout);
		firstRunTimeout = null;
	}
	if (backupInterval) {
		clearInterval(backupInterval);
		backupInterval = null;
		logger.info("Резервное копирование остановлено");
	}
}
