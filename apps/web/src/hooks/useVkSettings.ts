import { useCallback, useEffect, useState } from "react";
import { showToast } from "../components/GlobalToast.js";
import { fetchVkBotSettings } from "../features/settings-onboarding/sections/integrations/integrationsApi.js";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../lib/apiResponseHandler.js";
import { getDenteAuthHeaders } from "../lib/denteRequestHeaders.js";
import { clientLogger } from "../services/logging/clientLogger.js";

export interface VkCommunitySettings {
	configured: boolean;
	groupId: string | null;
	tokenMasked: string | null;
	secretKey: string | null;
	secretKeyMasked: string | null;
	hasSecretKey: boolean;
	confirmationCode: string | null;
	confirmationCodeMasked: string | null;
	hasConfirmationCode: boolean;
	webhookUrl: string;
	isEnabled: boolean;
	isActive: boolean;
	updatedAt: string | null;
}

export interface VkPersonalAccount {
	id: string;
	vkUserId: string;
	firstName: string | null;
	lastName: string | null;
	screenName: string | null;
	photoUrl: string | null;
	status: string;
	isActive: boolean;
	lastSyncAt: string | null;
}

export interface VkGroupProfile {
	id: number;
	name: string;
	screen_name: string;
	photo_200?: string;
}

function isVkPersonalAccount(value: unknown): value is VkPersonalAccount {
	return isPlainRecord(value) && typeof value.id === "string" && typeof value.vkUserId === "string";
}

function isVkGroupProfile(value: unknown): value is VkGroupProfile {
	return (
		isPlainRecord(value) &&
		typeof value.id === "number" &&
		typeof value.name === "string" &&
		typeof value.screen_name === "string"
	);
}

