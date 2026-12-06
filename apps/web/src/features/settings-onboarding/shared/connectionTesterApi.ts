import {
	connectionTestResultSchema,
	generateUuidV7,
	type ConnectionTestResult,
} from "@dental/shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import {
	HttpResponseError,
	readApiErrorMessage,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import {
	denteClinicalMutationHeaders,
	denteClinicalReadHeaders,
} from "../../../lib/denteRequestHeaders";
import { resolveActiveClinicQueryOrgId } from "../../../lib/query/clinicQueryKeys";

export const CANONICAL_TESTER_TARGETS = [
	"kkt",
	"printer",
	"radiology_bridge",
	"messengers",
	"telephony",
	"dadata",
	"acquiring",
	"ai_voice",
	"backup_storage",
	"cloud_relay",
] as const;

export type CanonicalTesterTarget = (typeof CANONICAL_TESTER_TARGETS)[number];

export const SECRET_PROVIDER_GROUPS = [
	"ai",
	"messengers",
	"telephony",
	"acquiring",
	"backup",
	"gov",
	"lookup",
	"network",
] as const;

export type SecretProviderGroup = (typeof SECRET_PROVIDER_GROUPS)[number];

export interface TesterTargetMeta {
	readonly target: CanonicalTesterTarget;
	readonly titleRu: string;
	readonly descriptionRu: string;
	readonly domainLabel: string;
}

export const TESTER_META_BY_TARGET: Readonly<Record<CanonicalTesterTarget, TesterTargetMeta>> = {
	kkt: {
		target: "kkt",
		titleRu: "Фискальная касса (ККТ)",
		descriptionRu: "Проверка связи с кассовым аппаратом и статуса смены",
		domainLabel: "Оборудование и касса",
	},
	printer: {
		target: "printer",
		titleRu: "Принтер этикеток и А4",
		descriptionRu: "Проверка сетевого принтера печати бланков и штрих-кодов",
		domainLabel: "Оборудование",
	},
	radiology_bridge: {
		target: "radiology_bridge",
		titleRu: "Рентген-мост и папка снимков",
		descriptionRu: "Проверка шлюза радиовизиографа и каталога импорта снимков",
		domainLabel: "Оборудование и рентген",
	},
	messengers: {
		target: "messengers",
		titleRu: "Каналы мессенджеров и SMS",
		descriptionRu: "Проверка токенов ботов и готовности отправки уведомлений",
		domainLabel: "Мессенджеры и рассылки",
	},
	telephony: {
		target: "telephony",
		titleRu: "Облачная телефония и АТС",
		descriptionRu: "Проверка шлюза звонков и входящих уведомлений о вызовах",
		domainLabel: "Интеграции и связь",
	},
	dadata: {
		target: "dadata",
		titleRu: "Автозаполнение реквизитов и адресов",
		descriptionRu: "Проверка ключа справочника организаций по ИНН и адресов",
		domainLabel: "Интеграции и реквизиты",
	},
	acquiring: {
		target: "acquiring",
		titleRu: "Эквайринг и терминал оплаты (СБП)",
		descriptionRu: "Проверка связи с платёжным терминалом и сервисом СБП",
		domainLabel: "Финансы и касса",
	},
	ai_voice: {
		target: "ai_voice",
		titleRu: "Голосовая диктовка и ассистент",
		descriptionRu: "Проверка ключей распознавания речи и клинического ассистента",
		domainLabel: "ИИ и голос",
	},
	backup_storage: {
		target: "backup_storage",
		titleRu: "Хранилище резервных копий",
		descriptionRu: "Проверка локального или облачного контура сохранения копий",
		domainLabel: "Данные и бэкапы",
	},
	cloud_relay: {
		target: "cloud_relay",
		titleRu: "Шлюз входящих уведомлений (Cloud Relay)",
		descriptionRu: "Проверка публичного адреса клиники для приёма обратных событий",
		domainLabel: "Инженерный контур",
	},
};

export const testerTargetOverviewSchema = z.object({
	target: z.string(),
	titleRu: z.string(),
	aliases: z.array(z.string()).default([]),
	hasStoredSecrets: z.boolean().default(false),
	lastVerifiedAt: z.string().nullable().default(null),
	lastVerifyOk: z.boolean().nullable().default(null),
	lastVerifyMessage: z.string().nullable().default(null),
});

