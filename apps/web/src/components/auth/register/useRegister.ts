import { useRef, useState } from "react";
import { HttpResponseError, sanitizeServerErrorMessage } from "../../../lib/apiResponseHandler";
import { cacheActiveStaffUser } from "../../../services/offline/offlineStorage";
import {
	DENTE_CLINIC_TOKEN_KEY,
	DENTE_STAFF_TOKEN_KEY,
	safeLocalStorageRemoveItem,
	safeLocalStorageSetItem,
} from "../../../lib/safeLocalStorage";
import { registerClinicApi, type RegisterClinicInput, type RegisterClinicResult } from "../../../services/authApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useOnboardingStore } from "../../../store/onboardingStore";
import { disableDemoShowcaseMode } from "../../../utils/demoModeModules/predicates";
import { detectBrowserClinicTimezone } from "../../../utils/browserTimezone";
import { showToast, type ToastType } from "../../GlobalToast";
import { defaultClinicI18nStore, useTranslation, type ShellTranslateFn } from "../../../i18n";
import { normalizeContactInput, type PracticeScale, type RegisterProps } from "./registerHelpers";

export const NETWORK_REGISTRATION_ERROR_MESSAGE =
	"Не удалось создать кабинет — нет связи с сервером. Введённые данные остались в форме. Проверьте подключение и нажмите «Повторить».";
const DEFAULT_REGISTRATION_ERROR_MESSAGE =
	"Не удалось создать кабинет — проверьте поля и нажмите «Повторить».";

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
	readonly timezone?: string | undefined;
}

export type SubmitClinicRegistrationOutcome =
	| { readonly outcome: "validation_error"; readonly message: string }
	| { readonly outcome: "online_success"; readonly organizationId: string; readonly clinicTitle: string }
	| { readonly outcome: "network_error"; readonly message: string }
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
	readonly t?: ShellTranslateFn | undefined;
}

export async function submitClinicRegistration(
	input: SubmitClinicRegistrationInput,
	deps: SubmitClinicRegistrationDeps,
): Promise<SubmitClinicRegistrationOutcome> {
	const translate: ShellTranslateFn = deps.t ?? defaultClinicI18nStore.t;
	const trimmedName = input.name.trim();
	const { loginIdentifier, normalizedPhone } = normalizeContactInput(input.email);
	const clinicTitle = trimmedName
		? (input.scale === "solo" ? translate("auth.defaultSoloCabinetTitle", { name: trimmedName }) : trimmedName)
		: translate("auth.defaultClinicTitle");
	const ownerTitle = trimmedName
		? (input.scale === "solo" ? trimmedName : translate("auth.defaultChiefOwner", { name: trimmedName }))
		: (input.scale === "solo" ? translate("common.doctorFallback") : translate("auth.defaultChiefRole"));

	if (!loginIdentifier) {
		const message = translate("auth.errEnterEmailOrPhone");
		return { outcome: "validation_error", message };
	}
	if (!input.password || input.password.length < 8) {
		const message = translate("auth.errPasswordMin8");
		return { outcome: "validation_error", message };
	}

	try {
		const resolvedTimezone = detectBrowserClinicTimezone(input.timezone);
		const regRes = await deps.registerApi({
			clinicName: clinicTitle,
			ownerName: ownerTitle,
			email: loginIdentifier,
			phone: normalizedPhone,
			password: input.password,
			practiceType: input.scale,
			timezone: resolvedTimezone,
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
			deps.notify(translate("auth.toastCabinetCreated"), "success");
			return { outcome: "online_success", organizationId: regRes.data.organizationId, clinicTitle };
		}
		const message = sanitizeServerErrorMessage(regRes.message, translate("auth.errDefaultRegistration"));
		return { outcome: "server_error", status: regRes.status, message };
	} catch (err: unknown) {
		if (isNetworkUnavailableError(err)) {
			deps.warn("[useRegister] Network unavailable during clinic registration", err);
			return {
				outcome: "network_error",
				message: translate("auth.errNetworkRegistration"),
			};
		}
		deps.warn("[useRegister] Registration rejected by server or malformed response", err);
		const rawMessage = err instanceof Error ? err.message : null;
		const message = sanitizeServerErrorMessage(rawMessage, translate("auth.errDefaultRegistration"));
		const status = err instanceof HttpResponseError ? err.status : undefined;
		return {
			outcome: "server_error",
			...(status !== undefined ? { status } : {}),
			message,
		};
	}
}

export function useRegister(onSuccess: RegisterProps["onSuccess"]) {
	const { t } = useTranslation("auth");
	const [scale, setScale] = useState<PracticeScale>("solo");
	const [name, setName] = useState("");
	const [email, setEmail] = useState("");
	const [password, setPassword] = useState("");
	const [showPassword, setShowPassword] = useState(false);
	const [seedDemoData, setSeedDemoData] = useState(false);
	const [loading, setLoading] = useState(false);
	const [errorMessage, setErrorMessage] = useState<string | null>(null);
	const submitInFlightRef = useRef(false);

	const handleSubmit = async (e: React.FormEvent) => {
		e.preventDefault();
		if (submitInFlightRef.current || loading) return;
		submitInFlightRef.current = true;
		setErrorMessage(null);
		setLoading(true);
		try {
			const result = await submitClinicRegistration(
				{ scale, name, email, password, seedDemoData },
				{
					t,
					registerApi: registerClinicApi,
					notify: (text, type, duration) => showToast(text, type, duration),
					warn: (msg, err) => clientLogger.warn(msg, err),
					onOnlineSuccess: ({ clinicTitle, ownerTitle, loginIdentifier, scale: chosenScale, data }) => {
						disableDemoShowcaseMode();
						safeLocalStorageRemoveItem(DENTE_CLINIC_TOKEN_KEY);
						safeLocalStorageRemoveItem(DENTE_STAFF_TOKEN_KEY);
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
				},
			);
			if (
				result.outcome === "server_error" ||
				result.outcome === "network_error" ||
				result.outcome === "validation_error"
			) {
				setErrorMessage(result.message);
			}
		} finally {
			submitInFlightRef.current = false;
			setLoading(false);
		}
	};

	return {
		scale, setScale, name, setName, email, setEmail, password, setPassword,
		showPassword, setShowPassword, seedDemoData, setSeedDemoData, loading, errorMessage, handleSubmit,
	};
}
