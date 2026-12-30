/**
 * EgiszXmlPreviewTab.tsx
 *
 * Спокойный просмотр статуса и выгрузка XML/ZIP пакета СЭМД (без 11-файлового дерева XML).
 */

import React from "react";
import { CheckCircle2, Copy, Download, FileArchive, Send, ShieldCheck } from "lucide-react";
import { DenteButton } from "../../ui";
import type {
	EgiszClinicInfo,
	EgiszDentalCdaPayload,
	EgiszDentalSemdCode,
	EgiszDiagnosisItem,
	EgiszDoctorInfo,
	EgiszPatientInfo,
	EgiszProcedureItem,
} from "../egiszRemdEngine";

export interface EgiszXmlPreviewTabProps {
	readonly generatedXml: string;
	readonly xmlValidation: { readonly tagCount: number };
	readonly onValidateCdaXml: () => void;
	readonly onDownloadXml: () => void;
	readonly onExportCurrentPackageZip: () => void;
	readonly onSendToRegistry: () => void;
	readonly onCopyXml: () => void;
	readonly isSending: boolean;
	readonly collapsedSections?: Record<string, boolean> | undefined;
	readonly onToggleSection?: ((sectionKey: string) => void) | undefined;
	readonly semdDocCode: EgiszDentalSemdCode;
	readonly clinic: EgiszClinicInfo;
	readonly doctor: EgiszDoctorInfo;
	readonly patient: EgiszPatientInfo;
	readonly semdPayload?: EgiszDentalCdaPayload | null | undefined;
	readonly diagnoses: readonly EgiszDiagnosisItem[];
	readonly procedures: readonly EgiszProcedureItem[];
}

export const EgiszXmlPreviewTab: React.FC<EgiszXmlPreviewTabProps> = ({
	generatedXml,
	xmlValidation,
	onValidateCdaXml,
	onDownloadXml,
	onExportCurrentPackageZip,
	onSendToRegistry,
	onCopyXml,
	isSending,
	semdDocCode,
	clinic,
	doctor,
	patient,
	semdPayload,
	diagnoses,
	procedures,
}) => {
	const isUnsavedDraft =
		semdPayload !== null &&
		semdPayload !== undefined &&
		!(semdPayload.documentUuid ?? "").trim();
	const docTitle =
		semdDocCode === "302"
			? "Протокол консультации стоматолога"
			: semdDocCode === "303"
				? "Протокол стоматологического вмешательства"
				: "Медицинская карта приёма";

	const validDiagnoses = diagnoses.filter((d) => Boolean(d.icd10Code?.trim()));
	const validProcedures = procedures.filter((p) => Boolean(p.code?.trim() && p.name?.trim()));

	return (
		<div className="flex flex-col gap-4">
			<div
				className="egisz-telemetry-card rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4 flex flex-col gap-3"
				data-testid="egisz-quiet-telemetry-card"
			>
				<div className="flex flex-wrap items-center justify-between gap-2">
					<div className="flex items-center gap-3 min-w-0">
						<div className="w-9 h-9 rounded-lg bg-[var(--teal-soft)] text-[var(--primary-text)] flex items-center justify-center shrink-0">
							<ShieldCheck className="w-5 h-5" strokeWidth={1.75} />
						</div>
						<div className="min-w-0">
							<h3 className="m-0 text-sm font-semibold text-[var(--ink)]">{docTitle}</h3>
							<p className="m-0 text-xs text-[var(--ink-muted)]">
								{isUnsavedDraft
									? "Предварительный просмотр черновика — сохраните документ перед отправкой"
									: "Электронный документ сформирован из карты приёма и готов к отправке"}
							</p>
						</div>
					</div>
					<span
						className={
							isUnsavedDraft
								? "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[var(--warn-bg)] text-[var(--warn-fg)]"
								: "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-[var(--ok-bg,var(--success-soft))] text-[var(--ok-fg,var(--success-ink))]"
						}
						data-testid="egisz-status-badge"
					>
						<CheckCircle2 className="w-3.5 h-3.5" strokeWidth={1.75} />
						<span>{isUnsavedDraft ? "Черновик (не сохранён)" : "Готов к выгрузке"}</span>
					</span>
				</div>

				<div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
						<span className="block text-[var(--ink-muted)]">Пациент</span>
						<strong className="text-[var(--ink)]">{patient?.patientFullName || "Пациент не указан"}</strong>
						<span className="block text-[var(--ink-muted)]">СНИЛС: {patient?.patientSnils || "—"}</span>
					</div>
					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
						<span className="block text-[var(--ink-muted)]">Врач</span>
						<strong className="text-[var(--ink)]">{doctor?.doctorFullName || "Врач не указан"}</strong>
						<span className="block text-[var(--ink-muted)]">{doctor?.doctorPosition || "—"}</span>
					</div>
					<div className="p-2.5 rounded-lg bg-[var(--paper)] border border-[var(--line)]">
						<span className="block text-[var(--ink-muted)]">Медицинская организация</span>
						<strong className="text-[var(--ink)]">{clinic?.clinicName || "Организация не указана"}</strong>
						<span className="block text-[var(--ink-muted)]">ОГРН: {clinic?.clinicOgrn || "—"}</span>
					</div>
				</div>

				<div className="text-xs text-[var(--ink)] flex flex-wrap gap-x-4 gap-y-1">
					<div>
						<span className="text-[var(--ink-muted)]">Диагноз: </span>
						{validDiagnoses.length > 0 ? (
							<span className="font-semibold">
								{validDiagnoses
									.map((d) => `${d.icd10Code} ${d.diagnosisName || d.icd10Name || ""}`.trim())
									.join("; ")}
							</span>
						) : (
							<span className="text-[var(--ink-muted)]">Диагноз МКБ-10 не указан</span>
						)}
					</div>
					{validProcedures.length > 0 ? (
						<div>
							<span className="text-[var(--ink-muted)]">Услуг в пакете: </span>
							<span className="font-semibold font-mono">{validProcedures.length}</span>
						</div>
					) : null}
				</div>

				<div className="flex flex-wrap items-center gap-2 pt-1">
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onExportCurrentPackageZip}
						leftIcon={<FileArchive className="w-4 h-4" strokeWidth={1.75} />}
					>
						Скачать архив ZIP
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onDownloadXml}
						leftIcon={<Download className="w-4 h-4" strokeWidth={1.75} />}
					>
						Скачать XML
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onCopyXml}
						leftIcon={<Copy className="w-4 h-4" strokeWidth={1.75} />}
					>
						Копировать XML
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onValidateCdaXml}
					>
						Проверить структуру
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						loading={isSending}
						onClick={onSendToRegistry}
						leftIcon={<Send className="w-4 h-4" strokeWidth={1.75} />}
					>
						Отправить пакет
					</DenteButton>
				</div>
			</div>

			<details className="egisz-tech-accordion rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3">
				<summary className="cursor-pointer select-none text-xs font-semibold text-[var(--ink-muted)]">
					Показать исходный XML для администратора (тегов: {xmlValidation.tagCount})
				</summary>
				<pre className="mt-3 p-3 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs font-mono text-[var(--ink)] overflow-auto max-h-[340px] whitespace-pre-wrap break-all">
					{generatedXml}
				</pre>
			</details>
		</div>
	);
};
