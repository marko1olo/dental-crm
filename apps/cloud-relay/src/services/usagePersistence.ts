/**
 * @file apps/cloud-relay/src/services/usagePersistence.ts
 * @description Persistent bounded store for gateway daily/monthly spend counters,
 * billing ledger summary, and revocation lists (licenses, devices, JWT/DGT1 jti).
 * Survives VPS restarts via atomic file snapshot in GATEWAY_STATE_DIR (zero native addons).
 */

import {
	closeSync,
	existsSync,
	fsyncSync,
	mkdirSync,
	openSync,
	readFileSync,
	renameSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { createRelayLogger, serializeRelayError, type RelayLogger } from "../logger.js";

export type RevocationKind = "license" | "device" | "jti";

export interface RevocationEntry {
	readonly kind: RevocationKind;
	readonly value: string;
	readonly reason: string;
	readonly revokedAtIso: string;
	readonly expiresAtMs: number | null;
}

export interface PersistedUsageState {
	readonly version: 1;
	readonly updatedAtIso: string;
	readonly dailyLicenseSpend: Record<string, number>;
	readonly monthlyLicenseSpend: Record<string, number>;
	readonly dailyGlobalSpend: Record<string, number>;
	readonly revocations: RevocationEntry[];
}

const revocationEntrySchema = z.object({
	kind: z.enum(["license", "device", "jti"]),
	value: z.string().min(1).max(256),
	reason: z.string().max(256).default("revoked"),
	revokedAtIso: z.string().min(10).max(64),
	expiresAtMs: z.number().finite().nullable(),
});

const persistedStateSchema = z.object({
	version: z.literal(1),
	updatedAtIso: z.string(),
	dailyLicenseSpend: z.record(z.number().nonnegative()),
	monthlyLicenseSpend: z.record(z.number().nonnegative()),
	dailyGlobalSpend: z.record(z.number().nonnegative()),
	revocations: z.array(revocationEntrySchema),
});

export interface UsagePersistenceConfig {
	readonly stateDir?: string | undefined;
	readonly fileName?: string | undefined;
	readonly maxDailyKeys?: number | undefined;
	readonly maxMonthlyKeys?: number | undefined;
	readonly maxRevocations?: number | undefined;
	readonly flushDebounceMs?: number | undefined;
	readonly nowFn?: (() => number) | undefined;
	readonly logger?: RelayLogger | undefined;
}

const DEFAULT_MAX_DAILY_KEYS = 50_000;
const DEFAULT_MAX_MONTHLY_KEYS = 50_000;
const DEFAULT_MAX_REVOCATIONS = 25_000;
const DEFAULT_STATE_FILE_NAME = "gateway-state-v1.json";

function pruneOldestNumericEntries(target: Map<string, number>, maxEntries: number): void {
	while (target.size > maxEntries) {
		const oldest = target.keys().next();
		if (oldest.done) break;
		target.delete(oldest.value);
	}
}

export class UsagePersistenceStore {
	private readonly stateFilePath: string | null;
	private readonly maxDailyKeys: number;
	private readonly maxMonthlyKeys: number;
	private readonly maxRevocations: number;
	private readonly flushDebounceMs: number;
	private readonly nowFn: () => number;
	private readonly logger: RelayLogger;

	private readonly dailyLicenseSpend = new Map<string, number>();
	private readonly monthlyLicenseSpend = new Map<string, number>();
	private readonly dailyGlobalSpend = new Map<string, number>();
	private readonly revocations = new Map<string, RevocationEntry>();

	private flushTimer: NodeJS.Timeout | null = null;
	private flushChain: Promise<void> = Promise.resolve();
	private flushSeq = 0;
	private dirty = false;
	private healthy = true;
	private quarantined = false;

	constructor(config: UsagePersistenceConfig = {}, options?: { readonly skipSyncLoad?: boolean | undefined }) {
		const resolvedDir = config.stateDir?.trim() || process.env.GATEWAY_STATE_DIR?.trim() || "";
		this.stateFilePath = resolvedDir
			? path.join(resolvedDir, config.fileName ?? DEFAULT_STATE_FILE_NAME)
			: null;
		this.maxDailyKeys = Math.max(100, config.maxDailyKeys ?? DEFAULT_MAX_DAILY_KEYS);
		this.maxMonthlyKeys = Math.max(100, config.maxMonthlyKeys ?? DEFAULT_MAX_MONTHLY_KEYS);
		this.maxRevocations = Math.max(100, config.maxRevocations ?? DEFAULT_MAX_REVOCATIONS);
		this.flushDebounceMs = Math.max(0, config.flushDebounceMs ?? 250);
		this.nowFn = config.nowFn ?? Date.now;
		this.logger = config.logger ?? createRelayLogger({ service: "usage-persistence", silent: true });

		if (this.stateFilePath && !options?.skipSyncLoad) {
			this.loadFromDisk();
		}
	}

	public static async open(config: UsagePersistenceConfig = {}): Promise<UsagePersistenceStore> {
		const store = new UsagePersistenceStore(config, { skipSyncLoad: true });
		if (store.stateFilePath) {
			await store.loadFromDiskAsync();
		}
		return store;
	}

	private revocationKey(kind: RevocationKind, value: string): string {
		return `${kind}:${value}`;
	}

	public isEnabled(): boolean {
		return this.stateFilePath !== null;
	}

	public isHealthy(): boolean {
		return this.healthy;
	}

	public isQuarantined(): boolean {
		return this.quarantined;
	}

	public getStateFilePath(): string | null {
		return this.stateFilePath;
	}

	private quarantineCorruptStateFile(reason: string): void {
		if (!this.stateFilePath) return;
		this.healthy = false;
		this.quarantined = true;
		const corruptPath = `${this.stateFilePath}.corrupt.${this.nowFn()}`;
		try {
			if (existsSync(this.stateFilePath)) {
				renameSync(this.stateFilePath, corruptPath);
			}
			this.logger.error(
				{ filePath: this.stateFilePath, corruptPath, reason },
				"Quarantined corrupt gateway state file; refusing to overwrite with empty state",
			);
		} catch (renameErr) {
			this.logger.error(
				{ err: serializeRelayError(renameErr), filePath: this.stateFilePath, corruptPath, reason },
				"Failed to rename corrupt gateway state file during quarantine",
			);
		}
	}

	private async quarantineCorruptStateFileAsync(reason: string): Promise<void> {
		if (!this.stateFilePath) return;
		this.healthy = false;
		this.quarantined = true;
		const corruptPath = `${this.stateFilePath}.corrupt.${this.nowFn()}`;
		try {
			await fsp.rename(this.stateFilePath, corruptPath);
			this.logger.error(
				{ filePath: this.stateFilePath, corruptPath, reason },
				"Quarantined corrupt gateway state file; refusing to overwrite with empty state",
			);
		} catch (renameErr) {
			this.logger.error(
				{ err: serializeRelayError(renameErr), filePath: this.stateFilePath, corruptPath, reason },
				"Failed to rename corrupt gateway state file during quarantine",
			);
		}
	}

	private applyParsedState(data: PersistedUsageState): void {
		const nowMs = this.nowFn();
		for (const [k, v] of Object.entries(data.dailyLicenseSpend)) {
			this.dailyLicenseSpend.set(k, v);
		}
		for (const [k, v] of Object.entries(data.monthlyLicenseSpend)) {
			this.monthlyLicenseSpend.set(k, v);
		}
		for (const [k, v] of Object.entries(data.dailyGlobalSpend)) {
			this.dailyGlobalSpend.set(k, v);
		}
		for (const entry of data.revocations) {
			if (entry.expiresAtMs !== null && entry.expiresAtMs <= nowMs) {
				continue;
			}
			this.revocations.set(this.revocationKey(entry.kind, entry.value), entry);
		}
		this.prune();
		this.healthy = true;
		this.quarantined = false;
	}

	private async loadFromDiskAsync(): Promise<void> {
		if (!this.stateFilePath) return;
		try {
			const dir = path.dirname(this.stateFilePath);
			await fsp.mkdir(dir, { recursive: true, mode: 0o700 });
			let raw: string;
			try {
				raw = await fsp.readFile(this.stateFilePath, "utf8");
			} catch (readErr) {
				if (
					typeof readErr === "object" &&
					readErr !== null &&
					Reflect.get(readErr, "code") === "ENOENT"
				) {
					this.healthy = true;
					this.quarantined = false;
					return;
				}
				throw readErr;
			}
			const parsedJson: unknown = JSON.parse(raw);
			const parsed = persistedStateSchema.safeParse(parsedJson);
			if (!parsed.success) {
				await this.quarantineCorruptStateFileAsync("schema_validation_failed");
				return;
			}
			this.applyParsedState(parsed.data);
		} catch (err) {
			this.logger.error(
				{ err: serializeRelayError(err), filePath: this.stateFilePath },
				"Failed to load gateway persistence state from disk",
			);
			await this.quarantineCorruptStateFileAsync("read_or_json_parse_failed");
		}
	}

	private loadFromDisk(): void {
		if (!this.stateFilePath) return;
		try {
			const dir = path.dirname(this.stateFilePath);
			if (!existsSync(dir)) {
				mkdirSync(dir, { recursive: true, mode: 0o700 });
			}
			if (!existsSync(this.stateFilePath)) {
				this.healthy = true;
				this.quarantined = false;
				return;
			}
			const raw = readFileSync(this.stateFilePath, "utf8");
			const parsedJson: unknown = JSON.parse(raw);
			const parsed = persistedStateSchema.safeParse(parsedJson);
			if (!parsed.success) {
				this.quarantineCorruptStateFile("schema_validation_failed");
				return;
			}
			this.applyParsedState(parsed.data);
		} catch (err) {
			this.logger.error(
				{ err: serializeRelayError(err), filePath: this.stateFilePath },
				"Failed to load gateway persistence state from disk",
			);
			this.quarantineCorruptStateFile("read_or_json_parse_failed");
		}
	}

	public getDailyLicenseSpend(licenseDayKey: string): number {
		return this.dailyLicenseSpend.get(licenseDayKey) ?? 0;
	}

	public getMonthlyLicenseSpend(licenseMonthKey: string): number {
		return this.monthlyLicenseSpend.get(licenseMonthKey) ?? 0;
	}

	public getDailyGlobalSpend(dayKey: string): number {
		return this.dailyGlobalSpend.get(dayKey) ?? 0;
	}

	public addSpend(input: {
		readonly licenseId: string;
		readonly dayKey: string;
		readonly monthKey: string;
		readonly costMicroUsd: number;
	}): {
		readonly licenseDailyMicroUsd: number;
		readonly licenseMonthlyMicroUsd: number;
		readonly globalDailyMicroUsd: number;
	} {
		const delta = Math.max(0, Math.trunc(input.costMicroUsd));
		const dailyKey = `${input.licenseId}:${input.dayKey}`;
		const monthlyKey = `${input.licenseId}:${input.monthKey}`;

		const nextLicenseDaily = (this.dailyLicenseSpend.get(dailyKey) ?? 0) + delta;
		const nextLicenseMonthly = (this.monthlyLicenseSpend.get(monthlyKey) ?? 0) + delta;
		const nextGlobalDaily = (this.dailyGlobalSpend.get(input.dayKey) ?? 0) + delta;

		this.dailyLicenseSpend.delete(dailyKey);
		this.dailyLicenseSpend.set(dailyKey, nextLicenseDaily);
		this.monthlyLicenseSpend.delete(monthlyKey);
		this.monthlyLicenseSpend.set(monthlyKey, nextLicenseMonthly);
		this.dailyGlobalSpend.delete(input.dayKey);
		this.dailyGlobalSpend.set(input.dayKey, nextGlobalDaily);

		pruneOldestNumericEntries(this.dailyLicenseSpend, this.maxDailyKeys);
		pruneOldestNumericEntries(this.monthlyLicenseSpend, this.maxMonthlyKeys);
		pruneOldestNumericEntries(this.dailyGlobalSpend, 64);

		this.scheduleFlush();
		return {
			licenseDailyMicroUsd: nextLicenseDaily,
			licenseMonthlyMicroUsd: nextLicenseMonthly,
			globalDailyMicroUsd: nextGlobalDaily,
		};
	}

	public addRevocation(input: {
		readonly kind: RevocationKind;
		readonly value: string;
		readonly reason?: string | undefined;
		readonly ttlMs?: number | undefined;
	}): RevocationEntry {
		const nowMs = this.nowFn();
		const value = input.value.trim();
		const expiresAtMs =
			typeof input.ttlMs === "number" && input.ttlMs > 0 ? nowMs + Math.trunc(input.ttlMs) : null;
		const entry: RevocationEntry = {
			kind: input.kind,
			value,
			reason: (input.reason ?? "revoked").slice(0, 256),
			revokedAtIso: new Date(nowMs).toISOString(),
			expiresAtMs,
		};
		const key = this.revocationKey(input.kind, value);
		this.revocations.delete(key);
		this.revocations.set(key, entry);
		this.prune(nowMs);
		// Security-critical revocations MUST be durably fsynced before returning so
		// revoked licenses/devices/DGT1 jti can never resurrect after a restart.
		this.flushSync();
		return entry;
	}

	public removeRevocation(kind: RevocationKind, value: string): boolean {
		const removed = this.revocations.delete(this.revocationKey(kind, value.trim()));
		if (removed) {
			this.flushSync();
		}
		return removed;
	}

	public isRevoked(kind: RevocationKind, value: string | undefined | null): boolean {
		if (!value) return false;
		const key = this.revocationKey(kind, value.trim());
		const entry = this.revocations.get(key);
		if (!entry) return false;
		if (entry.expiresAtMs !== null && entry.expiresAtMs <= this.nowFn()) {
			this.revocations.delete(key);
			this.scheduleFlush();
			return false;
		}
		return true;
	}

	public listRevocations(): readonly RevocationEntry[] {
		this.prune();
		return Array.from(this.revocations.values());
	}

	public getRevocationCount(): number {
		this.prune();
		return this.revocations.size;
	}

	public prune(nowMs = this.nowFn()): void {
		for (const [k, entry] of this.revocations.entries()) {
			if (entry.expiresAtMs !== null && entry.expiresAtMs <= nowMs) {
				this.revocations.delete(k);
			}
		}
		while (this.revocations.size > this.maxRevocations) {
			const oldest = this.revocations.keys().next();
			if (oldest.done) break;
			this.revocations.delete(oldest.value);
		}
	}

	private buildSnapshotJson(): string {
		this.prune();
		const snapshot: PersistedUsageState = {
			version: 1,
			updatedAtIso: new Date(this.nowFn()).toISOString(),
			dailyLicenseSpend: Object.fromEntries(this.dailyLicenseSpend.entries()),
			monthlyLicenseSpend: Object.fromEntries(this.monthlyLicenseSpend.entries()),
			dailyGlobalSpend: Object.fromEntries(this.dailyGlobalSpend.entries()),
			revocations: Array.from(this.revocations.values()),
		};
		return JSON.stringify(snapshot);
	}

	private scheduleFlush(): void {
		this.dirty = true;
		if (!this.stateFilePath) return;
		if (this.flushDebounceMs === 0) {
			void this.flush();
			return;
		}
		if (this.flushTimer) return;
		const timer = setTimeout(() => {
			this.flushTimer = null;
			void this.flush();
		}, this.flushDebounceMs);
		timer.unref();
		this.flushTimer = timer;
	}

	public flush(): Promise<void> {
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = null;
		}
		if (!this.stateFilePath) {
			this.dirty = false;
			return this.flushChain;
		}
		if (this.quarantined) {
			this.logger.warn(
				{ filePath: this.stateFilePath },
				"Skipping gateway state flush while store is quarantined after corrupt disk state",
			);
			return this.flushChain;
		}
		const targetPath = this.stateFilePath;
		const payload = this.buildSnapshotJson();
		this.flushSeq += 1;
		const tmpPath = `${targetPath}.${process.pid}.${this.flushSeq}.tmp`;

		const run = async (): Promise<void> => {
			let handle: fsp.FileHandle | null = null;
			try {
				await fsp.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
				handle = await fsp.open(tmpPath, "w", 0o600);
				await handle.writeFile(payload, "utf8");
				await handle.sync();
				await handle.close();
				handle = null;
				await fsp.rename(tmpPath, targetPath);
				this.dirty = false;
				this.healthy = true;
			} catch (err) {
				if (handle) {
					await handle.close().catch((closeErr: unknown) => {
						this.logger.debug(
							{ err: serializeRelayError(closeErr), tmpPath },
							"Failed to close temp gateway state file handle",
						);
					});
				}
				await fsp.unlink(tmpPath).catch((unlinkErr: unknown) => {
					this.logger.debug(
						{ err: serializeRelayError(unlinkErr), tmpPath },
						"Failed to remove temp gateway state file after write error",
					);
				});
				this.healthy = false;
				this.logger.warn(
					{ err: serializeRelayError(err), filePath: targetPath },
					"Failed to persist gateway state snapshot asynchronously",
				);
			}
		};

		this.flushChain = this.flushChain.then(run, run);
		return this.flushChain;
	}

	public flushSync(): void {
		if (this.flushTimer) {
			clearTimeout(this.flushTimer);
			this.flushTimer = null;
		}
		if (!this.stateFilePath) {
			this.dirty = false;
			return;
		}
		if (this.quarantined) {
			this.logger.warn(
				{ filePath: this.stateFilePath },
				"Skipping gateway state flush while store is quarantined after corrupt disk state",
			);
			return;
		}
		const payload = this.buildSnapshotJson();
		this.flushSeq += 1;
		const tmpPath = `${this.stateFilePath}.${process.pid}.${this.flushSeq}.tmp`;
		let fd: number | null = null;
		try {
			const dir = path.dirname(this.stateFilePath);
			if (!existsSync(dir)) {
				mkdirSync(dir, { recursive: true, mode: 0o700 });
			}
			fd = openSync(tmpPath, "w", 0o600);
			writeFileSync(fd, payload, "utf8");
			fsyncSync(fd);
			closeSync(fd);
			fd = null;
			renameSync(tmpPath, this.stateFilePath);
			this.dirty = false;
			this.healthy = true;
		} catch (err) {
			if (fd !== null) {
				try {
					closeSync(fd);
				} catch (closeErr) {
					this.logger.debug(
						{ err: serializeRelayError(closeErr), tmpPath },
						"Failed to close temp gateway state fd",
					);
				}
			}
			if (existsSync(tmpPath)) {
				try {
					unlinkSync(tmpPath);
				} catch (unlinkErr) {
					this.logger.debug(
						{ err: serializeRelayError(unlinkErr), tmpPath },
						"Failed to unlink temp gateway state file",
					);
				}
			}
			this.healthy = false;
			this.logger.warn(
				{ err: serializeRelayError(err), filePath: this.stateFilePath },
				"Failed to persist gateway state snapshot to disk",
			);
		}
	}

	public async closeAsync(): Promise<void> {
		if (this.dirty || this.flushTimer) {
			await this.flush();
			return;
		}
		await this.flushChain;
	}

	public close(): void {
		if (this.dirty || this.flushTimer) {
			this.flushSync();
		}
	}
}
