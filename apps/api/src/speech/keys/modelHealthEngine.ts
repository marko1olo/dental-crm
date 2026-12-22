import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { ModelHealthRecord } from "./types.js";
import {
	sanitizeProviderErrorMessage,
	modelHealthFilePath,
} from "./keyHashing.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import { createApiLogger, safeLogError } from "../../observability/logger.js";

const logger = createApiLogger("speechModelHealthEngine");

const modelHealthByName = new Map<string, ModelHealthRecord>();
let modelHealthLoadedFromDisk = false;
let modelHealthPersistChain: Promise<void> = Promise.resolve();
let modelHealthPersistDirty = false;
let modelHealthPersistTimer: ReturnType<typeof setTimeout> | null = null;
const MODEL_HEALTH_PERSIST_DEBOUNCE_MS = 250;

function loadModelHealthFromDisk(): void {
	if (modelHealthLoadedFromDisk) return;
	modelHealthLoadedFromDisk = true;
	const filePath = modelHealthFilePath();
	if (!filePath || !existsSync(filePath)) return;
	try {
		const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
		if (isPlainRecord(parsed) && isPlainRecord(parsed.models)) {
			const now = Date.now();
			for (const [model, data] of Object.entries(parsed.models)) {
				if (isPlainRecord(data)) {
					const bannedUntil = Number(data.bannedUntil ?? 0);
					if (bannedUntil > now) {
						modelHealthByName.set(model, {
							bannedUntil,
							failures: Number(data.failures ?? 1),
							lastFailureAt:
								typeof data.lastFailureAt === "number" ? data.lastFailureAt : null,
							lastSuccessAt:
								typeof data.lastSuccessAt === "number" ? data.lastSuccessAt : null,
							lastError: data.lastError
								? sanitizeProviderErrorMessage(String(data.lastError))
								: null,
						});
					}
				}
			}
		}
	} catch (err) {
		logger.debug({ err: safeLogError(err), filePath }, "Failed to load model health cache; resetting");
		modelHealthByName.clear();
	}
}

async function flushModelHealthToDiskAsync(): Promise<void> {
	if (!modelHealthPersistDirty) return;
	modelHealthPersistDirty = false;
	const filePath = modelHealthFilePath();
	if (!filePath) return;
	try {
		const payload = {
			version: 1,
			savedAt: new Date().toISOString(),
			models: Object.fromEntries(modelHealthByName.entries()),
		};
		const serialized = `${JSON.stringify(payload, null, 2)}\n`;
		await mkdir(dirname(filePath), { recursive: true });
		await writeFile(filePath, serialized, "utf8");
	} catch (err) {
		// Non-fatal safety cache
		logger.debug({ err: safeLogError(err), filePath }, "Failed to persist model health cache (non-fatal)");
	}
}

function saveModelHealthToDisk(): void {
	loadModelHealthFromDisk();
	const filePath = modelHealthFilePath();
	if (!filePath) return;
	modelHealthPersistDirty = true;
	if (modelHealthPersistTimer) return;
	modelHealthPersistTimer = setTimeout(() => {
		modelHealthPersistTimer = null;
		modelHealthPersistChain = modelHealthPersistChain.then(
			() => flushModelHealthToDiskAsync(),
			() => flushModelHealthToDiskAsync(),
		);
	}, MODEL_HEALTH_PERSIST_DEBOUNCE_MS);
	if (typeof modelHealthPersistTimer.unref === "function") {
		modelHealthPersistTimer.unref();
	}
}

export function isModelBanned(modelName: string): boolean {
	loadModelHealthFromDisk();
	const health = modelHealthByName.get(modelName);
	if (!health) return false;
	const now = Date.now();
	if (health.bannedUntil <= now) {
		modelHealthByName.delete(modelName);
		return false;
	}
	return true;
}

export function getBannedModels(): Record<string, { bannedUntil: number; reason?: string | undefined }> {
	loadModelHealthFromDisk();
	const now = Date.now();
	const out: Record<string, { bannedUntil: number; reason?: string | undefined }> = {};
	for (const [name, h] of modelHealthByName.entries()) {
		if (h.bannedUntil > now) {
			out[name] = { bannedUntil: h.bannedUntil, reason: h.lastError ?? undefined };
		}
	}
	return out;
}

