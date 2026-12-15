import { INTERCOM_PRESETS, type IntercomPresetKey } from "@dental/shared";
import { useState } from "react";
import { playIntercomChime } from "../../lib/intercomSound";
import { showToast } from "../GlobalToast";
import { sendStaffIntercomPingApi } from "../../services/communicationsApi";
import { clientLogger } from "../../services/logging/clientLogger";

export function useChairsideIntercomPing(
	cabinetNumber: string,
	patientId?: string,
	patientName?: string,
) {
	const [isSending, setIsSending] = useState(false);
	const [showReasonsDropdown, setShowReasonsDropdown] = useState(false);
	const [activePingKey, setActivePingKey] = useState<string | null>(null);

	const handlePing = async (
		presetKey: IntercomPresetKey,
		reason?: string,
		customNote?: string,
	) => {
		try {
			setIsSending(true);
			setActivePingKey(presetKey);
			await sendStaffIntercomPingApi({
				presetKey,
				cabinetNumber,
				reason,
				patientId,
				patientName,
				customNote,
			});
			const preset = INTERCOM_PRESETS[presetKey];
			playIntercomChime(presetKey === "urgent_doctor_call" ? "critical" : "urgent");
			showToast(`Интерком: ${preset?.label || "Сигнал"} отправлен!`, "success");
		} catch (e) {
			clientLogger.error("Сбой интеркома у кресла:", e);
			showToast("Ошибка отправки сигнала интеркома", "error");
		} finally {
			setIsSending(false);
			setShowReasonsDropdown(false);
			setActivePingKey(null);
		}
	};

	return {
		isSending, showReasonsDropdown, setShowReasonsDropdown,
		activePingKey, handlePing,
	};
}
