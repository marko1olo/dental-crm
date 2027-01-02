import crypto from "node:crypto";
import fsp from "node:fs/promises";
import path from "node:path";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import {
	getActiveEncryptionKey,
	getEncryptionKeyRing,
	resolveBackupDecryptionKeys,
} from "../../security/keyRing.js";

const logger = createApiLogger("backupWorker");

export const ENCRYPTION_ALGORITHM = "aes-256-gcm";
export const IV_LENGTH = 12;
export const GCM_AUTH_TAG_LENGTH = 16;
export const CLUSTER_BACKUP_MAGIC = Buffer.from("DENTECL2", "ascii");
export const REQUIRED_KEY_BYTES = 32;
export const TENANT_BACKUP_FORMAT = "DENTE_TENANT_BACKUP_V1";
export const PUBLIC_SAMPLE_KEY = "DUMMY_SAMPLE_KEY_NOT_A_REAL_SECRET";

export interface BackupResult {
	success: boolean;
	filePath?: string | undefined;
	sha256?: string | undefined;
	sizeBytes?: number | undefined;
	error?: string | undefined;
}

export function backupsDirectory(): string {
	return (
		process.env.DENTE_BACKUP_DIR?.trim() ||
		path.resolve(process.cwd(), "../../backups")
	);
}

export interface ResolvedBackupEncryptionKey {
	readonly key: Buffer;
	readonly kid: string;
}

export function resolveEncryptionKeyWithKid():
	| ResolvedBackupEncryptionKey
	| { error: string } {
	const hasRingEnv = Boolean(
		process.env.DENTE_ENCRYPTION_KEYS_JSON?.trim() ||
			process.env.CLINIC_ENCRYPTION_KEYS?.trim(),
	);
	if (hasRingEnv) {
		try {
			const active = getActiveEncryptionKey();
			return { key: active.rawKey, kid: active.kid };
		} catch (err) {
			return {
				error: err instanceof Error ? err.message : String(err),
			};
		}
	}

	const raw = process.env.CLINIC_ENCRYPTION_KEY?.trim();
	if (!raw) {
		return {
			error:
				"CLINIC_ENCRYPTION_KEY не задан. Копии не создаются: без ключа их нельзя зашифровать, а копия медицинских данных без шифрования недопустима.",
		};
	}
	if (raw === PUBLIC_SAMPLE_KEY) {
		return {
			error:
				"CLINIC_ENCRYPTION_KEY равен примеру из репозитория. Задайте собственный ключ длиной 32 байта.",
		};
	}
	const keyBytes = Buffer.from(raw, "utf8");
	if (keyBytes.length < REQUIRED_KEY_BYTES) {
		return {
			error: `CLINIC_ENCRYPTION_KEY короче ${REQUIRED_KEY_BYTES} байт. Короткий ключ раньше молча дополнялся нулями, что резко ослабляло шифрование.`,
		};
	}
	const key =
		keyBytes.length === REQUIRED_KEY_BYTES
			? keyBytes
			: crypto.createHash("sha256").update(keyBytes).digest();
	return { key, kid: "clinic-v1" };
}

export function resolveEncryptionKey(): { key: Buffer } | { error: string } {
	const resolved = resolveEncryptionKeyWithKid();
	if ("error" in resolved) return resolved;
	return { key: resolved.key };
}

export function isEncryptionKidRevoked(
	kid: string | null | undefined,
): boolean {
	if (!kid) return false;
	try {
		const ring = getEncryptionKeyRing();
		return ring.some(
			(entry) => entry.kid === kid && entry.status === "revoked",
		);
	} catch (err) {
		logger.debug(
			{ err: safeLogError(err), kid },
			"Не удалось проверить статус отзыва kid в KeyRing",
		);
		return false;
	}
}

export function resolveBackupCandidateKeys(
	primaryKey?: Buffer,
	preferredKid?: string | null,
): readonly Buffer[] {
	const out: Buffer[] = [];
	const seen = new Set<string>();
	const pushUnique = (buf: Buffer | undefined): void => {
		if (!buf || buf.length !== REQUIRED_KEY_BYTES) return;
		const hex = buf.toString("hex");
		if (seen.has(hex)) return;
		seen.add(hex);
		out.push(buf);
	};

	if (preferredKid) {
		try {
			const ring = getEncryptionKeyRing();
			const matched = ring.find((entry) => entry.kid === preferredKid);
			if (matched) {
				if (matched.status === "revoked") {
					logger.warn(
						{ kid: preferredKid },
						"Ключ шифрования из заголовка архива отозван в KeyRing",
					);
				} else {
					pushUnique(matched.rawKey);
				}
			}
		} catch (err) {
			logger.debug(
				{ err: safeLogError(err), preferredKid },
				"Ошибка чтения KeyRing при поиске ключа по kid",
			);
		}
	}

	pushUnique(primaryKey);

	try {
		for (const ringKey of resolveBackupDecryptionKeys()) {
			pushUnique(ringKey);
		}
	} catch (err) {
		logger.debug(
			{ err: safeLogError(err) },
			"KeyRing недоступен при сборе кандидатов ключей бэкапа",
		);
	}

	const rawLegacy = process.env.CLINIC_ENCRYPTION_KEY?.trim();
	if (rawLegacy && rawLegacy !== PUBLIC_SAMPLE_KEY) {
		const keyBytes = Buffer.from(rawLegacy, "utf8");
		if (keyBytes.length >= REQUIRED_KEY_BYTES) {
			pushUnique(
				keyBytes.length === REQUIRED_KEY_BYTES
					? keyBytes
					: crypto.createHash("sha256").update(keyBytes).digest(),
			);
		}
	}

	return out;
}

