import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { omniLlmGateway } from "../ai/omniGateway.js";
import { recordAuditEvent } from "../audit.js";
import { db } from "../db/client.js";
import { apiLogger, safeLogError } from "../observability/logger.js";
import { createPortalAuthCacheStore } from "../routes/portal/portalAuthStore.js";
import {
	explicitProductionModeActive,
	isDemoShowcaseMode,
	isLocalhostKktAllowedByEnv,
	namedDevelopmentModeActive,
	unguardedBypassAllowed,
} from "../security/bypass.js";
import { verifyActiveStaffSession } from "../security/identity.js";
import { PERMISSIONS } from "../security/permissionsModules/permissionMatrix.js";
import { LanKktDriverService } from "../services/hardware/lanKktDriverService.js";
import { wsBroker } from "../services/websocketBroker.js";
import {
	ensureSpeechTranscriptionChunksRestored,
	getUndurableCachedChunkCountForTesting,
	resetSpeechTranscriptionCacheForRestart,
} from "../speech/audioStorage/index.js";
import type {
	AddressSuggestPort,
	AddressSuggestResponse,
	AuditServicePort,
	CreateApiContainerOverrides,
	DenteApiContainer,
	DenteApiRuntimePolicies,
	DomainEventBus,
	EphemeralSecretSlot,
	KktTransportPort,
	MediaStorageDriver,
	OutboxDispatcherPort,
	SystemClock,
} from "./types.js";

const dadataResponseSchema = z
	.object({
		suggestions: z.array(z.record(z.string(), z.unknown())).optional(),
	})
	.passthrough();

const fastifyContainerRegistry = new WeakMap<FastifyInstance, DenteApiContainer>();

export function attachApiContainerToFastify(
	app: FastifyInstance,
	container: DenteApiContainer,
): void {
	fastifyContainerRegistry.set(app, container);
}

export function getApiContainerForFastify(
	app: FastifyInstance | null | undefined,
): DenteApiContainer | undefined {
	if (!app) return undefined;
	return fastifyContainerRegistry.get(app);
}

export function getApiContainerForRequest(
	request: FastifyRequest,
): DenteApiContainer | undefined {
	return getApiContainerForFastify(request.server);
}

export function isDenteApiContainer(value: unknown): value is DenteApiContainer {
	if (typeof value !== "object" || value === null) return false;
	return (
		"dispose" in value &&
		typeof Reflect.get(value, "dispose") === "function" &&
		"security" in value &&
		"infra" in value &&
		"policies" in value &&
		"state" in value
	);
}

export function createSystemClock(): SystemClock {
	return {
		now: () => new Date(),
		nowMs: () => Date.now(),
	};
}

function createDefaultAuditService(): AuditServicePort {
	return {
		recordAuditEvent,
	};
}

function createDefaultEventBus(): DomainEventBus {
	return {
		broadcastToOrganization(organizationId, message, branchId) {
			wsBroker.broadcastToOrganization(organizationId, message, branchId);
		},
		broadcastToBranch(organizationId, branchId, message) {
			wsBroker.broadcastToBranch(organizationId, branchId, message);
		},
		broadcastToPatient(organizationId, patientId, message) {
			wsBroker.broadcastToPatient(organizationId, patientId, message);
		},
		broadcastToUser(organizationId, userId, message) {
			wsBroker.broadcastToUser(organizationId, userId, message);
		},
	};
}

function createDefaultStorageDriver(): MediaStorageDriver {
	return {
		ensureRestored: () => ensureSpeechTranscriptionChunksRestored(),
		getUndurableCachedChunkCountForTesting: () => getUndurableCachedChunkCountForTesting(),
		resetForRestart: () => resetSpeechTranscriptionCacheForRestart(),
	};
}

function createDefaultKktPrinter(): KktTransportPort {
	return {
		checkDeviceStatus: (config) => LanKktDriverService.checkDeviceStatus(config),
		pingSocket: (host, port, timeoutMs) =>
			LanKktDriverService.pingSocket(host, port, timeoutMs),
		printFiscalReceipt: (receipt, config) =>
			LanKktDriverService.printFiscalReceipt(receipt, config),
		openShift: (params, config) => LanKktDriverService.openShift(params, config),
		closeShift: (params, config) => LanKktDriverService.closeShift(params, config),
		printXReport: (params, config) => LanKktDriverService.printXReport(params, config),
	};
}

