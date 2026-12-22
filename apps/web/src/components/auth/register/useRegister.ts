import { useState } from "react";
import { HttpResponseError, sanitizeServerErrorMessage } from "../../../lib/apiResponseHandler";
import { enableDemoShowcaseMode } from "../../../lib/demoMode";
import { cacheActiveStaffUser, cacheClinicDashboard, createOfflineFallbackDashboard } from "../../../lib/offlineStorage";
import { DENTE_CLINIC_TOKEN_KEY, DENTE_STAFF_TOKEN_KEY, safeLocalStorageSetItem } from "../../../lib/safeLocalStorage";
import { registerClinicApi, type RegisterClinicInput, type RegisterClinicResult } from "../../../services/authApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useOnboardingStore } from "../../../store/onboardingStore";
import { showToast, type ToastType } from "../../GlobalToast";
import { normalizeContactInput, type PracticeScale, type RegisterProps } from "./registerHelpers";

export const OFFLINE_LOCAL_REGISTRATION_WARNING =
	"Нет связи с сервером — кабинет открыт локально на этом устройстве. Данные отправятся, когда вернётся сеть";
const DEFAULT_REGISTRATION_ERROR_MESSAGE =
	"Не удалось создать кабинет. Проверьте данные и попробуйте снова.";

export function isNetworkUnavailableError(err: unknown): boolean {
	if (err instanceof HttpResponseError) return false;
	if (err instanceof TypeError) return true;
	return typeof navigator !== "undefined" && navigator.onLine === false;
}

export interface SubmitClinicRegistrationInput {
	readonly scale: PracticeScale;
	readonly name: string;
	readonly email: string;
	readonly password: string;
	readonly seedDemoData: boolean;
}

export type SubmitClinicRegistrationOutcome =
	| { readonly outcome: "validation_error"; readonly message: string }
	| { readonly outcome: "online_success"; readonly organizationId: string; readonly clinicTitle: string }
	| { readonly outcome: "offline_local"; readonly organizationId: string; readonly clinicTitle: string; readonly message: string }
	| { readonly outcome: "server_error"; readonly status?: number | undefined; readonly message: string };

export interface SubmitClinicRegistrationDeps {
	readonly registerApi: (input: RegisterClinicInput) => Promise<
		| { readonly ok: true; readonly data: RegisterClinicResult }
		| { readonly ok: false; readonly status: number; readonly message: string }
	>;
	readonly notify: (text: string, type: ToastType, duration?: number) => void;
	readonly warn: (msg: string, err: unknown) => void;
	readonly onOnlineSuccess: (params: {
		clinicTitle: string;
		ownerTitle: string;
		loginIdentifier: string;
		scale: PracticeScale;
		data: RegisterClinicResult;
	}) => void;
	readonly onOfflineFallback: (params: {
		clinicTitle: string;
		ownerTitle: string;
		loginIdentifier: string;
		scale: PracticeScale;
		seedDemoData: boolean;
	}) => string;
}

export async function submitClinicRegistration(
	input: SubmitClinicRegistrationInput,
	deps: SubmitClinicRegistrationDeps,
): Promise<SubmitClinicRegistrationOutcome> {
	const trimmedName = input.name.trim();
	const { loginIdentifier, normalizedPhone } = normalizeContactInput(input.email);
	const clinicTitle = trimmedName
		? (input.scale === "solo" ? `Кабинет д-ра ${trimmedName}` : trimmedName)
		: "Стоматологический кабинет";
	const ownerTitle = trimmedName
		? (input.scale === "solo" ? trimmedName : `Главврач (${trimmedName})`)
		: (input.scale === "solo" ? "Доктор" : "Главврач");

	if (!loginIdentifier) {
		const message = "Укажите email или телефон для входа";
		deps.notify(message, "warning");
		return { outcome: "validation_error", message };
	}
	if (!input.password || input.password.length < 6) {
		const message = "Пароль должен быть не короче 6 символов";
		deps.notify(message, "warning");
		return { outcome: "validation_error", message };
	}

	try {
		const regRes = await deps.registerApi({
			clinicName: clinicTitle,
			ownerName: ownerTitle,
			email: loginIdentifier,
			phone: normalizedPhone,
			password: input.password,
			practiceType: input.scale,
			withDemoData: input.seedDemoData,
		});
		if (regRes.ok) {
			deps.onOnlineSuccess({
				clinicTitle,
				ownerTitle,
				loginIdentifier,
				scale: input.scale,
				data: regRes.data,
			});
			deps.notify("Кабинет создан. Можно начинать работу.", "success");
			return { outcome: "online_success", organizationId: regRes.data.organizationId, clinicTitle };
		}
		const message = sanitizeServerErrorMessage(regRes.message, DEFAULT_REGISTRATION_ERROR_MESSAGE);
		deps.notify(message, "error", 6000);
		return { outcome: "server_error", status: regRes.status, message };
	} catch (err: unknown) {
		if (!isNetworkUnavailableError(err)) {
			deps.warn("[useRegister] Registration rejected by server or malformed response", err);
			const rawMessage = err instanceof Error ? err.message : null;
			const message = sanitizeServerErrorMessage(rawMessage, DEFAULT_REGISTRATION_ERROR_MESSAGE);
			const status = err instanceof HttpResponseError ? err.status : undefined;
			deps.notify(message, "error", 6000);
			return {
				outcome: "server_error",
				...(status !== undefined ? { status } : {}),
				message,
			};
		}
		deps.warn("[useRegister] Network unavailable, activating local offline cabinet", err);
		const localOrgId = deps.onOfflineFallback({
			clinicTitle,
			ownerTitle,
			loginIdentifier,
			scale: input.scale,
			seedDemoData: input.seedDemoData,
		});
		deps.notify(OFFLINE_LOCAL_REGISTRATION_WARNING, "warning", 7000);
		return {
			outcome: "offline_local",
			organizationId: localOrgId,
			clinicTitle,
			message: OFFLINE_LOCAL_REGISTRATION_WARNING,
		};
	}
}

