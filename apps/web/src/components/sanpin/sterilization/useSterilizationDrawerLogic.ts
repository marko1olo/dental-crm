/**
 * apps/web/src/components/sterilization/useSterilizationDrawerLogic.ts
 *
 * Логика 1-кликового утверждения цикла автоклава со списанием со склада.
 * Мандат 8b: строго <= 120 строк.
 */

import { useMemo, useRef, useState } from "react";
import { useOptionalAppLogicContext } from "../../../contexts/AppLogicContext";
import {
	extractErrorMessageFromPayload,
	isPlainRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import { generateUuidV7 } from "@dental/shared";
import { createSterilizationQuickNormApi } from "../../../services/sanpinApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { showToast } from "../../GlobalToast";
import {
	CLINICAL_AUTOCLAVE_1CLICK_PRESETS,
	type ClinicalAutoclavePreset,
} from "../sterilizationModules/sterilizationCycleTypes";
import { buildSterilizationCyclePayload } from "./sterilizationDrawerPayload";

export function useSterilizationDrawerLogic(
	defaultBatchSize = 14,
	clinicDevices: readonly { id: string; brandModelRu: string }[] = [],
	onCycleApproved?: (record?: unknown) => void,
	onClose?: () => void,
) {
	const appLogic = useOptionalAppLogicContext();
	const authAny = appLogic?.auth as { currentUser?: { fullName?: string; name?: string }; activeWorkspaceProfile?: { title?: string } } | undefined;
	const userAny = appLogic as { user?: { name?: string } } | null | undefined;
	const sessionStaffName =
		authAny?.currentUser?.name ||
		authAny?.currentUser?.fullName ||
		userAny?.user?.name ||
		authAny?.activeWorkspaceProfile?.title ||
		"Медсестра ЦСО";

	const [selectedPresetId, setSelectedPresetId] =
		useState<string>("standard_134_5");
	const [packsCount, setPacksCount] = useState<number>(defaultBatchSize);
	const [deviceId, setDeviceId] = useState<string>(
		clinicDevices[0]?.id || "АК-01",
	);
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
	const inFlightRef = useRef(false);

	const activePreset: ClinicalAutoclavePreset = useMemo(() => {
		const found = CLINICAL_AUTOCLAVE_1CLICK_PRESETS.find(
			(p) => p.id === selectedPresetId,
		);
		return (
			found ??
			CLINICAL_AUTOCLAVE_1CLICK_PRESETS[0] ?? {
				id: "standard_134_5",
				regimeOptionId: "steam_134_5min",
				title: "Стандарт 134°C / 2.1 бар — 5 мин",
				subtitle: "Упакованные инструменты",
				temperatureC: 134.0,
				pressureBar: 2.1,
				durationMin: 5,
				packagingId: "kraft_self_adhesive",
				indicatorClass: "class_5_integrator" as const,
				recommendedIndicator: "ИнтеТЕСТ-В-134/5 (Класс 5 Интегратор)",
				itemsDescription: "Упакованные инструменты в крафт-пакетах",
			}
		);
	}, [selectedPresetId]);

	const handleApprove = async () => {
		if (inFlightRef.current || isSubmitting) return;
		inFlightRef.current = true;
		setIsSubmitting(true);

		const payload = buildSterilizationCyclePayload({
			deviceId,
			clinicDevices,
			activePreset,
			packsCount,
			sessionStaffName,
		});

		try {
			const approvedRecord = await createSterilizationQuickNormApi(payload, {
				idempotencyKey: generateUuidV7(),
			});

			showToast(
				`Цикл автоклава (${activePreset.temperatureC}°C / ${activePreset.pressureBar} бар) утверждён: норма, ${packsCount} наборов`,
				"success",
			);
			if (onCycleApproved) {
				onCycleApproved(approvedRecord);
			}
			onClose?.();
		} catch (err) {
			clientLogger.warn("[useSterilizationDrawerLogic] handleApprove unexpected error", {
				error: String(err),
			});
			const errorMessage =
				err instanceof Error && err.message.trim()
					? err.message
					: "Не удалось утвердить цикл автоклава";
			showToast(errorMessage, "error");
		} finally {
			inFlightRef.current = false;
			setIsSubmitting(false);
		}
	};

	return {
		selectedPresetId,
		setSelectedPresetId,
		packsCount,
		setPacksCount,
		deviceId,
		setDeviceId,
		isSubmitting,
		activePreset,
		sessionStaffName,
		handleApprove,
	};
}
