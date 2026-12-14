import React, { useState } from "react";
import { Archive, CheckCircle2, FileText, Receipt } from "lucide-react";
import { EgiszBackgroundQueueTable } from "./EgiszBackgroundQueueTable";
import { MedicalRecordExtractDrawer } from "./MedicalRecordExtractDrawer";
import type { RemdDocumentRecord } from "./egiszJournalData";
import { SAMPLE_REMD_JOURNAL_RECORDS } from "./egiszJournalData";
import { generateFnsTaxCertificatePrintHtml, generateMedicalRecordExtractPrintHtml } from "./egiszRemdPrintTemplates";
import { SAMPLE_FNS_TAX_1151156_PRESET } from "./sampleFnsTaxPreset";
import type { FnsTaxPaymentItem } from "./cdaR2/fnsTaxTypes";
import { formatKopecksToRubles } from "@dental/shared";
import { TaxDeductionCertificateModal } from "../documents/DocumentsStudioModal";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import { useAppStore } from "../../store/appStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { readOptionalStringProp } from "../../utils/typeGuards";
import { DenteButton, DenteSegmented, ResponsiveModalSurface } from "../ui";
import { DentePrintEngine } from "../print/DentePrintEngine";
import "./egiszRemd.css";

export interface TaxDeductionCertificateDrawerProps {
	readonly patientName: string;
	readonly patientInn?: string | undefined;
	readonly payments?: readonly FnsTaxPaymentItem[] | undefined;
	readonly defaultYear?: number | undefined;
	readonly selectedYear?: number | undefined;
	readonly onSelectYear?: ((year: number) => void) | undefined;
	readonly hideInlineActions?: boolean | undefined;
	readonly onOpenFullForm?: (() => void) | undefined;
	readonly onPrintCertificate?: ((year: number) => void) | undefined;
	readonly onExportPdf?: ((year: number) => void) | undefined;
}

export const TaxDeductionCertificateDrawer: React.FC<TaxDeductionCertificateDrawerProps> = ({
	patientName,
	patientInn = "",
	payments,
	defaultYear = 2026,
	selectedYear: controlledYear,
	onSelectYear,
	hideInlineActions = false,
	onOpenFullForm,
	onPrintCertificate,
}) => {
	const [internalYear, setInternalYear] = useState<number>(defaultYear);
	const selectedYear = controlledYear ?? internalYear;
	const setSelectedYear = onSelectYear ?? setInternalYear;
	const [relationshipCode, setRelationshipCode] = useState<string>("1");
	const [isFullModalOpen, setIsFullModalOpen] = useState(false);
	const years = [2026, 2025, 2024, 2023] as const;

	const effectivePayments = payments ?? (isDemoShowcaseMode() ? SAMPLE_FNS_TAX_1151156_PRESET.payments : []);
	const totalKopecks = effectivePayments.reduce((sum, p) => sum + (p.amountKopecks || 0), 0);
	const code1Kopecks = effectivePayments.filter((p) => p.serviceCode === "1").reduce((sum, p) => sum + (p.amountKopecks || 0), 0);
	const code2Kopecks = effectivePayments.filter((p) => p.serviceCode === "2").reduce((sum, p) => sum + (p.amountKopecks || 0), 0);

	return (
		<div className="egisz-tax-drawer space-y-4" data-testid="tax-deduction-drawer">
			<div className="space-y-1.5">
				<label className="block text-xs font-medium text-[var(--ink-muted)]">Отчетный налоговый период</label>
				<DenteSegmented<string>
					ariaLabel="Отчетный налоговый период"
					className="w-full sm:w-auto"
					mobileLayout="grid2"
					value={String(selectedYear)}
					onChange={(val) => setSelectedYear(Number(val))}
					options={years.map((y) => ({
						value: String(y),
						label: `${y} год`,
					}))}
				/>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-4">
				<div className="text-xs font-medium text-[var(--ink-muted)]">Оплачено за медицинские услуги</div>
				<div className="mt-1 text-2xl font-bold font-mono tabular-nums text-[var(--ink)]" data-testid="tax-total-amount">
					{`${formatKopecksToRubles(totalKopecks)} ₽`}
				</div>
				<div className="mt-1 text-xs text-[var(--ink-muted)] font-mono tabular-nums">
					{`Обычное лечение (код 1): ${formatKopecksToRubles(code1Kopecks)} ₽ • Дорогостоящее (код 2): ${formatKopecksToRubles(code2Kopecks)} ₽`}
				</div>
			</div>

			<div className="space-y-1.5">
				<label className="block text-xs font-medium text-[var(--ink-muted)]">Получатель вычета</label>
				<DenteSegmented<string>
					ariaLabel="Получатель вычета"
					className="w-full sm:w-auto"
					mobileLayout="grid2"
					value={relationshipCode}
					onChange={setRelationshipCode}
					options={[
						{ value: "1", label: "Сам пациент" },
						{ value: "2", label: "Супруг(а)" },
						{ value: "3", label: "Родитель" },
						{ value: "4", label: "Ребенок" },
					]}
				/>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-3">
				<div className="text-sm font-semibold text-[var(--ink)]">{patientName}</div>
				<div className="text-xs text-[var(--ink-muted)] mt-0.5">
					ИНН: {patientInn || "не указан"} • Справка для налогового вычета (13% НДФЛ)
				</div>
			</div>

			<div className="space-y-2">
				<div className="text-xs font-semibold text-[var(--ink-muted)]">
					Подтвержденные оплаты ({effectivePayments.length})
				</div>
				{effectivePayments.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)] py-2">Нет зарегистрированных оплат за выбранный период</div>
				) : (
					effectivePayments.map((p, idx) => (
						<div
							key={idx}
							className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-3 py-2"
						>
							<div className="min-w-0">
								<div className="font-semibold text-xs text-[var(--ink)] truncate">{p.serviceDescription}</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{typeof p.date === "string" ? p.date : p.date.toLocaleDateString("ru-RU")} • Код: {p.serviceCode}
								</div>
							</div>
							<div className="font-semibold text-sm font-mono tabular-nums text-[var(--ink)] shrink-0">
								{`${formatKopecksToRubles(p.amountKopecks)} ₽`}
							</div>
						</div>
					))
				)}
			</div>

			{!hideInlineActions && (
				<div className="flex flex-col gap-2 pt-2">
					<DenteButton
						variant="primary"
						size="md"
						onClick={() => onPrintCertificate?.(selectedYear)}
						className="w-full egisz-primary-cta-btn"
						data-testid="print-fns-tax-btn"
						title="Печать бланка ФНС с QR-кодом"
						leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
					>
						Сформировать справку ФНС
					</DenteButton>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => (onOpenFullForm ? onOpenFullForm() : setIsFullModalOpen(true))}
						className="w-full"
						data-testid="open-full-tax-modal-btn"
					>
						Открыть полную форму справки (13% НДФЛ)
					</DenteButton>
				</div>
			)}

			{!onOpenFullForm && isFullModalOpen && (
				<TaxDeductionCertificateModal
					isOpen={isFullModalOpen}
					onClose={() => setIsFullModalOpen(false)}
					patientName={patientName}
					payerInn={patientInn}
				/>
			)}
		</div>
	);
};

