import React, { useEffect, useState } from "react";
import { shiftCalendarDay, wallClockToUtcInTimeZone } from "@dental/shared";
import {
	DEFAULT_CLINIC_TIMEZONE,
	getClinicTodayYmd,
	isValidIanaTimeZone,
} from "@dental/shared/time/clinicTime";
import { fetchTaskPresetsApi, type TaskPresetItem } from "../../../services/doctorWorkbenchApi";
import { clientLogger } from "../../../services/logging/clientLogger";
import { CLINICAL_TASK_PRESETS } from "../clinicalTasksPresets";
import type { ClinicalTaskPreset } from "../clinicalTasksTypes";
import { DenteButton } from "../../ui";

export interface ClinicalTasksPresetsBarProps {
	readonly onCreatePresetTask: (preset: ClinicalTaskPreset) => void;
	readonly clinicTimezone?: string | null | undefined;
}

export function computePresetSlaDueAtIso(
	slaDays: number,
	clinicTimezone?: string | null,
	now: Date | string | number = new Date(),
): string {
	const trimmedTz = clinicTimezone?.trim();
	const effectiveTz =
		trimmedTz && isValidIanaTimeZone(trimmedTz)
			? trimmedTz
			: DEFAULT_CLINIC_TIMEZONE;
	const safeDays = Number.isFinite(slaDays) ? Math.max(0, Math.trunc(slaDays)) : 0;
	const dueYmd = shiftCalendarDay(getClinicTodayYmd(effectiveTz, now), safeDays);
	const dueUtc = wallClockToUtcInTimeZone(dueYmd, 12, 0, effectiveTz);
	return dueUtc ? dueUtc.toISOString() : `${dueYmd}T12:00:00.000Z`;
}

function mapServerPresetToClinical(
	item: TaskPresetItem,
	clinicTimezone?: string | null,
): ClinicalTaskPreset {
	const existing = CLINICAL_TASK_PRESETS.find(
		(p) => p.id === item.id || p.taskType === item.taskType,
	);
	return {
		id: item.id,
		testId: existing?.testId ?? `preset-btn-${item.id}`,
		label: item.label || item.title,
		title: item.title,
		defaultDescription: item.description,
		taskType: item.taskType,
		computeDueAt: () => computePresetSlaDueAtIso(item.slaDays, clinicTimezone),
		hint: item.hint || item.description,
	};
}

export const ClinicalTasksPresetsBar: React.FC<ClinicalTasksPresetsBarProps> = ({
	onCreatePresetTask,
	clinicTimezone,
}) => {
	const [presets, setPresets] = useState<readonly ClinicalTaskPreset[]>(CLINICAL_TASK_PRESETS);

	useEffect(() => {
		const controller = new AbortController();
		void fetchTaskPresetsApi({ signal: controller.signal })
			.then((serverItems) => {
				if (controller.signal.aborted || serverItems.length === 0) return;
				setPresets(serverItems.map((item) => mapServerPresetToClinical(item, clinicTimezone)));
			})
			.catch((err: unknown) => {
				if (controller.signal.aborted) return;
				clientLogger.warn("[ClinicalTasksPresetsBar] Using default presets, server fetch failed", err);
			});
		return () => controller.abort();
	}, [clinicTimezone]);

	return (
		<div className="clinical-task-presets mb-4 p-3 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] max-sm:border-0 max-sm:bg-transparent max-sm:p-0 max-sm:mb-3">
			<span className="block mb-2 font-semibold text-sm text-[var(--ink)]">
				Быстрые клинические пресеты:
			</span>
			<div className="flex flex-wrap gap-2">
				{presets.map((preset) => (
					<DenteButton
						key={preset.id}
						variant="secondary"
						size="sm"
						multiline
						className="max-sm:w-full max-sm:justify-start text-left !h-auto py-2"
						data-testid={preset.testId}
						title={preset.hint}
						onClick={() => void onCreatePresetTask(preset)}
					>
						{preset.label}
					</DenteButton>
				))}
			</div>
		</div>
	);
};
