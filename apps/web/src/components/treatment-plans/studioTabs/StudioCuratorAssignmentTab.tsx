/**
 * StudioCuratorAssignmentTab.tsx — Встроенный таб назначения куратора в студии планов лечения.
 * Мандаты 8b, 8e, 8n: Простота соло-врача (самокурация), 0 disabled кнопок, тихий бэк-офис.
 */

import React, { useState } from "react";
import { shiftCalendarDay } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd } from "@dental/shared/time/clinicTime";
import { UserCheck, Calendar, FileText, CheckCircle2, AlertCircle } from "lucide-react";
import { clientLogger } from "../../../services/logging/clientLogger";
import { patchTreatmentPlanCuratorApi } from "../../../services/treatmentPlansApi";
import { useAppStore } from "../../../store/appStore";
import {
	normalizeToPipelineStage,
	UNIFIED_PIPELINE_STAGE_OPTIONS,
} from "../curatorStageMapping";
import { DenteButton } from "../../ui/DenteButton";
import { DenteDateInput } from "../../ui/DenteDateInput";
import { DenteSelect } from "../../ui/DenteSelect";
import { DenteTextarea } from "../../ui/DenteTextarea";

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
	const staffList = (dashboard?.clinicSettings?.staff ?? []).map((s) => ({
		id: s.id,
		name: s.fullName || (s as { name?: string }).name || "Сотрудник",
		role: s.role,
	}));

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

	const handleSave = async () => {
		setSaveError(null);
		const curatorObj = staffList.find((s) => s.id === selectedCuratorId);
		const curatorName = selectedCuratorId === "doctor_self" ? doctorFullName : curatorObj?.name || doctorFullName;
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
		setTimeout(() => setSaveSuccess(false), 2500);
	};

	return (
		<div className="space-y-4 max-w-4xl mx-auto" data-testid="studio-curator-assignment-tab">
			{/* Уведомление об успешном сохранении */}
			{saveSuccess && (
				<div className="p-3 rounded-xl bg-[var(--teal-soft,rgba(13,148,136,0.12))] border border-[var(--teal,#0d9488)] text-[var(--teal,#0d9488)] text-xs font-bold flex items-center gap-2 animate-in fade-in">
					<CheckCircle2 className="w-4 h-4 shrink-0" />
					<span>Настройки куратора плана успешно сохранены в базе данных!</span>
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
							options={[
								{ value: "doctor_self", label: doctorFullName.trim() ? `Веду сам (${doctorFullName.trim()})` : "Веду сам" },
								...staffList.map((member) => ({
									value: member.id,
									label: `${member.name} (${member.role})`,
								})),
							]}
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
							{isSaving ? "Сохранение..." : "Обновить параметры"}
						</DenteButton>
					</div>
					<DenteTextarea
						id="curator-notes"
						rows={4}
						placeholder="Приоритеты пациента, финансовые договоренности, соображения по рассрочке..."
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