export type TesterTargetOverview = z.infer<typeof testerTargetOverviewSchema>;

const testerTargetsResponseSchema = z.object({
	ok: z.boolean().optional(),
	targets: z.array(testerTargetOverviewSchema),
});

export const vaultSecretItemSchema = z.object({
	id: z.string(),
	organizationId: z.string(),
	scopeType: z.enum(["org", "branch", "workstation", "user"]),
	scopeId: z.string().nullable().default(null),
	secretKey: z.string(),
	providerGroup: z.string(),
	maskedHint: z.string().nullable().default(null),
	encryptionKid: z.string().optional(),
	needsRotation: z.boolean().optional(),
	lastVerifiedAt: z.string().nullable().default(null),
	lastVerifyOk: z.boolean().nullable().default(null),
	lastVerifyMessage: z.string().nullable().default(null),
	updatedAt: z.string().optional(),
});

export type VaultSecretItem = z.infer<typeof vaultSecretItemSchema>;

const vaultSecretsListResponseSchema = z.object({
	ok: z.boolean().optional(),
	secrets: z.array(vaultSecretItemSchema),
});

const vaultSecretMutationResponseSchema = z.object({
	ok: z.boolean().optional(),
	secret: vaultSecretItemSchema,
});

export interface ConnectionTestRequestBody {
	readonly host?: string | undefined;
	readonly port?: number | undefined;
	readonly endpointUrl?: string | undefined;
	readonly path?: string | undefined;
	readonly provider?: string | undefined;
	readonly transport?: string | undefined;
	readonly apiKey?: string | undefined;
	readonly channel?: string | undefined;
	readonly deviceName?: string | undefined;
}

export function sanitizeClinicalText(input: string): string {
	return input
		.replace(/\bWebSocket\b/gi, "потоковой связи")
		.replace(/\bUUIDv?7?\b/gi, "идентификатора")
		.replace(/\bLLM\b/gi, "текстовой модели")
		.replace(/\bRAG\b/gi, "базы знаний")
		.replace(/\bReAct\b/gi, "агента")
		.replace(/\bBiDi\b/gi, "потокового")
		.replace(/<\s*\d+\s*мс/gi, "быстрый отклик");
}

export function inferSecretProviderGroup(settingKey: string): SecretProviderGroup {
	if (settingKey.startsWith("ai.")) return "ai";
	if (settingKey.startsWith("integrations.telephony")) return "telephony";
	if (settingKey.startsWith("integrations.gov.dadata") || settingKey.includes("dadata")) return "lookup";
	if (settingKey.startsWith("integrations.gov.")) return "gov";
	if (settingKey.startsWith("integrations.")) return "messengers";
	if (settingKey.startsWith("finance.")) return "acquiring";
	if (settingKey.startsWith("data.")) return "backup";
	return "network";
}

export function buildConnectionTestersQueryKey(orgId: string) {
	return ["clinic", orgId, "settings-v2", "connection-testers"] as const;
}

export function buildVaultSecretsQueryKey(orgId: string, providerGroup?: SecretProviderGroup) {
	return ["clinic", orgId, "settings-v2", "secrets", providerGroup ?? "all"] as const;
}

export async function fetchTesterTargetsSummary(): Promise<readonly TesterTargetOverview[]> {
	const res = await fetch("/api/settings/v2/test-connection", {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить статусы подключений");
		throw new HttpResponseError(msg, res.status);
	}
	const rawBody: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawBody);
	const parsed = testerTargetsResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new Error("Некорректный формат ответа списка проверок подключений");
	}
	return parsed.data.targets;
}

export async function runConnectionTest(
	target: CanonicalTesterTarget | string,
	body?: ConnectionTestRequestBody,
): Promise<ConnectionTestResult> {
	const res = await fetch(`/api/settings/v2/test-connection/${encodeURIComponent(target)}`, {
		method: "POST",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(body ?? {}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось выполнить проверку подключения");
		throw new HttpResponseError(msg, res.status);
	}
	const rawBody: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawBody);
	const parsed = connectionTestResultSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new Error("Сервер вернул некорректный результат проверки подключения");
	}
	return parsed.data;
}

