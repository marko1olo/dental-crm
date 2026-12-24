import React, { useState } from "react";
import { Archive, CheckCircle2, FileText, Receipt } from "lucide-react";
import { EgiszBackgroundQueueTable } from "./EgiszBackgroundQueueTable";
import { MedicalRecordExtractDrawer } from "./MedicalRecordExtractDrawer";
import type { RemdDocumentRecord } from "./egiszJournalData";
import { SAMPLE_REMD_JOURNAL_RECORDS } from "./egiszJournalData";
import { generateFnsTaxCertificatePrintHtml, generateMedicalRecordExtractPrintHtml } from "./egiszRemdPrintTemplates";
import { SAMPLE_FNS_TAX_1151156_PRESET } from "./sampleFnsTaxPreset";
import type { FnsTaxPaymentItem } from "./cdaR2/fnsTaxTypes";
import { formatKopecksRu } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, getClinicTodayYmd, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { TaxDeductionCertificateModal } from "../documents/DocumentsStudioModal";
import { isDemoShowcaseMode } from "../../lib/demoMode.js";
import { useAppStore } from "../../store/appStore";
import { useModalOrchestratorStore } from "../../store/modalOrchestratorStore";
import { readOptionalStringProp } from "../../utils/typeGuards";
import { DenteButton, DenteMoney, DenteSegmented, DenteSelect, ResponsiveModalSurface } from "../ui";
import { DentePrintEngine } from "../print/DentePrintEngine";
import "./egiszRemd.css";

