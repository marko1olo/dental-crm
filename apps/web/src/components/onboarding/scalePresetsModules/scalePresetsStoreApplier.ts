import {
	saveWorkspaceFlags,
	useWorkspaceProfileStore,
} from "../../../hooks/useWorkspaceProfile";
import {
	buildNonDestructivePresetPlan,
	getClinicProfileLabelByScaleId,
} from "../../../lib/clinicProfileCatalog";
import { clientLogger } from "../../../services/logging/clientLogger";
import { saveSettingsBatchRawRequest } from "../../../services/settingsApi";
import { useSettingsStore } from "../../../store/settingsStore";
import { showToast } from "../../GlobalToast";
import type {
	ClinicOperationalMode,
	ClinicProfileOnboarding,
	ClinicScheduleDraft,
} from "@dental/shared";
import type { SovereignPresetId } from "./scalePresetsTypesAndConstants";

export interface ApplyScalePresetContext {
	readonly clinicName?: string | undefined;
	readonly applySchedule?: boolean | undefined;
	readonly hideUnlistedModules?: boolean | undefined;
	readonly setOperationalMode: (mode: ClinicOperationalMode) => void;
	readonly updateProfile: (data: Partial<ClinicProfileOnboarding>) => void;
	readonly updateSchedule: (data: Partial<ClinicScheduleDraft>) => void;
}

export async function applyScalePresetStores(
	presetId: SovereignPresetId,
	context: ApplyScalePresetContext,
): Promise<void> {
	const {
		clinicName,
		applySchedule = false,
		hideUnlistedModules = false,
		setOperationalMode,
		updateProfile,
		updateSchedule,
	} = context;

	const currentFlags = useWorkspaceProfileStore.getState();
	const plan = buildNonDestructivePresetPlan(currentFlags, presetId, {
		applySchedule,
		hideUnlistedModules,
	});

	const trimmedClinicName = clinicName?.trim() ?? "";
	const nextClinicNamePatch = trimmedClinicName ? { clinicName: trimmedClinicName } : {};

	useSettingsStore.getState().setClinicMode(plan.clinicMode);
	setOperationalMode(plan.clinicMode);
	updateProfile({
		...nextClinicNamePatch,
		mode: plan.clinicMode,
	});

	if (plan.schedulePatch) {
		updateSchedule({
			workdayStart: plan.schedulePatch.workdayStart,
			workdayEnd: plan.schedulePatch.workdayEnd,
			workingDays: [...plan.schedulePatch.workingDays],
			defaultVisitMinutes: plan.schedulePatch.defaultVisitMinutes,
			appointmentBufferMinutes: plan.schedulePatch.appointmentBufferMinutes,
		});
	}

	await saveWorkspaceFlags(plan.flagPatch);

	const v2ClinicalItems: Array<{
		scopeType: "org";
		key: string;
		value: unknown;
	}> = [
		{
			scopeType: "org",
			key: "clinical.warehouse.allow_soft_negative_stock",
			value: true,
		},
	];

	showToast(`Профиль «${getClinicProfileLabelByScaleId(presetId)}» применён.`, "success");

	if (typeof fetch === "function") {
		try {
			const res = await saveSettingsBatchRawRequest({
				items: v2ClinicalItems,
				changeSource: "preset",
				reason: `scale_preset_${presetId}`,
			});
			if (!res.ok) {
				clientLogger.warn(
					`[ScalePreset] Settings v2 sync returned ${res.status}`,
					{ status: res.status },
					{ module: "scalePresetsStoreApplier" },
				);
			}
		} catch (syncErr) {
			clientLogger.warn(
				"[ScalePreset] Settings v2 sync failed after scale preset update",
				syncErr,
				{ module: "scalePresetsStoreApplier" },
			);
		}
	}
}