function isEnoentErr(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		Reflect.get(error, "code") === "ENOENT"
	);
}

export async function removePartialFile(filePath: string): Promise<void> {
	try {
		await fsp.unlink(filePath);
	} catch (error) {
		if (isEnoentErr(error)) return;
		logger.warn(
			{ err: safeLogError(error), filePath },
			"Не удалось удалить незавершённый файл копии",
		);
	}
}

export const ORPHAN_PART_RETENTION_MS = 24 * 60 * 60 * 1000;

async function pruneDirectoryEntries(
	targetDir: string,
	allowedRootDir: string,
	cutoffBackupMs: number,
	cutoffPartMs: number,
	options: { readonly deleteBackups: boolean },
): Promise<void> {
	const resolvedTarget = path.resolve(targetDir);
	if (
		resolvedTarget !== allowedRootDir &&
		!resolvedTarget.startsWith(`${allowedRootDir}${path.sep}`)
	) {
		return;
	}
	let dirStat;
	try {
		dirStat = await fsp.lstat(resolvedTarget);
	} catch (error) {
		if (isEnoentErr(error)) return;
		logger.warn(
			{ err: safeLogError(error), targetDir: resolvedTarget },
			"Не удалось проверить директорию резервных копий",
		);
		return;
	}
	if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return;

	let names: string[];
	try {
		names = await fsp.readdir(resolvedTarget);
	} catch (error) {
		if (isEnoentErr(error)) return;
		logger.warn(
			{ err: safeLogError(error), targetDir: resolvedTarget },
			"Не удалось очистить старые копии",
		);
		return;
	}

	for (const name of names) {
		if (
			!name ||
			name.includes("/") ||
			name.includes("\\") ||
			name.includes("..") ||
			path.basename(name) !== name
		) {
			continue;
		}
		const isClusterBackup =
			options.deleteBackups &&
			name.startsWith("dente_crm_backup_") &&
			name.endsWith(".sql.enc");
		const isTenantBackup =
			options.deleteBackups &&
			name.startsWith("org_") &&
			name.endsWith(".dentalbackup");
		const isOrphanPart = name.endsWith(".part");
		if (!isClusterBackup && !isTenantBackup && !isOrphanPart) continue;

		const full = path.resolve(resolvedTarget, name);
		if (!full.startsWith(`${allowedRootDir}${path.sep}`)) continue;
		const effectiveCutoff = isOrphanPart ? cutoffPartMs : cutoffBackupMs;
		try {
			const stat = await fsp.lstat(full);
			if (stat.isSymbolicLink() || !stat.isFile()) continue;
			if (stat.mtimeMs < effectiveCutoff) {
				await fsp.unlink(full);
			}
		} catch (unlinkErr) {
			if (!isEnoentErr(unlinkErr)) {
				logger.debug(
					{ err: safeLogError(unlinkErr), file: full },
					"Файл бэкапа уже удалён параллельно",
				);
			}
		}
	}
}

export async function pruneOldBackups(
	retentionDays = Number(process.env.DENTE_BACKUP_RETENTION_DAYS ?? 30),
	backupDir?: string | undefined,
): Promise<void> {
	if (!Number.isFinite(retentionDays) || retentionDays <= 0) return;
	const resolvedDir = path.resolve(backupDir?.trim() || backupsDirectory());
	const nowMs = Date.now();
	const cutoffBackupMs = nowMs - retentionDays * 24 * 60 * 60 * 1000;
	const cutoffPartMs = nowMs - ORPHAN_PART_RETENTION_MS;
	try {
		await pruneDirectoryEntries(resolvedDir, resolvedDir, cutoffBackupMs, cutoffPartMs, {
			deleteBackups: true,
		});
		await pruneDirectoryEntries(
			path.join(resolvedDir, "warm-standby"),
			resolvedDir,
			cutoffBackupMs,
			cutoffPartMs,
			{ deleteBackups: false },
		);
	} catch (error) {
		logger.warn(
			{ err: safeLogError(error) },
			"Не удалось очистить старые копии",
		);
	}
}
