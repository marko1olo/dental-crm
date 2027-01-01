import {
	saveWorkspaceFlags,
	useWorkspaceProfileStore,
} from "../../../hooks/useWorkspaceProfile";
import {
	extractErrorMessageFromPayload,
	safeReadJsonRecord,
	unwrapApiEnvelope,
} from "../../../lib/apiResponseHandler";
import {
	buildNonDestructivePresetPlan,
	getClinicProfileLabelByScaleId,
	PRESET_MODULE_LABELS_RU,
} from "../../../lib/clinicProfileCatalog";
import { denteClinicalMutationHeaders } from "../../../lib/denteRequestHeaders";
import { generateUuidV7 } from "@dental/shared";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	fetchResolvedSettingsMapApi,
	saveSettingsBatchRawRequest,
} from "../../../services/settingsApi";
import { useSettingsStore } from "../../../store/settingsStore";
import { showToast } from "../../GlobalToast";
import type {
	ClinicOperationalMode,
	ClinicProfileOnboarding,
	ClinicScheduleDraft,
} from "@dental/shared";
import type { SovereignPresetId } from "./scalePresetsTypesAndConstants";

export interface ScalePresetExtraChairRef {
	readonly id: string;
	readonly name: string;
}

export interface ExtraChairsConflictDetails {
	readonly message: string;
	readonly activeChairsCount: number;
	readonly targetChairLimit: number;
	readonly extraChairs: readonly ScalePresetExtraChairRef[];
}

export interface ScalePresetServerMeta {
	readonly presetWarnings: readonly string[];
	readonly preservedExtraChairs: readonly ScalePresetExtraChairRef[];
	readonly preservedSchedule: boolean;
	readonly preservedModules: readonly string[];
}