function formatPaymentDateRu(raw: string | Date): string {
	const parsed = raw instanceof Date ? raw : new Date(raw);
	if (Number.isNaN(parsed.getTime())) return typeof raw === "string" ? raw : "";
	return parsed.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

export function resolveClinicCurrentYear(
	clinicTimezone?: string | null,
	now: Date | string | number = new Date(),
): number {
	const candidate = clinicTimezone?.trim();
	const resolvedTz = candidate && isValidIanaTimeZone(candidate) ? candidate : DEFAULT_CLINIC_TIMEZONE;
	return Number.parseInt(getClinicTodayYmd(resolvedTz, now).slice(0, 4), 10);
}

export function buildTaxYearOptions(
	clinicTimezone?: string | null,
	selectedYear?: number,
	now: Date | string | number = new Date(),
	count = 4,
): readonly number[] {
	const currentYear = resolveClinicCurrentYear(clinicTimezone, now);
	const years = Array.from({ length: count }, (_, idx) => currentYear - idx);
	if (typeof selectedYear === "number" && Number.isInteger(selectedYear) && !years.includes(selectedYear)) {
		years.push(selectedYear);
		years.sort((a, b) => b - a);
	}
	return years;
}

export interface TaxDeductionCertificateDrawerProps {
	readonly patientName: string;
	readonly patientInn?: string | undefined;
	readonly payments?: readonly FnsTaxPaymentItem[] | undefined;
	readonly defaultYear?: number | undefined;
	readonly selectedYear?: number | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly referenceDate?: Date | string | number | undefined;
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
	defaultYear,
	selectedYear: controlledYear,
	clinicTimezone,
	referenceDate,
	onSelectYear,
	hideInlineActions = false,
	onOpenFullForm,
	onPrintCertificate,
}) => {
	const currentYear = resolveClinicCurrentYear(clinicTimezone, referenceDate);
	const [internalYear, setInternalYear] = useState<number>(defaultYear ?? currentYear);
	const selectedYear = controlledYear ?? internalYear;
	const setSelectedYear = onSelectYear ?? setInternalYear;
	const [relationshipCode, setRelationshipCode] = useState<string>("1");
	const [isFullModalOpen, setIsFullModalOpen] = useState(false);
	const years = buildTaxYearOptions(clinicTimezone, selectedYear, referenceDate);

	const effectivePayments = payments ?? (isDemoShowcaseMode() ? SAMPLE_FNS_TAX_1151156_PRESET.payments : []);
	const totalKopecks = effectivePayments.reduce((sum, p) => sum + (p.amountKopecks || 0), 0);
	const code1Kopecks = effectivePayments.filter((p) => p.serviceCode === "1").reduce((sum, p) => sum + (p.amountKopecks || 0), 0);
	const code2Kopecks = effectivePayments.filter((p) => p.serviceCode === "2").reduce((sum, p) => sum + (p.amountKopecks || 0), 0);

	return (
		<div className="egisz-tax-drawer space-y-2 sm:space-y-4" data-testid="tax-deduction-drawer">
			<div className="grid grid-cols-2 gap-2 sm:gap-3">
				<DenteSelect
					label="Отчетный налоговый период"
					ariaLabel="Отчетный налоговый период"
					value={String(selectedYear)}
					onChange={(val) => setSelectedYear(Number(val))}
					options={years.map((y) => ({
						value: String(y),
						label: `${y} год`,
					}))}
				/>
				<DenteSelect
					label="Получатель вычета"
					ariaLabel="Получатель вычета"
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

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-2.5 sm:p-4">
				<div className="text-xs font-medium text-[var(--ink-muted)]">Оплачено за медицинские услуги</div>
				<div className="mt-0.5 sm:mt-1" data-testid="tax-total-amount">
					<DenteMoney kopecks={totalKopecks} showKopecks size="hero" align="left" />
				</div>
				<div className="mt-0.5 sm:mt-1 text-[11px] sm:text-xs text-[var(--ink-muted)] font-mono tabular-nums">
					{`Обычное лечение (код 1): ${formatKopecksRu(code1Kopecks)} • Дорогостоящее (код 2): ${formatKopecksRu(code2Kopecks)}`}
				</div>
			</div>

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper)] p-2.5 sm:p-3">
				<div className="text-sm font-semibold text-[var(--ink)]">{patientName.trim() || "—"}</div>
				<div className="text-xs text-[var(--ink-muted)] mt-0.5">
					{patientInn.trim() ? `ИНН: ${patientInn.trim()} • ` : ""}Справка для налогового вычета (13% НДФЛ)
				</div>
			</div>

			<div className="space-y-1.5 sm:space-y-2">
				<div className="text-xs font-semibold text-[var(--ink-muted)]">
					Подтвержденные оплаты ({effectivePayments.length})
				</div>
				{effectivePayments.length === 0 ? (
					<div className="text-xs text-[var(--ink-muted)] py-2">Нет зарегистрированных оплат за выбранный период</div>
				) : (
					effectivePayments.map((p, idx) => (
						<div
							key={idx}
							className="flex items-center justify-between gap-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] px-2.5 sm:px-3 py-1.5 sm:py-2"
						>
							<div className="min-w-0 flex-1">
								<div className="font-semibold text-xs text-[var(--ink)] leading-snug">{p.serviceDescription}</div>
								<div className="text-xs text-[var(--ink-muted)]">
									{formatPaymentDateRu(p.date)} • Код: {p.serviceCode}
								</div>
							</div>
							<div className="shrink-0">
								<DenteMoney kopecks={p.amountKopecks} showKopecks size="sm" />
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
	readonly clinicTimezone?: string | undefined;
	readonly signerName?: string | undefined;
	readonly payments?: readonly FnsTaxPaymentItem[] | undefined;
	readonly records?: readonly RemdDocumentRecord[] | undefined;
	readonly onRetryRecord?: ((record: RemdDocumentRecord) => void) | undefined;
}

export const EgiszCertificatesHubModal: React.FC<EgiszCertificatesHubModalProps> = ({
	isOpen = true,
	onClose,
	initialSection = "queue",
	patientName = "",
	patientInn = "",
	clinicName: directClinicName,
	clinicInn: directClinicInn,
	clinicOgrn: directClinicOgrn,
	clinicTimezone: directClinicTimezone,
	signerName: directSignerName,
	payments,
	records,
	onRetryRecord,
}) => {
	const clinicProfileDraft = useAppStore((s) => s.clinicProfileDraft);
	const clinicSettings = useAppStore((s) => s.dashboard?.clinicSettings);
	const activeDoctorName = useAppStore((s) => s.activeDoctorName);
	const resolvedClinicTimezone =
		directClinicTimezone?.trim() ||
		readOptionalStringProp(clinicSettings, "timezone") ||
		readOptionalStringProp(clinicSettings, "clinicTimezone") ||
		DEFAULT_CLINIC_TIMEZONE;
	const [activeSection, setActiveSection] = useState<EgiszHubSection>(initialSection);
	const [selectedTaxYear, setSelectedTaxYear] = useState<number>(() =>
		resolveClinicCurrentYear(resolvedClinicTimezone),
	);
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
		"";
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
		<div className="flex flex-wrap max-md:grid max-md:grid-cols-[auto_1fr] items-center justify-end gap-2 w-full">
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
				className="max-md:w-full max-md:text-xs"
			>
				<span className="hidden md:inline">Полная форма (13% НДФЛ)</span>
				<span className="md:hidden">Полная форма</span>
			</DenteButton>
			<DenteButton
				variant="primary"
				size="md"
				onClick={() => handlePrintFns(selectedTaxYear)}
				className="egisz-primary-cta-btn max-md:col-span-2 max-md:w-full"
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
			mobilePresentation="fullscreen-sheet"
			initialFocus="surface"
			footer={taxFooter}
			testId="egisz-certificates-hub-modal"
		>
			<div className="space-y-3 sm:space-y-4 pb-4 sm:min-h-[680px]">
				<div className="md:hidden">
					<DenteSelect
						label="Раздел"
						ariaLabel="Разделы справок и ЕГИСЗ"
						value={activeSection}
						onChange={(val) => {
							if (val === "queue" || val === "tax_deduction" || val === "extracts") {
								setActiveSection(val);
							}
						}}
						options={[
							{ value: "queue", label: "Фоновый журнал" },
							{ value: "tax_deduction", label: "Справка для налогового вычета (13%)" },
							{ value: "extracts", label: "Выписки и справки" },
						]}
					/>
				</div>
				<div className="hidden md:block">
					<DenteSegmented<EgiszHubSection>
						ariaLabel="Разделы справок и ЕГИСЗ"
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
				</div>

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
							clinicTimezone={resolvedClinicTimezone}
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
