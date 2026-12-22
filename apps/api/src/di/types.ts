import type { FastifyBaseLogger, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import type { ChatOptions } from "../ai/omniGatewayTypes.js";
import type { recordAuditEvent } from "../audit.js";
import type { db } from "../db/client.js";
import type { BoundedStringSet, BoundedTtlMap } from "../lib/boundedTtlMap.js";
import type { PendingRegistrationOtpEntry } from "../routes/portal/portalAuthStore.js";
import type { PERMISSIONS } from "../security/permissionsModules/permissionMatrix.js";
import type {
	KktDeviceStatus,
	KktLanConfig,
	KktPrintResult,
	KktShiftParams,
	KktShiftResult,
} from "../services/hardware/types.js";
import type { Ffd12ReceiptPayload } from "../services/kkt/FiscalReceiptFactory.js";

export interface SystemClock {
	now(): Date;
	nowMs(): number;
}

export type VerifyStaffSessionFn = (
	request: FastifyRequest,
	reply: FastifyReply,
	organizationId: string | null,
	userId: string,
	sessionId: string | null,
) => Promise<boolean>;

export interface AuditServicePort {
	recordAuditEvent: typeof recordAuditEvent;
}

export interface DomainEventBus {
	broadcastToOrganization(
		organizationId: string,
		message: object,
		branchId?: string,
	): void;
	broadcastToBranch(
		organizationId: string,
		branchId: string,
		message: object,
	): void;
	broadcastToPatient(
		organizationId: string,
		patientId: string,
		message: object,
	): void;
	broadcastToUser(
		organizationId: string,
		userId: string,
		message: object,
	): void;
	clear?(): void;
}

export interface MediaStorageDriver {
	ensureRestored(): Promise<unknown>;
	getUndurableCachedChunkCountForTesting(): number;
	resetForRestart?(): void;
}

export interface KktTransportPort {
	checkDeviceStatus(config?: Partial<KktLanConfig>): Promise<KktDeviceStatus>;
	pingSocket(
		host: string,
		port: number,
		timeoutMs?: number,
	): Promise<{ reachable: boolean; latencyMs: number; error?: string }>;
	printFiscalReceipt(
		receipt: Ffd12ReceiptPayload,
		config?: Partial<KktLanConfig>,
	): Promise<KktPrintResult>;
	openShift(
		params?: KktShiftParams,
		config?: Partial<KktLanConfig>,
	): Promise<KktShiftResult>;
	closeShift(
		params?: KktShiftParams,
		config?: Partial<KktLanConfig>,
	): Promise<KktShiftResult>;
	printXReport(
		params?: KktShiftParams,
		config?: Partial<KktLanConfig>,
	): Promise<KktShiftResult>;
}

export interface SealedAiGatewayPort {
	generateStructuredJson<T>(
		schema: z.ZodType<T>,
		messages: Array<{ role: string; content: string }>,
		options?: ChatOptions,
	): Promise<{ data: T; rawText: string }>;
}

export interface AddressSuggestResponse {
	readonly ok: boolean;
	readonly statusCode: number;
	readonly suggestions: readonly Record<string, unknown>[];
	readonly error?: string | undefined;
}

export interface AddressSuggestPort {
	findPartyByInn(
		inn: string,
		options?: { apiKey?: string | undefined; signal?: AbortSignal | undefined },
	): Promise<AddressSuggestResponse>;
	suggestAddress(
		query: string,
		options?: { apiKey?: string | undefined; count?: number | undefined; signal?: AbortSignal | undefined },
	): Promise<AddressSuggestResponse>;
}

export interface OutboxDispatcherPort {
	processPending?(options?: Record<string, unknown>): Promise<unknown>;
	stop?(): void;
}

export interface PortalRateLimitEntry {
	count: number;
	resetAt: number;
}

export interface PortalAuthCacheStore {
	readonly revokedTokens: BoundedStringSet;
	readonly revokedTokenHashes: BoundedStringSet;
	readonly revokedBeforeByPatient: BoundedTtlMap<string, number>;
	readonly pendingRegistrationOtp: BoundedTtlMap<string, PendingRegistrationOtpEntry>;
	readonly otpIpRequestCounts: BoundedTtlMap<string, PortalRateLimitEntry>;
	readonly otpPhoneRequestCounts: BoundedTtlMap<string, PortalRateLimitEntry>;
	clear(): void;
}

export interface EphemeralSecretSlot {
	get(): string | null;
	set(secret: string): void;
	clear(): void;
}

export interface DenteApiRuntimePolicies {
	/** Разрешает тестовую генерацию эфемерного секрета портала ЗТЛ вместо env. */
	readonly allowEphemeralLabPortalSecret: boolean;
	/** Разрешает тестовую генерацию эфемерного секрета локального хранилища 3D-сканов вместо env. */
	readonly allowEphemeralDirectStorageSecret: boolean;
	/** Разрешает отправку в тестовую песочницу МДЛП без подписи УКЭП (только dev/test DI). */
	readonly allowUnsignedMdlpSandbox: boolean;
	/** Требует HTTPS для исходящих вебхуков Open Platform. */
	readonly requireOutboundWebhookHttps: boolean;
	/** Разрешает loopback/localhost адреса ККТ без ALLOW_LOCALHOST_KKT=1. */
	readonly allowLoopbackKkt: boolean;
	/** Разрешает fallback на localhost:3000 для returnUrl интернет-эквайринга. */
	readonly allowSberLocalhostReturnUrl: boolean;
	/** Разрешает генерацию локального НСПК QR без настроенного банковского шлюза СБП. */
	readonly allowUnconfiguredSbpQrFallback: boolean;
	/** Разрешает payload fallback в webhook СБП (в production строго false). */
	readonly allowSbpPayloadFallback: boolean;
	/** Разрешает симуляцию входящих сообщений на /api/bots/test-incoming. */
	readonly allowOmnichannelTestSimulation: boolean;
	/** Разрешает Telegram webhook без настроенного x-telegram-bot-api-secret-token. */
	readonly allowMissingTelegramWebhookSecret: boolean;
	/** Разрешает in-memory fallback для Telegram при недоступности БД. */
	readonly allowTelegramInMemoryFallback: boolean;
	/** Разрешает мутации настроек без секрета администратора (только dev/test DI). */
	readonly allowUnguardedSettingsMutations: boolean;
	/** Разрешает вывод OTP-кода портала пациента в лог при отсутствии SMS-шлюза. */
	readonly allowPortalDeveloperLogFallback: boolean;
	/** Разрешает отключение rate-limit OTP портала (только dev/test DI). */
	readonly allowPortalOtpBypassRateLimit: boolean;
	/** Требует обязательный timestamp во входящих SMS-вебхуках телефонии. */
	readonly requireTelephonySmsTimestamp: boolean;
	/** Режим без персистентности БД (in-memory стенд). */
	readonly statePersistenceOff: boolean;
}

export interface DenteApiContainer {
	readonly db: typeof db;
	readonly clock: SystemClock;
	readonly logger: FastifyBaseLogger;
	readonly security: {
		readonly permissionMatrix: typeof PERMISSIONS;
		readonly verifyActiveStaffSession: VerifyStaffSessionFn;
		readonly allowSyntheticDemoIds: boolean;
	};
	readonly infra: {
		readonly auditService: AuditServicePort;
		readonly eventBus: DomainEventBus;
		readonly storageDriver: MediaStorageDriver;
		readonly kktPrinter: KktTransportPort;
		readonly aiGateway: SealedAiGatewayPort;
		readonly dadataAddressClient: AddressSuggestPort;
		readonly outboxWorker: OutboxDispatcherPort;
	};
	readonly policies: DenteApiRuntimePolicies;
	readonly state: {
		readonly labPortalEphemeralSecret: EphemeralSecretSlot;
		readonly directStorageEphemeralSecret: EphemeralSecretSlot;
		readonly portalAuthCaches: PortalAuthCacheStore;
	};
	registerDisposer(disposer: () => void | Promise<void>): void;
	dispose(): Promise<void>;
}

export interface CreateApiContainerOverrides {
	readonly db?: typeof db | undefined;
	readonly clock?: SystemClock | undefined;
	readonly logger?: FastifyBaseLogger | undefined;
	readonly allowSyntheticDemoIds?: boolean | undefined;
	readonly kktPrinter?: KktTransportPort | undefined;
	readonly aiGateway?: SealedAiGatewayPort | undefined;
	readonly dadataAddressClient?: AddressSuggestPort | undefined;
	readonly security?: {
		readonly permissionMatrix?: typeof PERMISSIONS | undefined;
		readonly verifyActiveStaffSession?: VerifyStaffSessionFn | undefined;
		readonly allowSyntheticDemoIds?: boolean | undefined;
	} | undefined;
	readonly infra?: {
		readonly auditService?: AuditServicePort | undefined;
		readonly eventBus?: DomainEventBus | undefined;
		readonly storageDriver?: MediaStorageDriver | undefined;
		readonly kktPrinter?: KktTransportPort | undefined;
		readonly aiGateway?: SealedAiGatewayPort | undefined;
		readonly dadataAddressClient?: AddressSuggestPort | undefined;
		readonly outboxWorker?: OutboxDispatcherPort | undefined;
	} | undefined;
	readonly policies?: Partial<DenteApiRuntimePolicies> | undefined;
	readonly labPortalSecret?: string | undefined;
	readonly directStorageSecret?: string | undefined;
	readonly sberConfiguredReturnUrl?: string | undefined;
	readonly dadataApiKey?: string | undefined;
}
