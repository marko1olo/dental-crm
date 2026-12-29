/**
 * StudioCuratorAssignmentTab.tsx — Встроенный таб назначения куратора в студии планов лечения.
 * Мандаты 8b, 8e, 8n: Простота соло-врача (самокурация), 0 disabled кнопок, тихий бэк-офис.
 */

import React, { useEffect, useRef, useState } from "react";
import { shiftCalendarDay } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { UserCheck, Calendar, FileText, CheckCircle2, AlertCircle } from "lucide-react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { patchTreatmentPlanCuratorApi } from "../../../services/treatmentPlansApi";
import { useAppStore } from "../../../store/appStore";
import { ROLE_DISPLAY_NAMES } from "../../settings/roleMatrix/roleMatrixConstants";
import {
	normalizeToPipelineStage,
	UNIFIED_PIPELINE_STAGE_OPTIONS,
} from "../curatorStageMapping";
import { DenteButton } from "../../ui/DenteButton";
import { DenteDateInput } from "../../ui/DenteDateInput";
import { DenteSelect } from "../../ui/DenteSelect";
import { DenteTextarea } from "../../ui/DenteTextarea";

export interface CuratorStaffSelectOption {
	readonly value: string;
	readonly label: string;
}

export function formatCuratorRoleLabel(role: string): string {
	const trimmed = role.trim();
	if (!trimmed) return "";
	const matched = Object.entries(ROLE_DISPLAY_NAMES).find(([key]) => key === trimmed);
	if (matched) return matched[1];
	if (trimmed === "administrator") return "Администратор";
	if (trimmed === "admin") return "Администратор системы";
	if (trimmed === "manager") return "Управляющий";
	return "";
}

export function buildCuratorStaffOptions(
	staff: readonly { id: string; role?: string | null | undefined; fullName?: string | null | undefined }[],
	doctorFullName = "",
): CuratorStaffSelectOption[] {
	const selfLabel = doctorFullName.trim() ? `Веду сам (${doctorFullName.trim()})` : "Веду сам";
	return [
		{ value: "doctor_self", label: selfLabel },
		...staff.map((member) => {
			const name = readStaffDisplayName(member);
			const roleLabel = formatCuratorRoleLabel(typeof member.role === "string" ? member.role : "");
			return {
				value: member.id,
				label: roleLabel ? `${name} (${roleLabel})` : name,
			};
		}),
	];
}

export function readStaffDisplayName(staff: { fullName?: string | null | undefined }): string {
	const full = typeof staff.fullName === "string" ? staff.fullName.trim() : "";
	if (full.length > 0) return full;
	const alt: unknown = "name" in staff ? Reflect.get(staff, "name") : undefined;
	if (typeof alt === "string" && alt.trim().length > 0) return alt.trim();
	return "Сотрудник";
}

export function scheduleCuratorSuccessBannerClear(
	timerRef: { current: ReturnType<typeof setTimeout> | null },
	onClear: () => void,
	delayMs = 2500,
): void {
	if (timerRef.current !== null) {
		clearTimeout(timerRef.current);
	}
	timerRef.current = setTimeout(() => {
		timerRef.current = null;
		onClear();
	}, delayMs);
}

export function clearCuratorSuccessBannerTimer(
	timerRef: { current: ReturnType<typeof setTimeout> | null },
): void {
	if (timerRef.current !== null) {
		clearTimeout(timerRef.current);
		timerRef.current = null;
	}
}

export interface StudioCuratorAssignmentTabProps {
	readonly doctorFullName?: string | undefined;
	readonly planId?: string | null | undefined;
	readonly initialCuratorId?: string | null | undefined;
	readonly initialFunnelStage?: string | null | undefined;
	readonly initialNextContactDate?: string | null | undefined;
	readonly initialNotes?: string | null | undefined;
	readonly onSaveCuratorSettings?: ((settings: {
		curatorId: string;
		curatorName: string;
		funnelStage: string;
		nextContactDate: string;
		notes: string;
	}) => void) | undefined;
}

