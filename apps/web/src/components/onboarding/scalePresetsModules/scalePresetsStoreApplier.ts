import { saveWorkspaceFlags } from "../../../hooks/useWorkspaceProfile";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { clientLogger } from "../../../services/logging/clientLogger";
import { useSettingsStore } from "../../../store/settingsStore";
import { showToast } from "../../GlobalToast";
import { generateUuidV7 } from "../../warranty/warrantyIdUtils";
import type {
	ClinicOperationalMode,
	ClinicProfileOnboarding,
	ClinicScheduleDraft,
} from "@dental/shared";
import type { SovereignPresetId } from "./scalePresetsTypesAndConstants";

export interface ApplyScalePresetContext {
	readonly clinicName?: string | undefined;
	readonly setOperationalMode: (mode: ClinicOperationalMode) => void;
	readonly updateProfile: (data: Partial<ClinicProfileOnboarding>) => void;
	readonly updateSchedule: (data: Partial<ClinicScheduleDraft>) => void;
}

export async function applyScalePresetStores(
	presetId: SovereignPresetId,
	context: ApplyScalePresetContext,
): Promise<void> {
	const { clinicName, setOperationalMode, updateProfile, updateSchedule } = context;

	const v2ClinicalItems: Array<{
		scopeType: "org";
		key: string;
		value: unknown;
	}> = [];
	let successToast: string;

	if (presetId === "solo_doctor") {
		useSettingsStore.getState().setClinicMode("solo_doctor");
		setOperationalMode("solo_doctor");
		const fallback = clinicName?.trim() || "Кабинет доктора";
		updateProfile({
			clinicName: fallback,
			mode: "solo_doctor",
		});
		updateSchedule({
			workdayStart: "09:00",
			workdayEnd: "18:00",
			defaultVisitMinutes: 30,
		});

		await saveWorkspaceFlags({
			hasAssistants: false,
			hasMultipleChairs: false,
			hasDentalLab: false,
			hasInsuranceCoPay: false,
			hasPayrollModule: false,
			hasMarketingModule: false,
			hasAnalyticsModule: false,
			hasInventoryModule: false,
			hasOrthodontics: false,
			hasGnathology: false,
			hasTasks: false,
			hasCsoScanner: false,
			hasLeadsKanban: false,
			hasOmnichannel: false,
			hasClinicalRules: false,
			hasEngineeringStatus: false,
			numberOfDoctors: 1,
			workspacePreset: "solo_therapist",
		});

		v2ClinicalItems.push(
			{
				scopeType: "org",
				key: "clinical.autonomy.enable_normal_preset_button",
				value: true,
			},
			{
				scopeType: "org",
				key: "clinical.autonomy.require_manual_anesthesia_confirmation",
				value: false,
			},
			{
				scopeType: "org",
				key: "clinical.warehouse.enable_bom_auto_writeoff",
				value: false,
			},
		);
		successToast = "Профиль «Частный кабинет / Соло\u2011врач» применён.";
	} else if (presetId === "standard_clinic") {
		useSettingsStore.getState().setClinicMode("small_clinic");
		setOperationalMode("small_clinic");
		const fallback = clinicName?.trim() || "Стоматологическая клиника";
		updateProfile({
			clinicName: fallback,
			mode: "small_clinic",
		});
		updateSchedule({
			workdayStart: "08:30",
			workdayEnd: "20:30",
			defaultVisitMinutes: 45,
		});

		await saveWorkspaceFlags({
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasOmnichannel: true,
			hasClinicalRules: true,
			numberOfDoctors: 4,
			workspacePreset: "family_clinic",
		});

		v2ClinicalItems.push(
			{
				scopeType: "org",
				key: "clinical.autonomy.enable_normal_preset_button",
				value: true,
			},
			{
				scopeType: "org",
				key: "clinical.warehouse.enable_bom_auto_writeoff",
				value: true,
			},
		);
		successToast = "Профиль «Клиника 1–3 кресла» применён.";
	} else {
		useSettingsStore.getState().setClinicMode("network_clinic");
		setOperationalMode("network_clinic");
		const fallback = clinicName?.trim() || "Стоматологический центр";
		updateProfile({
			clinicName: fallback,
			mode: "network_clinic",
		});
		updateSchedule({
			workdayStart: "08:00",
			workdayEnd: "21:00",
			defaultVisitMinutes: 60,
		});

		await saveWorkspaceFlags({
			hasAssistants: true,
			hasMultipleChairs: true,
			hasDentalLab: true,
			hasInsuranceCoPay: true,
			hasInstallments: true,
			hasOrthodontics: true,
			hasGnathology: true,
			hasTasks: true,
			hasReclamations: true,
			hasPediatricMode: true,
			hasPayrollModule: true,
			hasMarketingModule: true,
			hasAnalyticsModule: true,
			hasInventoryModule: true,
			hasCsoScanner: true,
			hasLeadsKanban: true,
			hasOmnichannel: true,
			hasClinicalRules: true,
			hasEngineeringStatus: true,
			numberOfDoctors: 10,
			workspacePreset: "enterprise",
		});

		v2ClinicalItems.push(
			{
				scopeType: "org",
				key: "clinical.autonomy.enable_normal_preset_button",
				value: true,
			},
			{
				scopeType: "org",
				key: "clinical.warehouse.enable_bom_auto_writeoff",
				value: true,
			},
		);
		successToast = "Профиль «Сеть филиалов» применён.";
	}

	if (typeof fetch === "function") {
		try {
			const res = await fetch("/api/settings/v2/batch", {
				method: "PUT",
				headers: denteClinicalMutationHeaders({
					"Content-Type": "application/json",
					"Idempotency-Key": generateUuidV7(),
				}),
				body: JSON.stringify({
					items: v2ClinicalItems,
					changeSource: "preset",
					reason: `scale_preset_${presetId}`,
				}),
			});
			if (!res.ok) {
				clientLogger.warn(
					`[ScalePreset] Settings v2 sync returned ${res.status}`,
					{ status: res.status },
					{ module: "scalePresetsStoreApplier" },
				);
				/* Честный отказ вместо «успеха»: часть профиля уехала на сервер,
				 * а складские/автономные настройки — нет. Пользователь обязан это знать. */
				showToast(
					`Профиль применён локально, но серверные настройки не сохранились (ошибка ${res.status}). Повторите выбор профиля.`,
					"warning",
				);
				return;
			}
		} catch (syncErr) {
			clientLogger.warn(
				"[ScalePreset] Settings v2 sync failed after scale preset update",
				syncErr,
				{ module: "scalePresetsStoreApplier" },
			);
			showToast(
				"Профиль применён локально, но серверные настройки не сохранились — нет связи. Повторите выбор профиля.",
				"warning",
			);
			return;
		}
	}

	showToast(successToast, "success");
}