export function useVkSettings(serverBaseUrl?: string) {
	const baseUrl = serverBaseUrl ? serverBaseUrl.replace(/\/+$/, "") : "";

	const [community, setCommunity] = useState<VkCommunitySettings | null>(null);
	const [personalAccount, setPersonalAccount] = useState<VkPersonalAccount | null>(null);
	const [loading, setLoading] = useState<boolean>(true);
	const [saving, setSaving] = useState<boolean>(false);
	const [verifying, setVerifying] = useState<boolean>(false);
	const [verifyResult, setVerifyResult] = useState<{
		ok: boolean;
		group?: VkGroupProfile;
		error?: string;
	} | null>(null);
	const [error, setError] = useState<string | null>(null);

	const fetchAll = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const headers = getDenteAuthHeaders();

			// 1. Настройки сообщества (единый клиент integrationsApi)
			const commData = await fetchVkBotSettings();
			setCommunity({ ...commData });

			// 2. Личный аккаунт
			const accRes = await fetch(`${baseUrl}/api/vk/account/status`, { headers });
			if (accRes.ok) {
				const accData: unknown = unwrapApiEnvelope(await accRes.json());
				if (isPlainRecord(accData) && accData.connected === true && isVkPersonalAccount(accData.account)) {
					setPersonalAccount(accData.account);
				} else {
					setPersonalAccount(null);
				}
			} else {
				clientLogger.warn("[useVkSettings] Failed to load VK account status", { status: accRes.status });
			}
		} catch (err) {
			const msg = err instanceof Error ? err.message : "Не удалось загрузить настройки ВКонтакте";
			setError(msg);
		} finally {
			setLoading(false);
		}
	}, [baseUrl]);

	useEffect(() => {
		fetchAll();
	}, [fetchAll]);

	const connectCommunity = useCallback(
		async (params: {
			groupId: string;
			groupToken: string;
			secretKey?: string | undefined;
			confirmationCode?: string | undefined;
			isEnabled?: boolean | undefined;
		}) => {
			setSaving(true);
			setError(null);
			setVerifyResult(null);
			try {
				const headers = getDenteAuthHeaders({ "content-type": "application/json" });
				const res = await fetch(`${baseUrl}/api/vk/bot/connect`, {
					method: "POST",
					headers,
					body: JSON.stringify(params),
				});

				if (!res.ok) {
					let msg = "Ошибка подключения сообщества ВКонтакте";
					try {
						const rawErr: unknown = await res.json();
						msg = extractErrorMessageFromPayload(rawErr, msg, res.status);
					} catch (parseErr) {
						clientLogger.warn("[useVkSettings] connectCommunity error parse failed", parseErr);
					}
					clientLogger.warn("[useVkSettings] connectCommunity rejected", { status: res.status });
					setError(msg);
					showToast(msg, "error");
					return { ok: false, error: msg };
				}

				const data: unknown = unwrapApiEnvelope(await res.json());
				const group = isPlainRecord(data) && isVkGroupProfile(data.group) ? data.group : undefined;
				showToast("Сообщество ВКонтакте подключено", "success");
				setVerifyResult(group ? { ok: true, group } : { ok: true });
				await fetchAll();
				return { ok: true, group };
			} catch (err) {
				const msg = err instanceof Error ? err.message : "Не удалось связаться с сервером";
				setError(msg);
				showToast(msg, "error");
				return { ok: false, error: msg };
			} finally {
				setSaving(false);
			}
		},
		[baseUrl, fetchAll],
	);

	const verifyCommunity = useCallback(
		async (params?: { groupId?: string | undefined; groupToken?: string | undefined } | undefined) => {
			setVerifying(true);
			setVerifyResult(null);
			try {
				const headers = getDenteAuthHeaders({ "content-type": "application/json" });
				const res = await fetch(`${baseUrl}/api/vk/bot/verify`, {
					method: "POST",
					headers,
					body: JSON.stringify(params || {}),
				});

				if (!res.ok) {
					let msg = "Ошибка проверки связи с ВКонтакте";
					try {
						const rawErr: unknown = await res.json();
						msg = extractErrorMessageFromPayload(rawErr, msg, res.status);
					} catch (parseErr) {
						clientLogger.warn("[useVkSettings] verifyCommunity error parse failed", parseErr);
					}
					clientLogger.warn("[useVkSettings] verifyCommunity rejected", { status: res.status });
					setVerifyResult({ ok: false, error: msg });
					showToast(msg, "error");
					return { ok: false, error: msg };
				}

				const data: unknown = unwrapApiEnvelope(await res.json());
				const group = isPlainRecord(data) && isVkGroupProfile(data.group) ? data.group : undefined;
				setVerifyResult(group ? { ok: true, group } : { ok: true });
				showToast(
					group?.name ? `Связь с ВКонтакте проверена: «${group.name}»` : "Связь с ВКонтакте проверена",
					"success",
				);
				return { ok: true, group };
			} catch (err) {
				const msg = err instanceof Error ? err.message : "Ошибка сетевого запроса";
				setVerifyResult({ ok: false, error: msg });
				showToast(msg, "error");
				return { ok: false, error: msg };
			} finally {
				setVerifying(false);
			}
		},
		[baseUrl],
	);

	const disconnectCommunity = useCallback(async () => {
		setSaving(true);
		try {
			const headers = getDenteAuthHeaders({ "content-type": "application/json" });
			const res = await fetch(`${baseUrl}/api/vk/bot/disconnect`, {
				method: "POST",
				headers,
			});
			if (res.ok) {
				showToast("Сообщество ВКонтакте отключено", "info");
				await fetchAll();
				return true;
			}
			clientLogger.warn("[useVkSettings] disconnectCommunity rejected", { status: res.status });
			showToast("Не удалось отключить сообщество ВКонтакте", "error");
		} catch (err) {
			clientLogger.warn("[useVkSettings] disconnectCommunity failed", err);
			showToast("Не удалось отключить сообщество ВКонтакте", "error");
		} finally {
			setSaving(false);
		}
		return false;
	}, [baseUrl, fetchAll]);

	const connectPersonalAccount = useCallback(
		async (params: { accessToken: string; vkUserId?: string | undefined }) => {
			setSaving(true);
			setError(null);
			try {
				const headers = getDenteAuthHeaders({ "content-type": "application/json" });
				const res = await fetch(`${baseUrl}/api/vk/account/connect`, {
					method: "POST",
					headers,
					body: JSON.stringify(params),
				});

				if (!res.ok) {
					let msg = "Ошибка подключения страницы ВКонтакте";
					try {
						const rawErr: unknown = await res.json();
						msg = extractErrorMessageFromPayload(rawErr, msg, res.status);
					} catch (parseErr) {
						clientLogger.warn("[useVkSettings] connectPersonalAccount error parse failed", parseErr);
					}
					clientLogger.warn("[useVkSettings] connectPersonalAccount rejected", { status: res.status });
					setError(msg);
					showToast(msg, "error");
					return { ok: false, error: msg };
				}

				const data: unknown = unwrapApiEnvelope(await res.json());
				const profile = isPlainRecord(data) ? data.profile : undefined;
				showToast("Личная страница ВКонтакте подключена!", "success");
				await fetchAll();
				return { ok: true, profile };
			} catch (err) {
				const msg = err instanceof Error ? err.message : "Не удалось связаться с сервером";
				setError(msg);
				showToast(msg, "error");
				return { ok: false, error: msg };
			} finally {
				setSaving(false);
			}
		},
		[baseUrl, fetchAll],
	);

	const disconnectPersonalAccount = useCallback(async () => {
		setSaving(true);
		try {
			const headers = getDenteAuthHeaders({ "content-type": "application/json" });
			const res = await fetch(`${baseUrl}/api/vk/account/disconnect`, {
				method: "POST",
				headers,
			});
			if (res.ok) {
				showToast("Личная страница ВКонтакте отключена", "info");
				await fetchAll();
				return true;
			}
			clientLogger.warn("[useVkSettings] disconnectPersonalAccount rejected", { status: res.status });
			showToast("Не удалось отключить страницу ВКонтакте", "error");
		} catch (err) {
			clientLogger.warn("[useVkSettings] disconnectPersonalAccount failed", err);
			showToast("Не удалось отключить страницу ВКонтакте", "error");
		} finally {
			setSaving(false);
		}
		return false;
	}, [baseUrl, fetchAll]);

	return {
		community,
		personalAccount,
		loading,
		saving,
		verifying,
		verifyResult,
		error,
		refresh: fetchAll,
		connectCommunity,
		verifyCommunity,
		disconnectCommunity,
		connectPersonalAccount,
		disconnectPersonalAccount,
	};
}