export async function fetchVaultSecrets(
	providerGroup?: SecretProviderGroup,
): Promise<readonly VaultSecretItem[]> {
	const url = providerGroup
		? `/api/settings/v2/secrets?providerGroup=${encodeURIComponent(providerGroup)}`
		: "/api/settings/v2/secrets";
	const res = await fetch(url, {
		method: "GET",
		headers: denteClinicalReadHeaders({ Accept: "application/json" }),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось загрузить сохранённые ключи");
		throw new HttpResponseError(msg, res.status);
	}
	const rawBody: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawBody);
	const parsed = vaultSecretsListResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new Error("Некорректный формат ответа хранилища ключей");
	}
	return parsed.data.secrets;
}

export interface SaveVaultSecretInput {
	readonly scopeType: "org" | "branch" | "workstation" | "user";
	readonly scopeId?: string | null | undefined;
	readonly secretKey: string;
	readonly providerGroup: SecretProviderGroup;
	readonly plaintextValue: string;
	readonly reason?: string | undefined;
}

export async function saveVaultSecret(input: SaveVaultSecretInput): Promise<VaultSecretItem> {
	const res = await fetch("/api/settings/v2/secrets", {
		method: "PUT",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify({
			scopeType: input.scopeType,
			scopeId: input.scopeId ?? null,
			secretKey: input.secretKey,
			providerGroup: input.providerGroup,
			plaintextValue: input.plaintextValue,
			changeSource: "ui",
			...(input.reason ? { reason: input.reason } : {}),
		}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось сохранить ключ в защищённое хранилище");
		throw new HttpResponseError(msg, res.status);
	}
	const rawBody: unknown = await res.json();
	const unwrapped = unwrapApiEnvelope(rawBody);
	const parsed = vaultSecretMutationResponseSchema.safeParse(unwrapped);
	if (!parsed.success) {
		throw new Error("Сервер вернул некорректный ответ при сохранении ключа");
	}
	return parsed.data.secret;
}

export async function deleteVaultSecret(secretId: string): Promise<void> {
	const res = await fetch(`/api/settings/v2/secrets/${encodeURIComponent(secretId)}`, {
		method: "DELETE",
		headers: denteClinicalMutationHeaders({
			Accept: "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
	});
	if (!res.ok) {
		const msg = await readApiErrorMessage(res, "Не удалось удалить ключ из хранилища");
		throw new HttpResponseError(msg, res.status);
	}
}

export function useConnectionTestersStatus() {
	const orgId = resolveActiveClinicQueryOrgId();
	return useQuery({
		queryKey: buildConnectionTestersQueryKey(orgId),
		queryFn: fetchTesterTargetsSummary,
		staleTime: 60_000,
		retry: false,
	});
}

export function useRunConnectionTester(target: CanonicalTesterTarget | string) {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();

	return useMutation({
		mutationFn: (body?: ConnectionTestRequestBody) => runConnectionTest(target, body),
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: buildConnectionTestersQueryKey(orgId),
			});
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "settings-v2", "secrets"],
			});
		},
	});
}

export function useClinicSecretVault(providerGroup?: SecretProviderGroup) {
	const queryClient = useQueryClient();
	const orgId = resolveActiveClinicQueryOrgId();

	const secretsQuery = useQuery({
		queryKey: buildVaultSecretsQueryKey(orgId, providerGroup),
		queryFn: () => fetchVaultSecrets(providerGroup),
		staleTime: 60_000,
		retry: false,
	});

	const saveMutation = useMutation({
		mutationFn: saveVaultSecret,
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "settings-v2", "secrets"],
			});
			void queryClient.invalidateQueries({
				queryKey: buildConnectionTestersQueryKey(orgId),
			});
		},
	});

	const deleteMutation = useMutation({
		mutationFn: deleteVaultSecret,
		onSuccess: () => {
			void queryClient.invalidateQueries({
				queryKey: ["clinic", orgId, "settings-v2", "secrets"],
			});
			void queryClient.invalidateQueries({
				queryKey: buildConnectionTestersQueryKey(orgId),
			});
		},
	});

	return {
		secrets: secretsQuery.data ?? [],
		isLoading: secretsQuery.isLoading,
		isError: secretsQuery.isError,
		error: secretsQuery.error,
		refetch: secretsQuery.refetch,
		saveSecret: saveMutation.mutateAsync,
		isSaving: saveMutation.isPending,
		deleteSecret: deleteMutation.mutateAsync,
		isDeleting: deleteMutation.isPending,
	};
}