export function banModel(
	modelName: string,
	durationSeconds: number,
	reason?: string,
): void {
	loadModelHealthFromDisk();
	const health = modelHealthByName.get(modelName) ?? {
		bannedUntil: 0,
		failures: 0,
		lastFailureAt: null,
		lastSuccessAt: null,
		lastError: null,
	};
	health.bannedUntil = Date.now() + durationSeconds * 1000;
	health.failures += 1;
	health.lastFailureAt = Date.now();
	if (reason) health.lastError = sanitizeProviderErrorMessage(reason);
	modelHealthByName.set(modelName, health);
	saveModelHealthToDisk();
	logger.warn(
		{ modelName, durationSeconds, reason: reason ?? "unknown" },
		"Model banned",
	);
}

export function recordModelFailure(modelName: string, error: unknown): number {
	loadModelHealthFromDisk();
	const errLower = sanitizeProviderErrorMessage(
		error instanceof Error ? error.message : String(error ?? ""),
	).toLowerCase();

	const isNotFound = /\b404\b|not_?found|does not exist/i.test(errLower);
	if (isNotFound) {
		const banSec = 86400; // 24 hours
		banModel(modelName, banSec, "Model not found (404)");
		return banSec;
	}

	const health = modelHealthByName.get(modelName) ?? {
		bannedUntil: 0,
		failures: 0,
		lastFailureAt: null,
		lastSuccessAt: null,
		lastError: null,
	};

	const now = Date.now();
	let count = health.failures;
	if (health.lastFailureAt && now - health.lastFailureAt > 15 * 60 * 1000) {
		count = 0;
	}
	count += 1;

	// Progressive backoff: 60s for 1st transient 503 spike, 300s (5m) for 2nd, 1200s (20m) for persistent overload
	let banSec = 60;
	if (count === 2) banSec = 300;
	else if (count >= 3) banSec = 1200;

	health.failures = count;
	health.bannedUntil = now + banSec * 1000;
	health.lastFailureAt = now;
	health.lastError = sanitizeProviderErrorMessage(errLower);
	modelHealthByName.set(modelName, health);
	saveModelHealthToDisk();

	logger.warn(
		{ modelName, errorSample: errLower.slice(0, 100), failureCount: count, banSeconds: banSec },
		"Model failed and banned",
	);
	return banSec;
}

export function recordModelSuccess(modelName: string): void {
	loadModelHealthFromDisk();
	if (modelHealthByName.has(modelName)) {
		modelHealthByName.delete(modelName);
		saveModelHealthToDisk();
		logger.info({ modelName }, "Model answered successfully. Ban lifted.");
	}
}

export function filterActiveModelCascade(cascade: readonly string[]): string[] {
	loadModelHealthFromDisk();
	const active: string[] = [];
	const seen = new Set<string>();

	for (const m of cascade) {
		if (seen.has(m)) continue;
		seen.add(m);
		if (!isModelBanned(m)) {
			active.push(m);
		}
	}

	// If all models in cascade are banned, return the last model as safe fallback (better to try than silence)
	if (active.length === 0 && cascade.length > 0) {
		const fallbackModel = cascade[cascade.length - 1];
		return fallbackModel ? [fallbackModel] : [];
	}
	return active;
}

export function clearModelHealthMemoryForTests(): void {
	modelHealthByName.clear();
	modelHealthLoadedFromDisk = true;
	modelHealthPersistDirty = false;
	if (modelHealthPersistTimer) {
		clearTimeout(modelHealthPersistTimer);
		modelHealthPersistTimer = null;
	}
	const filePath = modelHealthFilePath();
	if (filePath && existsSync(filePath)) {
		try {
			unlinkSync(filePath);
		} catch (err) {
			logger.warn({ err: safeLogError(err), filePath }, "Failed to unlink model health test file");
		}
	}
}
