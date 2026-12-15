import {
	safeLocalStorageGetItem,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "./safeLocalStorage";

export const DEFAULT_BASE_VERSION = "2.4.0";
export const MAX_CONSECUTIVE_CRASHES_BEFORE_ROLLBACK = 2;

export const STORAGE_KEYS = {
	ACTIVE_VERSION: "dente_ota_active_version",
	ACTIVE_HASH: "dente_ota_active_hash",
	LAST_KNOWN_GOOD_VERSION: "dente_ota_last_known_good_version",
	PENDING_VERSION: "dente_ota_pending_version",
	PENDING_HASH: "dente_ota_pending_hash",
	CRASH_COUNT: "dente_ota_consecutive_crashes",
	LAST_BOOT_TIME: "dente_ota_last_boot_time",
	DISMISSED_VERSION: "dente_ota_dismissed_version",
} as const;

export function recordBootCrashAndCheckRollback(): {
	shouldRollback: boolean;
	rollbackVersion: string;
	crashCount: number;
} {
	const currentCrashes =
		Number.parseInt(
			safeLocalStorageGetItem(STORAGE_KEYS.CRASH_COUNT) ?? "0",
			10,
		) + 1;
	safeLocalStorageSetItem(STORAGE_KEYS.CRASH_COUNT, String(currentCrashes));

	const lastKnownGood =
		safeLocalStorageGetItem(STORAGE_KEYS.LAST_KNOWN_GOOD_VERSION) ??
		DEFAULT_BASE_VERSION;
	const shouldRollback =
		currentCrashes >= MAX_CONSECUTIVE_CRASHES_BEFORE_ROLLBACK;

	if (shouldRollback) {
		console.error(
			`[OTA CRASH GUARD] Зафиксировано ${currentCrashes} сбоев подряд. Запускается аварийный откат на стабильную версию ${lastKnownGood}.`,
		);
		safeLocalStorageSetItem(STORAGE_KEYS.ACTIVE_VERSION, lastKnownGood);
		safeLocalStorageSetItem(STORAGE_KEYS.CRASH_COUNT, "0");
		safeLocalStorageRemoveItem(STORAGE_KEYS.PENDING_VERSION);
		safeLocalStorageRemoveItem(STORAGE_KEYS.PENDING_HASH);
	}

	return {
		shouldRollback,
		rollbackVersion: lastKnownGood,
		crashCount: currentCrashes,
	};
}