async function queryDadataEndpoint(
	url: string,
	apiKey: string,
	payload: Record<string, unknown>,
	signal?: AbortSignal,
): Promise<AddressSuggestResponse> {
	const token = apiKey.trim();
	if (!token) {
		return {
			ok: false,
			statusCode: 503,
			suggestions: [],
			error: "DADATA_NOT_CONFIGURED",
		};
	}

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 8_000);
	timeout.unref();
	const forwardAbort = () => controller.abort();
	signal?.addEventListener("abort", forwardAbort, { once: true });

	try {
		const res = await fetch(url, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Accept: "application/json",
				Authorization: `Token ${token}`,
			},
			body: JSON.stringify(payload),
			signal: controller.signal,
		});
		if (!res.ok) {
			return {
				ok: false,
				statusCode: res.status,
				suggestions: [],
				error: `DADATA_HTTP_${res.status}`,
			};
		}
		const rawJson: unknown = await res.json();
		const parsed = dadataResponseSchema.safeParse(rawJson);
		if (!parsed.success) {
			return {
				ok: false,
				statusCode: 502,
				suggestions: [],
				error: "DADATA_INVALID_RESPONSE",
			};
		}
		return {
			ok: true,
			statusCode: res.status,
			suggestions: parsed.data.suggestions ?? [],
		};
	} catch (err: unknown) {
		apiLogger.warn(
			{ err: safeLogError(err), url },
			"[DaData] Address suggest request failed",
		);
		return {
			ok: false,
			statusCode: 502,
			suggestions: [],
			error: err instanceof Error ? err.message : "DADATA_NETWORK_ERROR",
		};
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener("abort", forwardAbort);
	}
}

function createDefaultDadataAddressClient(
	defaultApiKey?: string,
): AddressSuggestPort {
	const resolveApiKey = (overrideKey?: string): string =>
		overrideKey?.trim() ||
		defaultApiKey?.trim() ||
		process.env.DADATA_API_KEY?.trim() ||
		"";

	return {
		findPartyByInn: (inn, options) =>
			queryDadataEndpoint(
				"https://suggestions.dadata.ru/suggestions/api/4_1/rs/findById/party",
				resolveApiKey(options?.apiKey),
				{ query: inn },
				options?.signal,
			),
		suggestAddress: (query, options) =>
			queryDadataEndpoint(
				"https://suggestions.dadata.ru/suggestions/api/4_1/rs/suggest/address",
				resolveApiKey(options?.apiKey),
				{ query, count: options?.count ?? 10 },
				options?.signal,
			),
	};
}

function createDefaultOutboxWorker(): OutboxDispatcherPort {
	return {
		processPending: async (options) => {
			const { EgiszOutboxDispatcher } = await import(
				"../services/egisz/EgiszOutboxDispatcher.js"
			);
			const orgId =
				options && typeof options.organizationId === "string"
					? options.organizationId
					: undefined;
			if (!orgId) {
				return {
					processedCount: 0,
					successCount: 0,
					failedCount: 0,
					results: [],
				};
			}
			const dispatcher = new EgiszOutboxDispatcher();
			return dispatcher.processPendingQueue(orgId);
		},
	};
}

function createEphemeralSecretSlot(initialSecret?: string): EphemeralSecretSlot {
	let value: string | null = initialSecret?.trim() || null;
	return {
		get: () => value,
		set: (secret: string) => {
			value = secret;
		},
		clear: () => {
			value = null;
		},
	};
}

function resolveRuntimePolicies(
	explicitAllowSyntheticOverride: boolean | undefined,
	overrides?: Partial<DenteApiRuntimePolicies>,
): DenteApiRuntimePolicies {
	const isProdEnv = explicitProductionModeActive();
	const isNamedDev = namedDevelopmentModeActive();
	const isDemoEnv = isDemoShowcaseMode();

	const strictFromOverride = explicitAllowSyntheticOverride === false;
	const permissiveFromOverride = explicitAllowSyntheticOverride === true;

	const envOrStrict = (envDefault: boolean, permissiveDefault = true): boolean => {
		if (strictFromOverride) return false;
		if (permissiveFromOverride) return permissiveDefault;
		return envDefault;
	};

	return {
		allowEphemeralLabPortalSecret:
			overrides?.allowEphemeralLabPortalSecret ?? envOrStrict(!isProdEnv),
		allowEphemeralDirectStorageSecret:
			overrides?.allowEphemeralDirectStorageSecret ?? envOrStrict(!isProdEnv),
		allowUnsignedMdlpSandbox:
			overrides?.allowUnsignedMdlpSandbox ??
			(strictFromOverride
				? false
				: permissiveFromOverride
					? true
					: unguardedBypassAllowed("MDLP_ALLOW_UNSIGNED_SANDBOX")),
		requireOutboundWebhookHttps:
			overrides?.requireOutboundWebhookHttps ??
			(strictFromOverride ? true : permissiveFromOverride ? false : isProdEnv),
		allowLoopbackKkt:
			overrides?.allowLoopbackKkt ??
			(strictFromOverride ? process.env.ALLOW_LOCALHOST_KKT === "1" : isLocalhostKktAllowedByEnv()),
		allowSberLocalhostReturnUrl:
			overrides?.allowSberLocalhostReturnUrl ?? envOrStrict(!isProdEnv),
		allowUnconfiguredSbpQrFallback:
			overrides?.allowUnconfiguredSbpQrFallback ?? envOrStrict(!isProdEnv || isDemoEnv),
		allowSbpPayloadFallback:
			overrides?.allowSbpPayloadFallback ?? envOrStrict(!isProdEnv),
		allowOmnichannelTestSimulation:
			overrides?.allowOmnichannelTestSimulation ?? envOrStrict(!isProdEnv),
		allowMissingTelegramWebhookSecret:
			overrides?.allowMissingTelegramWebhookSecret ?? envOrStrict(isNamedDev),
		allowTelegramInMemoryFallback:
			overrides?.allowTelegramInMemoryFallback ??
			(process.env.DENTAL_STATE_PERSISTENCE === "off" || !process.env.DATABASE_URL),
		allowUnguardedSettingsMutations:
			overrides?.allowUnguardedSettingsMutations ??
			unguardedBypassAllowed("DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS"),
		allowPortalDeveloperLogFallback:
			overrides?.allowPortalDeveloperLogFallback ?? envOrStrict(isNamedDev),
		allowPortalOtpBypassRateLimit:
			overrides?.allowPortalOtpBypassRateLimit ??
			unguardedBypassAllowed("DENTE_PORTAL_OTP_BYPASS_RATE_LIMIT"),
		requireTelephonySmsTimestamp:
			overrides?.requireTelephonySmsTimestamp ??
			(strictFromOverride ? true : permissiveFromOverride ? false : isProdEnv),
		statePersistenceOff:
			overrides?.statePersistenceOff ?? process.env.DENTAL_STATE_PERSISTENCE === "off",
	};
}