export interface ApplyScalePresetContext {
	readonly clinicName?: string | undefined;
	readonly applySchedule?: boolean | undefined;
	readonly hideUnlistedModules?: boolean | undefined;
	readonly skipToast?: boolean | undefined;
	readonly setOperationalMode: (mode: ClinicOperationalMode) => void;
	readonly updateProfile: (data: Partial<ClinicProfileOnboarding>) => void;
	readonly updateSchedule: (data: Partial<ClinicScheduleDraft>) => void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseExtraChairRefs(raw: unknown): ScalePresetExtraChairRef[] {
	if (!Array.isArray(raw)) return [];
	const out: ScalePresetExtraChairRef[] = [];
	for (const item of raw) {
		if (!isPlainObject(item)) continue;
		const id = typeof item.id === "string" ? item.id.trim() : "";
		const name = typeof item.name === "string" ? item.name.trim() : "";
		if (id && name) out.push({ id, name });
	}
	return out;
}

const PRESET_MODULE_LABEL_MAP = new Map<string, string>(
	Object.entries(PRESET_MODULE_LABELS_RU),
);

function formatModuleLabel(rawKey: string): string {
	return PRESET_MODULE_LABEL_MAP.get(rawKey) ?? rawKey;
}

export function parseExtraChairsConflictResponse(
	payload: unknown,
): ExtraChairsConflictDetails | null {
	const root = isPlainObject(payload) && isPlainObject(payload.data)
		? payload.data
		: payload;
	if (!isPlainObject(root) || root.error !== "ExtraChairsConfirmRequired") {
		return null;
	}
	const extraChairs = parseExtraChairRefs(root.extraChairs);
	const activeChairsCount =
		typeof root.activeChairsCount === "number" && Number.isFinite(root.activeChairsCount)
			? root.activeChairsCount
			: extraChairs.length;
	const targetChairLimit =
		typeof root.targetChairLimit === "number" && Number.isFinite(root.targetChairLimit)
			? root.targetChairLimit
			: 1;
	const message =
		typeof root.message === "string" && root.message.trim()
			? root.message.trim()
			: "В расписании сейчас больше активных кресел, чем предусмотрено выбранным профилем.";
	return {
		message,
		activeChairsCount,
		targetChairLimit,
		extraChairs,
	};
}

export function parseScalePresetServerMeta(payload: unknown): ScalePresetServerMeta {
	const root = isPlainObject(payload) && isPlainObject(payload.data)
		? payload.data
		: payload;
	if (!isPlainObject(root)) {
		return {
			presetWarnings: [],
			preservedExtraChairs: [],
			preservedSchedule: false,
			preservedModules: [],
		};
	}
	const presetWarnings = Array.isArray(root.presetWarnings)
		? root.presetWarnings
				.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
				.map((item) => item.trim())
		: [];
	const preservedExtraChairs = parseExtraChairRefs(root.preservedExtraChairs);
	const preservedSchedule = root.preservedSchedule === true;
	const preservedModules = Array.isArray(root.preservedModules)
		? root.preservedModules
				.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
				.map((item) => item.trim())
		: [];
	return {
		presetWarnings,
		preservedExtraChairs,
		preservedSchedule,
		preservedModules,
	};
}

export function buildScalePresetAppliedMessage(
	presetId: SovereignPresetId,
	meta: ScalePresetServerMeta,
): { readonly message: string; readonly tone: "success" | "info" } {
	const parts: string[] = [`Профиль «${getClinicProfileLabelByScaleId(presetId)}» применён.`];
	let hasPreservedDetails = false;

	if (meta.preservedExtraChairs.length > 0) {
		hasPreservedDetails = true;
		if (meta.preservedExtraChairs.length <= 3) {
			const names = meta.preservedExtraChairs.map((c) => c.name).join(", ");
			parts.push(`Активные кресла сохранены: ${names}.`);
		} else {
			parts.push(`Активные кресла сохранены (${meta.preservedExtraChairs.length}).`);
		}
	}

	if (meta.preservedSchedule) {
		hasPreservedDetails = true;
		parts.push("Текущий график работы сохранён.");
	}

	if (meta.preservedModules.length > 0) {
		hasPreservedDetails = true;
		const labels = meta.preservedModules.map(formatModuleLabel);
		const summary =
			labels.length <= 3
				? labels.join(", ")
				: `${labels.slice(0, 3).join(", ")} и ещё ${labels.length - 3}`;
		parts.push(`Включённые модули сохранены: ${summary}.`);
	}

	const extraWarnings = meta.presetWarnings.filter((w) => {
		const lower = w.toLowerCase();
		if (meta.preservedSchedule && lower.includes("график")) return false;
		if (meta.preservedExtraChairs.length > 0 && lower.includes("кресл")) return false;
		if (meta.preservedModules.length > 0 && lower.includes("модул")) return false;
		return true;
	});
	if (extraWarnings.length > 0) {
		parts.push(...extraWarnings);
	}

	return {
		message: parts.join(" "),
		tone: hasPreservedDetails || extraWarnings.length > 0 ? "info" : "success",
	};
}

export interface PatchScalePresetRequest {
	readonly preset: SovereignPresetId;
	readonly confirmResetExtraChairs: boolean;
	readonly deactivateExtraChairs: boolean;
	readonly applySchedule: boolean;
	readonly hideUnlistedModules: boolean;
}

export type PatchScalePresetResult =
	| {
			readonly ok: true;
			readonly updatedSettings: unknown;
			readonly serverMeta: ScalePresetServerMeta;
	  }
	| {
			readonly ok: false;
			readonly kind: "extra_chairs_conflict";
			readonly conflict: ExtraChairsConflictDetails;
	  }
	| {
			readonly ok: false;
			readonly kind: "error";
			readonly status: number;
			readonly message: string;
	  };

/**
 * Канонический вызов PATCH /api/settings/clinic/scale-preset (Batch536 / 08U).
 * Проверяет response.ok, безопасно разбирает JSON через safeReadJsonRecord и
 * распаковывает конверт Fastify ({ data }) через unwrapApiEnvelope без слепых as T.
 */
export async function patchClinicScalePresetRequest(
	body: PatchScalePresetRequest,
	logModule: string,
): Promise<PatchScalePresetResult> {
	const response = await fetch("/api/settings/clinic/scale-preset", {
		method: "PATCH",
		headers: denteClinicalMutationHeaders({
			"Content-Type": "application/json",
			"Idempotency-Key": generateUuidV7(),
		}),
		body: JSON.stringify(body),
	});

	if (!response.ok) {
		const errorRecord = await safeReadJsonRecord(response, logModule);
		if (response.status === 409) {
			const conflict = parseExtraChairsConflictResponse(errorRecord);
			if (conflict) {
				return { ok: false, kind: "extra_chairs_conflict", conflict };
			}
		}
		const message = extractErrorMessageFromPayload(
			errorRecord,
			`Не удалось переключить профиль (код ${response.status})`,
			response.status,
		);
		clientLogger.warn(
			`[ScalePreset] Server returned status ${response.status}`,
			{ status: response.status, message },
			{ module: logModule },
		);
		return { ok: false, kind: "error", status: response.status, message };
	}

	const rawPayload = await safeReadJsonRecord(response, logModule);
	const unwrapped = unwrapApiEnvelope(rawPayload);
	return {
		ok: true,
		updatedSettings: unwrapped,
		serverMeta: parseScalePresetServerMeta(unwrapped),
	};
}

export async function applyScalePresetStores(
	presetId: SovereignPresetId,
	context: ApplyScalePresetContext,
): Promise<void> {
	const {
		clinicName,
		applySchedule = false,
		hideUnlistedModules = false,
		skipToast = false,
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

	// Preserve manual clinic choice for allow_soft_negative_stock instead of forcing true on every switch.
	if (!skipToast) {
		showToast(`Профиль «${getClinicProfileLabelByScaleId(presetId)}» применён.`, "success");
	}

	if (typeof fetch === "function") {
		try {
			const resolved = await fetchResolvedSettingsMapApi([
				"clinical.warehouse.allow_soft_negative_stock",
			]);
			const existingSoftNegative = resolved["clinical.warehouse.allow_soft_negative_stock"];
			if (typeof existingSoftNegative === "boolean") {
				return;
			}
		} catch (readErr) {
			clientLogger.warn(
				"[ScalePreset] Failed to inspect allow_soft_negative_stock before preset sync; skipping overwrite",
				readErr,
				{ module: "scalePresetsStoreApplier" },
			);
			return;
		}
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
