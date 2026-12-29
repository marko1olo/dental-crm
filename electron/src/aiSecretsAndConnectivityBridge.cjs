/**
 * @file electron/src/aiSecretsAndConnectivityBridge.cjs
 * @description Sealed DPAPI/KeyRing store strictly for OPTIONAL clinic-provided BYOK keys
 * and short-lived device/session tokens (0 platform provider keys ever bundled in client;
 * 0 plaintext keys ever exposed to renderer or logs).
 * Also provides isolated on-device STT directory resolver (`app_data/models/stt/`, outside backups & updater slots)
 * and online connectivity recovery watcher triggering live ModelManifestV2 sync.
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { createDesktopLogger } = require("./desktopLogger.cjs");
const { DEFAULT_LOCAL_LOOPBACK_API_PORT } = require("./supervisorRuntimeHelpers.cjs");

const logger = createDesktopLogger("AiSecretsBridge");
const AI_KEYS_FILE_NAME = "ai-sealed-keys.dpapi.bin";
const AI_KEYS_MAGIC = Buffer.from("DENTEAI1", "ascii");
const MODE_DPAPI = 1;
const MODE_DI = 2;

const PROVIDER_ENV_VAR_MAP = {
	gemini: "GEMINI_API_KEY",
	google: "GEMINI_API_KEY",
	openai: "OPENAI_API_KEY",
	anthropic: "ANTHROPIC_API_KEY",
	groq: "GROQ_API_KEY",
	agentrouter: "AGENTROUTER_API_KEY",
	openrouter: "OPENROUTER_API_KEY",
	modular: "MODULAR_CLOUD_API_KEYS",
	cloptima: "CLOPTIMA_AI_TOKENS",
	dl_new: "DL_NEW_API_KEYS",
	yandex: "YANDEX_API_KEY",
	gigachat: "GIGACHAT_API_KEY",
};

const EXTRA_PLATFORM_ENV_KEYS_TO_SCRUB = [
	"GEMINI_API_KEYS",
	"GOOGLE_API_KEY",
	"GOOGLE_API_KEYS",
	"GROQ_API_KEYS",
	"AGENTROUTER_API_KEYS",
	"MODULAR_CLOUD_API_KEY",
	"MODULAR_CLOUD_API_KEYS",
	"CLOPTIMA_AI_TOKEN",
	"CLOPTIMA_AI_TOKENS",
	"DL_NEW_API_KEY",
	"DL_NEW_API_KEYS",
	"KEENABLE_API_KEY",
	"KEENABLE_API_KEYS",
	"TAVILY_API_KEY",
	"YANDEX_FOLDER_ID",
	"YANDEX_IAM_TOKEN",
	"YANDEX_OAUTH_TOKEN",
	"SALUTESPEECH_API_KEY",
	"SBER_SALUTESPEECH_AUTH_KEY",
	"DEEPGRAM_API_KEY",
	"CLOUDFLARE_API_TOKEN",
	"DENTAL_SPEECH_POLISH_API_KEY",
];

const PLATFORM_ENV_KEYS_TO_SCRUB = new Set([
	...Object.values(PROVIDER_ENV_VAR_MAP),
	...EXTRA_PLATFORM_ENV_KEYS_TO_SCRUB,
]);

/**
 * Removes inherited platform AI/STT provider env vars without mutating sourceEnv.
 * Matches case-insensitively to prevent Windows lowercase env key leaks when spread into plain objects.
 */
function scrubPlatformProviderEnvKeys(sourceEnv = process.env) {
	const env = {};
	const scrubbedKeys = [];
	if (!sourceEnv || typeof sourceEnv !== "object") {
		return { env, scrubbedKeys };
	}
	for (const [key, value] of Object.entries(sourceEnv)) {
		if (PLATFORM_ENV_KEYS_TO_SCRUB.has(key.toUpperCase())) {
			scrubbedKeys.push(key);
			continue;
		}
		env[key] = value;
	}
	return { env, scrubbedKeys };
}

