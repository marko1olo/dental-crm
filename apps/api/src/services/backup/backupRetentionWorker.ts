import { createApiLogger, safeLogError } from "../../observability/index.js";
import { resolveEncryptionKey } from "./backupCryptoUtils.js";
import { createEncryptedBackup } from "./pgDumpClusterBackup.js";
import { createTenantEncryptedBackup } from "./tenantSnapshotSerializer.js";

const logger = createApiLogger("backupWorker");

let backupInterval: NodeJS.Timeout | null = null;
let firstRunTimeout: NodeJS.Timeout | null = null;
let backupCycleInFlight = false;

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
	backupCycleInFlight = true;
	try {
		const mode = (process.env.DENTE_BACKUP_MODE ?? "both").trim().toLowerCase();

		if (mode !== "cluster") {
			try {
				const { listActiveOrganizationIds } = await import("../../db/tenantIterator.js");
				const orgIds = await listActiveOrganizationIds();
				for (const orgId of orgIds) {
					await createTenantEncryptedBackup(orgId);
				}
			} catch (error) {
				logger.warn(
					{ err: safeLogError(error) },
					"Изолированное по-арендное резервное копирование пропущено из-за недоступности БД",
				);
			}
		}

		if (mode !== "tenant") {
			await createEncryptedBackup();
		}
	} finally {
		backupCycleInFlight = false;
	}
}

export function startBackupDaemon(): void {
	if (backupInterval || firstRunTimeout) return;

	const keyResult = resolveEncryptionKey();
	if ("error" in keyResult) {
		logger.error(
			{ err: keyResult.error },
			"Резервное копирование ОТКЛЮЧЕНО: отсутствует или недействителен ключ шифрования",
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