export type EgiszHubSection = "queue" | "tax_deduction" | "extracts";

export interface EgiszCertificatesHubModalProps {
	readonly isOpen?: boolean | undefined;
	readonly onClose: () => void;
	readonly initialSection?: EgiszHubSection | undefined;
	readonly patientName?: string | undefined;
	readonly patientInn?: string | undefined;
	readonly clinicName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicOgrn?: string | undefined;
	readonly signerName?: string | undefined;
	readonly payments?: readonly FnsTaxPaymentItem[] | undefined;
	readonly records?: readonly RemdDocumentRecord[] | undefined;
	readonly onRetryRecord?: ((record: RemdDocumentRecord) => void) | undefined;
}

export const EgiszCertificatesHubModal: React.FC<EgiszCertificatesHubModalProps> = ({
	isOpen = true,
	onClose,
	initialSection = "queue",
	patientName = "Пациент",
	patientInn = "",
	clinicName: directClinicName,
	clinicInn: directClinicInn,
	clinicOgrn: directClinicOgrn,
	signerName: directSignerName,
	payments,
	records,
	onRetryRecord,
}) => {
	const [activeSection, setActiveSection] = useState<EgiszHubSection>(initialSection);
	const [selectedTaxYear, setSelectedTaxYear] = useState<number>(2026);
	const clinicProfileDraft = useAppStore((s) => s.clinicProfileDraft);
	const clinicSettings = useAppStore((s) => s.dashboard?.clinicSettings);
	const activeDoctorName = useAppStore((s) => s.activeDoctorName);
	if (!isOpen) return null;

	const isDemo = isDemoShowcaseMode();
	const effectiveRecords: readonly RemdDocumentRecord[] =
		records ?? (isDemo ? SAMPLE_REMD_JOURNAL_RECORDS : []);
	const effectivePayments = payments ?? (isDemo ? SAMPLE_FNS_TAX_1151156_PRESET.payments : []);

	const resolvedClinicName =
		directClinicName?.trim() ||
		clinicProfileDraft?.legalName?.trim() ||
		clinicProfileDraft?.clinicName?.trim() ||
		readOptionalStringProp(clinicSettings, "legalName") ||
		readOptionalStringProp(clinicSettings, "clinicName") ||
		(isDemo ? "ООО «ДЕНТЕ КЛИНИК»" : "");
	const resolvedClinicInn =
		directClinicInn?.trim() ||
		clinicProfileDraft?.inn?.trim() ||
		readOptionalStringProp(clinicSettings, "inn") ||
		(isDemo ? "7701987654" : "");
	const resolvedClinicOgrn =
		directClinicOgrn?.trim() ||
		clinicProfileDraft?.ogrn?.trim() ||
		readOptionalStringProp(clinicSettings, "ogrn") ||
		(isDemo ? "1157746000000" : "");
	const resolvedSignerName =
		directSignerName?.trim() ||
		readOptionalStringProp(clinicProfileDraft, "chiefDoctorName") ||
		readOptionalStringProp(clinicSettings, "chiefDoctorName") ||
		readOptionalStringProp(clinicSettings, "directorFullName") ||
		activeDoctorName?.trim() ||
		"Руководитель медицинской организации";

	const openPrint = (html: string) => {
		DentePrintEngine.printHtml(html, {
			iframeId: "dente-egisz-cert-print-iframe",
			title: "Справка об оплате медицинских услуг",
		});
	};

	const handlePrintFns = (taxYear: number) => {
		openPrint(generateFnsTaxCertificatePrintHtml({
			documentNumber: `FNS-${taxYear}-001`,
			documentDate: new Date().toISOString(),
			taxYear,
			clinic: { name: resolvedClinicName, inn: resolvedClinicInn, ogrn: resolvedClinicOgrn },
			taxpayer: { fullName: patientName, inn: patientInn || undefined },
			patient: { fullName: patientName, relationshipCode: "1" },
			payments: [...effectivePayments],
			signer: { fullName: resolvedSignerName, position: "Главный врач" },
		}));
	};

	const handleOpenFullTaxForm = () => {
		onClose();
		useModalOrchestratorStore.getState().open({
			kind: "consents",
			docId: "tax_deduction",
		});
	};

	const taxFooter = activeSection === "tax_deduction" ? (
		<div className="flex flex-wrap items-center justify-end gap-2 w-full">
			<DenteButton
				variant="secondary"
				size="md"
				onClick={onClose}
			>
				Отмена
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="md"
				onClick={handleOpenFullTaxForm}
				data-testid="open-full-tax-modal-btn"
			>
				Полная форма (13% НДФЛ)
			</DenteButton>
			<DenteButton
				variant="primary"
				size="md"
				onClick={() => handlePrintFns(selectedTaxYear)}
				className="egisz-primary-cta-btn"
				data-testid="print-fns-tax-btn"
				title="Печать бланка ФНС с QR-кодом"
				leftIcon={<CheckCircle2 className="w-4 h-4" strokeWidth={1.75} />}
			>
				Сформировать справку ФНС
			</DenteButton>
		</div>
	) : undefined;

	return (
		<ResponsiveModalSurface
			open={isOpen}
			onClose={onClose}
			title="ЕГИСЗ и официальные справки"
			subtitle="Фоновая отправка в Минздрав и печать справок пациентам"
			size="xl"
			footer={taxFooter}
			testId="egisz-certificates-hub-modal"
		>
			<div className="space-y-4">
				<DenteSegmented<EgiszHubSection>
					ariaLabel="Разделы справок и ЕГИСЗ"
					className="max-sm:flex-wrap max-sm:overflow-visible max-sm:w-full"
					value={activeSection}
					onChange={setActiveSection}
					options={[
						{
							value: "queue",
							label: "Фоновый журнал",
							shortLabel: "Журнал",
							icon: <Archive className="w-4 h-4" strokeWidth={1.75} />,
						},
						{
							value: "tax_deduction",
							label: "Справка для налогового вычета",
							shortLabel: "Вычет 13%",
							icon: <Receipt className="w-4 h-4" strokeWidth={1.75} />,
						},
						{
							value: "extracts",
							label: "Выписки и справки",
							shortLabel: "Выписки",
							icon: <FileText className="w-4 h-4" strokeWidth={1.75} />,
						},
					]}
				/>

				<div>
					{activeSection === "queue" && (
						<EgiszBackgroundQueueTable records={effectiveRecords} onRetryRecord={onRetryRecord} />
					)}
					{activeSection === "tax_deduction" && (
						<TaxDeductionCertificateDrawer
							patientName={patientName}
							patientInn={patientInn}
							payments={effectivePayments}
							selectedYear={selectedTaxYear}
							onSelectYear={setSelectedTaxYear}
							hideInlineActions={true}
							onOpenFullForm={handleOpenFullTaxForm}
							onPrintCertificate={handlePrintFns}
						/>
					)}
					{activeSection === "extracts" && (
						<MedicalRecordExtractDrawer
							patientName={patientName}
							clinicName={resolvedClinicName}
							onPrintExtract={(p) => openPrint(generateMedicalRecordExtractPrintHtml(p))}
						/>
					)}
				</div>
			</div>
		</ResponsiveModalSurface>
	);
};
