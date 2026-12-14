import { useState } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import { HttpResponseError, isPlainRecord } from "../../../lib/apiResponseHandler";
import { actionFailureToast } from "../../../lib/panelStateText";
import { clientLogger } from "../../../services/logging/clientLogger";
import { settingsRequestRawResult } from "../../../services/settingsApi";
import { showToast } from "../../GlobalToast";
import type { SnilsValidationResult } from "./doctorSnilsTypes";

export function useDoctorSnilsValidation(
	initialSnils: string,
	onValidSnils?: ((formattedSnils: string) => void) | undefined,
) {
	const [snils, setSnils] = useState(initialSnils);
	const [isValidating, setIsValidating] = useState(false);
	const [validationResult, setValidationResult] = useState<SnilsValidationResult | null>(null);

	const appLogic = useOptionalAppLogicContext();
	const auth = appLogic?.auth;

	async function handleValidate() {
		if (!snils.trim()) {
			setValidationResult({
				ok: false,
				message: "Введите СНИЛС врача для проверки.",
			});
			return;
		}

		setIsValidating(true);
		setValidationResult(null);

		try {
			const headers =
				auth && typeof auth.denteClinicalReadHeaders === "function"
					? auth.denteClinicalReadHeaders({
							"Content-Type": "application/json",
						})
					: undefined;
			const response = await settingsRequestRawResult(
				"POST",
				"/api/clinical/egisz/validate-doctor-snils",
				{ snils },
				headers ? { headers } : undefined,
			);

			const data = isPlainRecord(response.data) ? response.data : {};
			const rawFormatted = data.formatted ?? data.snilsFormatted;
			const formattedSnils = typeof rawFormatted === "string" ? rawFormatted : undefined;
			const serverMessage = typeof data.message === "string" ? data.message : undefined;

			if (response.ok && data.ok === true) {
				setValidationResult({
					ok: true,
					...(formattedSnils ? { formatted: formattedSnils } : {}),
					message: "СНИЛС подтверждён в реестре медицинских работников (ФРМР).",
				});
				if (onValidSnils && formattedSnils) {
					onValidSnils(formattedSnils);
				}
			} else {
				setValidationResult({
					ok: false,
					message:
						serverMessage ||
						"СНИЛС не прошёл проверку контрольного числа. Сохранение профиля врача доступно без блокировки.",
				});
			}
		} catch (err: unknown) {
			clientLogger.warn("[useDoctorSnilsValidation] Failed to validate SNILS", err);
			const errStatus = err instanceof HttpResponseError ? err.status : null;
			showToast(
				actionFailureToast("Ошибка проверки СНИЛС", errStatus),
				"error",
			);
			setValidationResult({
				ok: false,
				message: "Сервис проверки временно недоступен. Сохранение профиля врача не блокируется.",
			});
		} finally {
			setIsValidating(false);
		}
	}

	return {
		snils,
		setSnils,
		isValidating,
		validationResult,
		handleValidate,
	};
}