export function useRegister(onSuccess: RegisterProps["onSuccess"]) {
	const [scale, setScale] = useState<PracticeScale>("solo");
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [seedDemoData, setSeedDemoData] = useState(false);
	const [loading, setLoading] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);

	const applyLocalFallback = (params: {
		clinicTitle: string;
		ownerTitle: string;
		loginIdentifier: string;
		scale: PracticeScale;
		seedDemoData: boolean;
	}): string => {
		if (params.seedDemoData) {
			enableDemoShowcaseMode();
		}
		const localOrgId = `org-custom-${Date.now()}`;
		const localClinic = {
			organizationId: localOrgId,
			name: params.clinicTitle,
			scale: params.scale,
			hasDemoData: params.seedDemoData,
			isOfflineLocal: true,
		};
		const localUser = {
			id: `user-${Date.now()}`,
			fullName: params.ownerTitle,
			role: "owner",
			email: params.loginIdentifier,
			organizationId: localOrgId,
		};
		safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, `local-token-${localOrgId}`);
		safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, `local-staff-token-${localUser.id}`);
		cacheActiveStaffUser(localUser);
		const mode = params.scale === "solo" ? "solo_doctor" : "small_clinic";
		useOnboardingStore.getState().setOperationalMode(mode);
		useOnboardingStore.getState().updateProfile({ clinicName: params.clinicTitle, mode });
		cacheClinicDashboard(
			createOfflineFallbackDashboard({
				id: localOrgId,
				name: params.clinicTitle,
				mode,
				scale: params.scale,
				hasDemoData: params.seedDemoData,
			}),
		);
		onSuccess(localClinic, localUser);
		return localOrgId;
	};

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		setErrorMessage(null);
		setLoading(true);
		try {
			const result = await submitClinicRegistration(
				{ scale, name, email, password, seedDemoData },
				{
					registerApi: registerClinicApi,
					notify: (text, type, duration) => showToast(text, type, duration),
					warn: (msg, err) => clientLogger.warn(msg, err),
					onOnlineSuccess: ({ clinicTitle, ownerTitle, loginIdentifier, scale: chosenScale, data }) => {
						safeLocalStorageSetItem(DENTE_CLINIC_TOKEN_KEY, data.clinicToken);
						safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, data.staffToken);
						const userProfile = {
							id: data.userId || "owner-user-id",
							fullName: ownerTitle,
							role: "owner",
							email: loginIdentifier,
							organizationId: data.organizationId,
						};
						cacheActiveStaffUser(userProfile);
						const mode = chosenScale === "solo" ? "solo_doctor" : "small_clinic";
						useOnboardingStore.getState().setOperationalMode(mode);
						useOnboardingStore.getState().updateProfile({ clinicName: clinicTitle, mode });
						onSuccess({ organizationId: data.organizationId, name: clinicTitle }, userProfile);
					},
					onOfflineFallback: applyLocalFallback,
				},
			);
			if (result.outcome === "server_error" || result.outcome === "validation_error") {
				setErrorMessage(result.message);
			}
		} finally {
			setLoading(false);
		}
	};

	return {
		scale, setScale, name, setName, email, setEmail, password, setPassword,
		showPassword, setShowPassword, seedDemoData, setSeedDemoData, loading, errorMessage, handleSubmit,
	};
}