export const StudioCuratorAssignmentTab: React.FC<StudioCuratorAssignmentTabProps> = ({
	doctorFullName = "",
	planId,
	initialCuratorId,
	initialFunnelStage,
	initialNextContactDate,
	initialNotes,
	onSaveCuratorSettings,
}) => {
	const dashboard = useAppStore((s) => s.dashboard);
	const curatorOptions = buildCuratorStaffOptions(
		dashboard?.clinicSettings?.staff ?? [],
		doctorFullName,
	);

	const [selectedCuratorId, setSelectedCuratorId] = useState<string>(initialCuratorId || "doctor_self");
	const [funnelStage, setFunnelStage] = useState<string>(() => normalizeToPipelineStage(initialFunnelStage));
	const clinicTz = dashboard?.clinicSettings?.profile?.timezone || DEFAULT_CLINIC_TIMEZONE;
	const [nextContactDate, setNextContactDate] = useState<string>(
		initialNextContactDate || shiftCalendarDay(getClinicTodayYmd(clinicTz), 3)
	);
	const [notes, setNotes] = useState<string>(initialNotes || "");
	const [saveSuccess, setSaveSuccess] = useState<boolean>(false);
	const [saveError, setSaveError] = useState<string | null>(null);
	const [isSaving, setIsSaving] = useState<boolean>(false);
	const saveSuccessTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		return () => clearCuratorSuccessBannerTimer(saveSuccessTimerRef);
	}, []);

	const handleSave = async () => {
		setSaveError(null);
		const curatorObj = curatorOptions.find((opt) => opt.value === selectedCuratorId);
		const staffEntry = (dashboard?.clinicSettings?.staff ?? []).find((s) => s.id === selectedCuratorId);
		const curatorName =
			selectedCuratorId === "doctor_self"
				? doctorFullName
				: staffEntry
					? readStaffDisplayName(staffEntry)
					: curatorObj?.label || doctorFullName;
		const actualCuratorId = selectedCuratorId === "doctor_self" ? null : (selectedCuratorId || null);

		const isValidUuid = typeof planId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(planId);

		if (isValidUuid && typeof window !== "undefined" && typeof window.fetch === "function") {
			setIsSaving(true);
			try {
				await patchTreatmentPlanCuratorApi(planId, {
					curatorId: actualCuratorId,
					curatorName,
					curatorFunnelStage: funnelStage,
					curatorNextContactDate: nextContactDate || null,
					curatorNotes: notes || null,
				});
			} catch (err: unknown) {
				clientLogger.warn("[StudioCuratorAssignmentTab] Curator patch failed", err);
				const errMsg = err instanceof Error ? err.message : "Сетевой сбой при обращении к серверу";
				setSaveError(errMsg);
				setIsSaving(false);
				return;
			}
			setIsSaving(false);
		} else if (!onSaveCuratorSettings && !planId) {
			// Мандат 8e / T.A.R.S.: Запрет бутафорского тоста успеха при отсутствии реальной персистенции
			setSaveError("План лечения ещё не сохранён в базе данных. Сохраните черновик плана для фиксации куратора.");
			return;
		}

		if (onSaveCuratorSettings) {
			onSaveCuratorSettings({
				curatorId: selectedCuratorId,
				curatorName,
				funnelStage,
				nextContactDate,
				notes,
			});
		}

		setSaveSuccess(true);
		scheduleCuratorSuccessBannerClear(saveSuccessTimerRef, () => setSaveSuccess(false));
	};

	return (
		<div className="space-y-4 max-w-4xl mx-auto" data-testid="studio-curator-assignment-tab">
			{/* Уведомление об успешном сохранении */}
			{saveSuccess && (
				<div className="p-3 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] border border-[var(--teal,#0d9488)] text-[var(--teal,#0d9488)] text-xs font-bold flex items-center gap-2 animate-in fade-in">
					<CheckCircle2 className="w-4 h-4 shrink-0" />
					<span>Настройки куратора плана сохранены</span>
				</div>
			)}

			{/* Сообщение об ошибке */}
			{saveError && (
				<div className="p-3 rounded-xl bg-[var(--danger-soft,rgba(239,68,68,0.1))] border border-[var(--danger,#ef4444)] text-[var(--danger,#ef4444)] text-xs font-medium flex items-center gap-2 animate-in fade-in">
					<AlertCircle className="w-4 h-4 shrink-0" />
					<span>{saveError}</span>
				</div>
			)}

			<div className="p-4 sm:p-5 bg-[var(--paper-soft)] border border-[var(--line)] rounded-2xl space-y-4">
				<div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
					{/* 1. Выбор ответственного куратора */}
					<div>
						<label htmlFor="curator-select" className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5 mb-1.5">
							<UserCheck className="w-4 h-4 text-[var(--teal,#0d9488)]" />
							Ответственный куратор плана:
						</label>
						<DenteSelect
							id="curator-select"
							ariaLabel="Ответственный куратор плана"
							value={selectedCuratorId}
							options={curatorOptions}
							onChange={setSelectedCuratorId}
						/>
					</div>

					{/* 2. Этап воронки куратора */}
					<div>
						<label htmlFor="funnel-stage-select" className="text-xs font-bold text-[var(--ink)] block mb-1.5">
							Текущий этап воронки принятия решения:
						</label>
						<DenteSelect
							id="funnel-stage-select"
							ariaLabel="Текущий этап воронки принятия решения"
							value={funnelStage}
							options={UNIFIED_PIPELINE_STAGE_OPTIONS.map((opt) => ({
								value: opt.stage,
								label: opt.label,
							}))}
							onChange={setFunnelStage}
						/>
					</div>
				</div>

				{/* 3. Дата следующего контакта */}
				<div>
					<label htmlFor="next-contact-date" className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5 mb-1.5">
						<Calendar className="w-4 h-4 text-[var(--teal,#0d9488)]" />
						Дата следующего контакта / звонка куратора:
					</label>
					<DenteDateInput
						id="next-contact-date"
						mode="date"
						lang="ru-RU"
						value={nextContactDate}
						onChange={setNextContactDate}
					/>
				</div>

				{/* 4. Заметки куратора */}
				<div>
					<div className="flex items-center justify-between gap-2 mb-1.5">
						<label htmlFor="curator-notes" className="text-xs font-bold text-[var(--ink)] flex items-center gap-1.5 m-0">
							<FileText className="w-4 h-4 text-[var(--teal,#0d9488)]" />
							Внутренние заметки куратора:
						</label>
						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => {
								if (!isSaving) void handleSave();
							}}
							aria-busy={isSaving}
							className="max-md:min-h-[44px]"
						>
							{isSaving ? "Сохраняю…" : "Обновить параметры"}
						</DenteButton>
					</div>
					<DenteTextarea
						id="curator-notes"
						rows={4}
						placeholder="Приоритеты пациента, финансовые договорённости, условия рассрочки"
						value={notes}
						onChange={(e) => setNotes(e.target.value)}
						className="text-xs resize-none"
					/>
				</div>
			</div>
		</div>
	);
};

export default StudioCuratorAssignmentTab;