function isDirectByokFallbackAllowed(options = {}) {
	const raw =
		options.allowDirectFallback ??
		options.env?.DENTE_AI_ALLOW_DIRECT_FALLBACK ??
		process.env.DENTE_AI_ALLOW_DIRECT_FALLBACK;
	return raw === true || raw === "1" || String(raw || "").trim().toLowerCase() === "true";
}

function resolveAiGatewayEnvDefaults(options = {}) {
	const sourceEnv = options.env || process.env;
	const gatewayUrl = String(
		options.aiGatewayUrl ?? sourceEnv.DENTE_AI_GATEWAY_URL ?? "",
	).trim();
	const allowDirect = isDirectByokFallbackAllowed({
		allowDirectFallback: options.allowDirectFallback,
		env: sourceEnv,
	});
	return {
		...(gatewayUrl ? { DENTE_AI_GATEWAY_URL: gatewayUrl } : {}),
		DENTE_AI_ALLOW_DIRECT_FALLBACK: allowDirect ? "1" : "0",
	};
}

function resolveElectronSafeStorage(overrideSafeStorage) {
	if (overrideSafeStorage !== undefined) return overrideSafeStorage;
	try {
		const electronMod = require("electron");
		return electronMod?.safeStorage || null;
	} catch (err) {
		logger.debug("electron.safeStorage unavailable", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function resolveElectronNet(overrideNet) {
	if (overrideNet !== undefined) return overrideNet;
	try {
		const electronMod = require("electron");
		return electronMod?.net || null;
	} catch (err) {
		logger.debug("electron.net unavailable", {
			error: err instanceof Error ? err.message : String(err),
		});
		return null;
	}
}

function resolveCryptoBackend(options = {}) {
	if (options.cryptoBackend) {
		return options.cryptoBackend;
	}
	const safeStorage = resolveElectronSafeStorage(options.safeStorage);
	if (
		safeStorage &&
		typeof safeStorage.isEncryptionAvailable === "function" &&
		safeStorage.isEncryptionAvailable()
	) {
		return {
			mode: MODE_DPAPI,
			encryptText(plaintext) {
				const out = safeStorage.encryptString(plaintext);
				return Buffer.isBuffer(out) ? out : Buffer.from(out);
			},
			decryptText(cipherBuffer) {
				return safeStorage.decryptString(
					Buffer.isBuffer(cipherBuffer) ? cipherBuffer : Buffer.from(cipherBuffer),
				);
			},
		};
	}
	return null;
}

function resolveDesktopSttModelsDir(userDataDir) {
	const baseDir = userDataDir
		? path.resolve(userDataDir)
		: path.resolve(process.cwd(), ".dente-desktop-data");
	return path.join(baseDir, "app_data", "models", "stt");
}

function resolveDesktopAppDataDir(userDataDir) {
	const baseDir = userDataDir
		? path.resolve(userDataDir)
		: path.resolve(process.cwd(), ".dente-desktop-data");
	return path.join(baseDir, "app_data");
}

function getSealedAiKeysFilePath(userDataDir) {
	if (!userDataDir || typeof userDataDir !== "string") {
		throw new Error("userDataDir is required for sealed AI key storage");
	}
	return path.join(path.resolve(userDataDir), AI_KEYS_FILE_NAME);
}

function scrubSecretLikeText(rawText) {
	return String(rawText || "")
		.replace(/([?&](?:key|api[_-]?key|access[_-]?token|auth[_-]?token|token|secret)=)([^&#\s"']+)/gi, "$1[REDACTED]")
		.replace(/\b(x-goog-api-key|x-api-key|x-dente-agent-token)\s*[:=]\s*(?:"[^"]*"|'[^']*'|[^\s,;'"}\]]+)/gi, "$1=[REDACTED]")
		.replace(
			/(?<![A-Za-z0-9_-])(?:sk-mod-o-[A-Za-z0-9]+-[A-Fa-f0-9]+|clop_vk_[A-Za-z0-9_-]{8,}|dl_sk_[A-Za-z0-9_-]{8,}|keen_[A-Za-z0-9_-]{8,}|AQ\.[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{10,}|sk-(?:proj-|ant-)?[0-9A-Za-z_-]{10,}|gsk_[0-9A-Za-z_-]{10,}|tvly-[A-Za-z0-9_-]{10,}|ghp_[A-Za-z0-9]{20,})/g,
			"[REDACTED_KEY]",
		)
		.replace(/\bBearer\s+\S+/gi, "Bearer [REDACTED]");
}

function maskFingerprint(rawKey) {
	const trimmed = String(rawKey || "").trim();
	if (trimmed.length <= 8) return "****";
	return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

function sealRecordsMap(recordsMap, backend) {
	const json = JSON.stringify(recordsMap);
	const cipher = backend.encryptText(json);
	const modeByte = Buffer.from([backend.mode ?? MODE_DI]);
	return Buffer.concat([AI_KEYS_MAGIC, modeByte, cipher]);
}

function unsealRecordsMap(fileBytes, backend) {
	if (!Buffer.isBuffer(fileBytes) || fileBytes.length <= AI_KEYS_MAGIC.length + 1) {
		throw new Error("Sealed AI keys file is corrupted");
	}
	if (!fileBytes.subarray(0, AI_KEYS_MAGIC.length).equals(AI_KEYS_MAGIC)) {
		throw new Error("Sealed AI keys magic mismatch");
	}
	const storedMode = fileBytes[AI_KEYS_MAGIC.length];
	const expectedMode = backend.mode ?? MODE_DI;
	if (storedMode !== expectedMode) {
		throw new Error(`Sealed AI keys encryption mode mismatch (file=${storedMode}, active=${expectedMode})`);
	}
	const payload = fileBytes.subarray(AI_KEYS_MAGIC.length + 1);
	const plaintext = backend.decryptText(payload);
	const parsed = JSON.parse(plaintext);
	return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
}

function readRawKeyMapSafe(userDataDir, options = {}) {
	if (!userDataDir) return {};
	const filePath = getSealedAiKeysFilePath(userDataDir);
	if (!fs.existsSync(filePath)) return {};
	const backend = resolveCryptoBackend(options);
	if (!backend) {
		throw new Error(
			"Windows DPAPI (electron.safeStorage) недоступен: расшифровка ключей заблокирована.",
		);
	}
	const bytes = fs.readFileSync(filePath);
	return unsealRecordsMap(bytes, backend);
}

function writeRawKeyMapAtomic(userDataDir, map, options = {}) {
	const backend = resolveCryptoBackend(options);
	if (!backend) {
		throw new Error(
			"Windows DPAPI (electron.safeStorage) недоступен: сохранение ключей в открытом виде запрещено.",
		);
	}
	const filePath = getSealedAiKeysFilePath(userDataDir);
	fs.mkdirSync(path.dirname(filePath), { recursive: true });
	const sealed = sealRecordsMap(map, backend);
	const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${crypto.randomBytes(6).toString("hex")}.tmp`;
	let fd = null;
	try {
		fd = fs.openSync(tmpPath, "w", 0o600);
		fs.writeSync(fd, sealed, 0, sealed.length, 0);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = null;
		fs.renameSync(tmpPath, filePath);
	} catch (err) {
		if (fd !== null) {
			try {
				fs.closeSync(fd);
			} catch (closeErr) {
				logger.warn("Failed to close sealed AI keys temp descriptor", {
					error: scrubSecretLikeText(closeErr instanceof Error ? closeErr.message : String(closeErr)),
				});
			}
		}
		if (fs.existsSync(tmpPath)) {
			try {
				fs.unlinkSync(tmpPath);
			} catch (unlinkErr) {
				logger.warn("Failed to remove orphaned sealed AI keys temp file", {
					tmpPath,
					error: scrubSecretLikeText(unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr)),
				});
			}
		}
		throw err;
	}
}

function saveSealedAiProviderKey(input, options = {}) {
	const userDataDir = options.userDataDir || input?.userDataDir;
	const providerId = String(input?.providerId || "").trim().toLowerCase();
	const apiKey = String(input?.apiKey || "").trim();
	if (!providerId) {
		throw new Error("providerId is required");
	}
	if (apiKey.length < 6) {
		throw new Error("apiKey is too short");
	}
	const current = readRawKeyMapSafe(userDataDir, options);
	const fingerprint = maskFingerprint(apiKey);
	const sha256Prefix = crypto.createHash("sha256").update(apiKey).digest("hex").slice(0, 12);
	const updatedAt = new Date().toISOString();
	current[providerId] = {
		providerId,
		apiKey,
		fingerprint,
		sha256Prefix,
		updatedAt,
	};
	writeRawKeyMapAtomic(userDataDir, current, options);
	// NEVER return apiKey plaintext to caller / renderer!
	return {
		ok: true,
		providerId,
		configured: true,
		fingerprint,
		updatedAt,
	};
}

function deleteSealedAiProviderKey(providerId, options = {}) {
	const userDataDir = options.userDataDir;
	const normalized = String(providerId || "").trim().toLowerCase();
	if (!userDataDir || !normalized) return { ok: false, removed: false };
	const current = readRawKeyMapSafe(userDataDir, options);
	if (!(normalized in current)) {
		return { ok: true, removed: false };
	}
	delete current[normalized];
	writeRawKeyMapAtomic(userDataDir, current, options);
	return { ok: true, removed: true };
}

function getSealedAiProviderKeyStatuses(options = {}) {
	const userDataDir = options.userDataDir;
	if (!userDataDir) {
		return { configuredCount: 0, providers: [] };
	}
	try {
		const map = readRawKeyMapSafe(userDataDir, options);
		const providers = Object.values(map).map((entry) => ({
			providerId: String(entry.providerId || ""),
			configured: true,
			fingerprint: String(entry.fingerprint || "****"),
			updatedAt: String(entry.updatedAt || ""),
		}));
		return {
			configuredCount: providers.length,
			providers,
		};
	} catch (err) {
		return {
			configuredCount: 0,
			providers: [],
			error: scrubSecretLikeText(err instanceof Error ? err.message : String(err)),
		};
	}
}

function loadSealedAiKeysForServerEnv(userDataDir, options = {}) {
	if (!userDataDir) return {};
	try {
		const filePath = getSealedAiKeysFilePath(userDataDir);
		if (!fs.existsSync(filePath)) return {};
		const map = readRawKeyMapSafe(userDataDir, options);
		const envPatch = {};
		for (const [providerId, entry] of Object.entries(map)) {
			const envVar = PROVIDER_ENV_VAR_MAP[providerId];
			if (envVar && entry && typeof entry.apiKey === "string" && entry.apiKey.trim()) {
				envPatch[envVar] = entry.apiKey.trim();
			}
		}
		return envPatch;
	} catch (err) {
		logger.warn("Failed to decrypt sealed BYOK keys for API childEnv", {
			error: scrubSecretLikeText(err instanceof Error ? err.message : String(err)),
		});
		return {};
	}
}

async function triggerLoopbackManifestSync(options = {}) {
	const loopbackUrl = String(options.loopbackUrl || `http://127.0.0.1:${DEFAULT_LOCAL_LOOPBACK_API_PORT}`).replace(/\/+$/, "");
	const fetchImpl = options.fetchFn || globalThis.fetch;
	if (typeof fetchImpl !== "function") {
		return { synced: false, errorCode: "fetch_unavailable" };
	}
	const headers = {
		"Content-Type": "application/json",
		Accept: "application/json",
		...(options.authToken ? { Authorization: `Bearer ${options.authToken}` } : {}),
		...(options.clinicToken ? { "x-dente-clinic-token": options.clinicToken } : {}),
	};
	try {
		const res = await fetchImpl(`${loopbackUrl}/api/ai/models/network-online`, {
			method: "POST",
			headers,
			body: JSON.stringify({}),
			signal: AbortSignal.timeout(8_000),
		});
		if (!res.ok) {
			return { synced: false, httpStatus: res.status };
		}
		const body = await res.json();
		return body && typeof body === "object" ? body : { synced: true };
	} catch (err) {
		return {
			synced: false,
			errorCode: "loopback_unreachable",
			errorMessage: scrubSecretLikeText(err instanceof Error ? err.message : String(err)),
		};
	}
}

function createOnlineManifestSyncWatcher(options = {}) {
	let lastOnline = null;
	let timer = null;
	let inFlight = false;
	let stopped = false;
	const minIntervalMs = options.allowShortIntervalForTest ? 10 : 5_000;
	const intervalMs = Math.max(minIntervalMs, Number(options.intervalMs) || 30_000);
	const probeOnline =
		typeof options.probeOnlineFn === "function"
			? options.probeOnlineFn
			: async () => {
					const netMod = resolveElectronNet(options.net);
					if (netMod && typeof netMod.isOnline === "function") {
						return Boolean(netMod.isOnline());
					}
					return true;
				};

	async function checkOnce() {
		if (inFlight) {
			return {
				online: Boolean(lastOnline),
				triggeredSync: false,
				skipped: true,
				reason: "in_flight",
			};
		}
		inFlight = true;
		try {
			let nowOnline = false;
			try {
				nowOnline = Boolean(await probeOnline());
			} catch (err) {
				logger.debug("Connectivity probe failed", {
					error: err instanceof Error ? err.message : String(err),
				});
				nowOnline = false;
			}
			if (stopped) {
				return { online: nowOnline, triggeredSync: false, skipped: true, reason: "stopped" };
			}
			const transitionedToOnline =
				nowOnline && (lastOnline === false || lastOnline === null);
			let syncOk = true;
			if (transitionedToOnline && typeof options.onOnlineRecovered === "function") {
				try {
					const res = await options.onOnlineRecovered();
					if (res && typeof res === "object" && res.synced === false) {
						syncOk = false;
					}
				} catch (syncErr) {
					syncOk = false;
					logger.warn("Online manifest recovery callback failed (non-fatal)", {
						error: syncErr instanceof Error ? syncErr.message : String(syncErr),
					});
				}
			} else if (transitionedToOnline && options.loopbackUrl) {
				const res = await triggerLoopbackManifestSync(options);
				if (!res || res.synced === false) {
					syncOk = false;
				}
			}
			if (!stopped && transitionedToOnline && typeof options.onWanRecovered === "function") {
				try {
					await options.onWanRecovered();
				} catch (wanErr) {
					logger.warn("WAN recovery callback failed (non-fatal)", {
						error: wanErr instanceof Error ? wanErr.message : String(wanErr),
					});
				}
			}
			// Only latch online if sync succeeded (or not triggered) so transient API startup failure retries on next tick
			if (!nowOnline || !transitionedToOnline || syncOk) {
				lastOnline = nowOnline;
			}
			return { online: nowOnline, triggeredSync: transitionedToOnline && syncOk };
		} finally {
			inFlight = false;
		}
	}

	return {
		checkOnce,
		start() {
			if (timer) return;
			stopped = false;
			void checkOnce().catch((err) => {
				logger.warn("Initial online manifest sync tick failed", {
					error: err instanceof Error ? err.message : String(err),
				});
			});
			timer = setInterval(() => {
				if (stopped || inFlight) return;
				void checkOnce().catch((err) => {
					logger.warn("Periodic online manifest sync tick failed", {
						error: err instanceof Error ? err.message : String(err),
					});
				});
			}, intervalMs);
			if (typeof timer.unref === "function") {
				timer.unref();
			}
		},
		stop() {
			stopped = true;
			if (timer) {
				clearInterval(timer);
				timer = null;
			}
		},
	};
}

module.exports = {
	AI_KEYS_FILE_NAME,
	PLATFORM_ENV_KEYS_TO_SCRUB,
	scrubPlatformProviderEnvKeys,
	isDirectByokFallbackAllowed,
	resolveAiGatewayEnvDefaults,
	scrubSecretLikeText,
	resolveDesktopAppDataDir,
	resolveDesktopSttModelsDir,
	saveSealedAiProviderKey,
	deleteSealedAiProviderKey,
	getSealedAiProviderKeyStatuses,
	loadSealedAiKeysForServerEnv,
	triggerLoopbackManifestSync,
	createOnlineManifestSyncWatcher,
};
