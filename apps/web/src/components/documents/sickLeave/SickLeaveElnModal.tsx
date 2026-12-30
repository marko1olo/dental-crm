import React from "react";
import { AlertTriangle, ShieldCheck, Copy, Sparkles, Building2, Stethoscope, Check, Printer, FileText } from "lucide-react";
import { DenteBadge, DenteButton, DenteSegmented, ResponsiveModalSurface } from "../../ui/index.js";
import { DENTAL_CLINICAL_PRESETS } from "./sickLeaveElnPresets";
import { SINGLE_DOCTOR_MAX_DAYS } from "./sickLeaveElnEngine";
import {
	SickLeaveElnModalProps, ElnPatientAndJobSection, ElnDiagnosisAndPeriodSection,
	ElnPrintPreviewDrawer, SickLeaveRegistrySection, useSickLeaveElnLogic,
} from "./elnModal";
import "./sickLeaveEln.css";

export type { SickLeaveElnModalProps };

/**
 * SickLeaveElnModal - Оформление электронного листка нетрудоспособности
 * Заседание врачебной комиссии (ВК) не требуется для амбулаторной практики
 */
export function SickLeaveElnModal(props: SickLeaveElnModalProps) {
	const { isOpen, onClose, onApplyToDiary } = props;
	const logic = useSickLeaveElnLogic(props);

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="Листок нетрудоспособности и справка"
			size="xl"
			headerActions={
				<div className="flex items-center gap-1.5 flex-wrap">
					<DenteBadge tone="neutral">№ {logic.formState.elnNumber}</DenteBadge>
					<DenteBadge
						tone={logic.validation.singleDoctorLimitExceeded ? "warning" : "success"}
						icon={logic.validation.singleDoctorLimitExceeded ? <AlertTriangle className="w-3 h-3" /> : <ShieldCheck className="w-3 h-3" />}
					>
						{logic.validation.totalDays} дн. ({logic.validation.singleDoctorLimitExceeded ? "согласовано" : "лечащий врач"})
					</DenteBadge>
				</div>
			}
			footer={
				<div className="flex items-center justify-between flex-wrap gap-2 w-full">
					<div className="text-xs text-[var(--ink-muted)] flex items-center gap-1.5">
						<Stethoscope className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						<span>Всего дней: <strong>{logic.validation.totalDays}</strong> · Лимит врача: <strong>{SINGLE_DOCTOR_MAX_DAYS} дн.</strong></span>
					</div>
					<div className="flex items-center gap-2 flex-wrap">
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={logic.handleCopyDiarySnippet}
							leftIcon={logic.isCopiedDiary ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
						>
							{logic.isCopiedDiary ? "Скопировано" : "В карту"}
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="md"
							onClick={logic.handlePrintMemo}
							leftIcon={<Printer className="w-4 h-4" />}
							title="Распечатать справку"
						>
							Печать
						</DenteButton>
						<DenteButton
							type="button"
							variant="primary"
							size="md"
							onClick={logic.handleApplyDiary}
							leftIcon={<Check className="w-4 h-4" />}
							title="Вставить в медицинскую карту приёма"
						>
							{onApplyToDiary ? "Вставить в дневник" : "Выдать справку"}
						</DenteButton>
					</div>
				</div>
			}
		>
			<div className="flex flex-col gap-3">
				<div className="p-2.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] flex items-center gap-1.5 overflow-x-auto">
					<span className="text-xs font-semibold text-[var(--ink-muted)] flex items-center gap-1 shrink-0"><Sparkles size={13} />Шаблоны:</span>
					{Object.entries(DENTAL_CLINICAL_PRESETS).map(([key, preset]) => (
						<DenteButton
							key={key}
							type="button"
							size="sm"
							variant="secondary"
							onClick={() => logic.handleApplyPreset(key)}
							className={
								logic.selectedPresetId === key
									? "border-[var(--primary)] bg-[var(--teal-surface)] text-[var(--primary-text)] font-semibold shrink-0"
									: "shrink-0"
							}
						>
							{preset.shortTitleRu} ({preset.defaultDays} дн.)
						</DenteButton>
					))}
				</div>

				<DenteSegmented
					value={logic.activeTab === "journal_036" ? "registry" : logic.activeTab}
					onChange={logic.setActiveTab}
					options={[
						{ value: "eln_form", label: "Оформление", icon: <FileText className="w-3.5 h-3.5" /> },
						{ value: "patient_memo", label: "Справка и памятка (А5)", icon: <Printer className="w-3.5 h-3.5" /> },
						{ value: "registry", label: "Реестр листков", icon: <Building2 className="w-3.5 h-3.5" /> },
					]}
				/>

				{logic.activeTab === "eln_form" && (
					<div className="flex flex-col gap-3">
						<ElnPatientAndJobSection patientData={logic.patientData} onPatientDataChange={logic.setPatientData} />
						<ElnDiagnosisAndPeriodSection formState={logic.formState} setFormState={logic.setFormState} handleAddPeriod={logic.handleAddPeriod} handleRemovePeriod={logic.handleRemovePeriod} handlePeriodDateChange={logic.handlePeriodDateChange} onQuickSetDays={logic.handleQuickSetDays} />
					</div>
				)}
				{logic.activeTab === "patient_memo" && <ElnPrintPreviewDrawer formState={logic.formState} patientData={logic.patientData} onPrintMemo={logic.handlePrintMemo} />}
				{(logic.activeTab === "registry" || logic.activeTab === "journal_036") && <SickLeaveRegistrySection entry={logic.registryEntry} />}
			</div>
		</ResponsiveModalSurface>
	);
}