/**
 * Явный серверный Composition Root (DI-контейнер Dente API, H-69 / 08F §5.2).
 * Изолирует зависимости, политики и in-memory кэши от глобальных синглтонов и NODE_ENV-хаков.
 */
export function createApiContainer(
	overrides: CreateApiContainerOverrides = {},
): DenteApiContainer {
	const logger = overrides.logger ?? apiLogger;
	const explicitAllowSynthetic =
		overrides.security?.allowSyntheticDemoIds ?? overrides.allowSyntheticDemoIds;
	const allowSyntheticDemoIds =
		explicitAllowSynthetic ?? isDemoShowcaseMode();

	const policies = resolveRuntimePolicies(explicitAllowSynthetic, overrides.policies);
	const clock = overrides.clock ?? createSystemClock();
	const labPortalEphemeralSecret = createEphemeralSecretSlot(overrides.labPortalSecret);
	const directStorageEphemeralSecret = createEphemeralSecretSlot(overrides.directStorageSecret);
	const portalAuthCaches = createPortalAuthCacheStore();
	const customEventBus = overrides.infra?.eventBus;
	const eventBus = customEventBus ?? createDefaultEventBus();

	const disposers: Array<() => void | Promise<void>> = [];
	let disposed = false;

	const container: DenteApiContainer = {
		db: overrides.db ?? db,
		clock,
		logger,
		security: {
			permissionMatrix: overrides.security?.permissionMatrix ?? PERMISSIONS,
			verifyActiveStaffSession:
				overrides.security?.verifyActiveStaffSession ?? verifyActiveStaffSession,
			allowSyntheticDemoIds,
		},
		infra: {
			auditService: overrides.infra?.auditService ?? createDefaultAuditService(),
			eventBus,
			storageDriver: overrides.infra?.storageDriver ?? createDefaultStorageDriver(),
			kktPrinter:
				overrides.kktPrinter ??
				overrides.infra?.kktPrinter ??
				createDefaultKktPrinter(),
			aiGateway:
				overrides.aiGateway ?? overrides.infra?.aiGateway ?? omniLlmGateway,
			dadataAddressClient:
				overrides.dadataAddressClient ??
				overrides.infra?.dadataAddressClient ??
				createDefaultDadataAddressClient(overrides.dadataApiKey),
			outboxWorker: overrides.infra?.outboxWorker ?? createDefaultOutboxWorker(),
		},
		policies,
		state: {
			labPortalEphemeralSecret,
			directStorageEphemeralSecret,
			portalAuthCaches,
		},
		registerDisposer(disposer) {
			if (disposed) return;
			disposers.push(disposer);
		},
		async dispose() {
			if (disposed) return;
			disposed = true;
			portalAuthCaches.clear();
			labPortalEphemeralSecret.clear();
			directStorageEphemeralSecret.clear();
			if (customEventBus?.clear) {
				try {
					customEventBus.clear();
				} catch (err: unknown) {
					logger.warn(
						{ err: safeLogError(err) },
						"[DI] Custom eventBus.clear() failed during container dispose",
					);
				}
			}
			for (let i = disposers.length - 1; i >= 0; i -= 1) {
				const fn = disposers[i];
				if (!fn) continue;
				try {
					await fn();
				} catch (err: unknown) {
					logger.warn(
						{ err: safeLogError(err), disposerIndex: i },
						"[DI] Disposer failed during container dispose",
					);
				}
			}
			disposers.length = 0;
		},
	};

	return container;
}

/**
 * Canonical alias for the Dente API dependency container factory.
 */
export const createDenteApiContainer = createApiContainer;
