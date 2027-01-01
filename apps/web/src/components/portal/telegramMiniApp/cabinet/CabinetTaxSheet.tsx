import React, { memo, useMemo } from "react";
import {
	CheckCircle2,
	Download,
	FileCheck2,
	RefreshCw,
	ShieldCheck,
	X,
} from "lucide-react";
import { generateQrCodeSvg, sanitizeSignatureSvg, type WorldCurrencyCode } from "@dental/shared";
import { getClinicWallClockParts } from "@dental/shared/time/clinicTime";
import { useClinicLocale } from "../../../../i18n/ClinicLocaleContext";
import { formatMajorDisplayMoney } from "../../../../i18n/formatDisplayMoney";
import { useEffectiveClinicTimezone } from "../../../../lib/effectiveClinicTimezone";
import { DenteButton } from "../../../ui/DenteButton";
import { DenteInput } from "../../../ui/DenteInput";
import { DenteRadioGroup } from "../../../ui/DenteRadioGroup";
import { DenteSegmented } from "../../../ui/DenteSegmented";

export type PayerType = "self" | "child" | "spouse";

const PAYER_TYPE_OPTIONS: readonly { readonly id: PayerType; readonly label: string }[] = [
	{ id: "self", label: "За себя" },
	{ id: "child", label: "За ребёнка" },
	{ id: "spouse", label: "За супруга" },
];

export interface CabinetTaxSheetProps {
	readonly isOpen: boolean;
	readonly onClose: () => void;
	readonly taxYear: number;
	readonly onChangeTaxYear: (year: number) => void;
	readonly payerType: PayerType;
	readonly onChangePayerType: (type: PayerType) => void;
	readonly payerFullName: string;
	readonly onChangePayerFullName: (name: string) => void;
	readonly payerInn: string;
	readonly onChangePayerInn: (inn: string) => void;
	readonly payerPassport: string;
	readonly onChangePayerPassport: (passport: string) => void;
	readonly serviceCode: "1" | "2";
	readonly onChangeServiceCode: (code: "1" | "2") => void;
	readonly isTaxCertGenerated: boolean;
	readonly onGenerateCert: () => void;
	readonly onResetCert: () => void;
	readonly calculatedDeduction: number;
	readonly totalYearExpense: number;
	readonly taxCopiedNotice: boolean;
	readonly clinicName?: string | undefined;
	readonly clinicInn?: string | undefined;
	readonly clinicKpp?: string | undefined;
	readonly clinicLicense?: string | undefined;
	readonly certificateNumber?: string | undefined;
	readonly issueDate?: string | undefined;
	readonly clinicTimezone?: string | undefined;
	readonly onDownloadTaxCert: () => void;
	readonly onTriggerHaptic?: (style?: "light" | "medium" | "heavy") => void;
	readonly currencyCode?: WorldCurrencyCode | undefined;
	readonly locale?: string | undefined;
}

export const CabinetTaxSheet: React.FC<CabinetTaxSheetProps> = memo(({
	isOpen,
	onClose,
	taxYear,
	onChangeTaxYear,
	payerType,
	onChangePayerType,
	payerFullName,
	onChangePayerFullName,
	payerInn,
	onChangePayerInn,
	payerPassport,
	onChangePayerPassport,
	serviceCode,
	onChangeServiceCode,
	isTaxCertGenerated,
	onGenerateCert,
	onResetCert,
	calculatedDeduction,
	totalYearExpense,
	taxCopiedNotice,
	clinicName,
	clinicInn,
	clinicKpp,
	clinicLicense,
	certificateNumber,
	issueDate,
	clinicTimezone,
	onDownloadTaxCert,
	onTriggerHaptic,
	currencyCode,
	locale,
}) => {
	const clinicLocale = useClinicLocale();
	const effectiveCurrency = currencyCode ?? clinicLocale.currencyCode;
	const effectiveLocale =
		locale ??
		(currencyCode !== undefined && currencyCode !== clinicLocale.currencyCode
			? undefined
			: clinicLocale.staffUiLocale);
	const moneyOpts = {
		currencyCode: effectiveCurrency,
		...(effectiveLocale !== undefined ? { locale: effectiveLocale } : {}),
		...(effectiveCurrency === "RUB" ? { trimWholeFraction: true } : {}),
	};
	const rfLimitFormatted = formatMajorDisplayMoney(150000, {
		currencyCode: "RUB",
		locale: "ru-RU",
		trimWholeFraction: true,
	});
	const clinicTz = useEffectiveClinicTimezone(clinicTimezone);
	const certNum = certificateNumber || `СПР-${taxYear}/${payerInn ? payerInn.slice(-4) : "001"}`;
	const certDate =
		issueDate ||
		new Date().toLocaleDateString(effectiveLocale ?? "ru-RU", { timeZone: clinicTz });
	const availableTaxYears = useMemo(() => {
		const currentYear = getClinicWallClockParts(new Date(), clinicTz).year;
		const baseYears = [currentYear, currentYear - 1, currentYear - 2];
		return baseYears.includes(taxYear) ? baseYears : [taxYear, ...baseYears];
	}, [taxYear, clinicTz]);

	const qrPayload = useMemo(() => {
		const cleanClinicInn = clinicInn ? clinicInn.replace(/\D/g, "") : "";
		const cleanPayerInn = payerInn ? payerInn.replace(/\D/g, "") : "";
		return `FNS|KND1151156|${certNum}|${taxYear}|${cleanClinicInn}|${cleanPayerInn}|SUM:${totalYearExpense}`;
	}, [certNum, taxYear, clinicInn, payerInn, totalYearExpense]);

	const qrSvg = useMemo(() => {
		return generateQrCodeSvg(qrPayload, { size: 56, margin: 1 });
	}, [qrPayload]);

	if (!isOpen) return null;

	return (
		<div
			className="tg-sheet-backdrop"
			onClick={() => {
				onClose();
				onTriggerHaptic?.("light");
			}}
		>
			<div
				className="tg-bottom-sheet tg-tax-sheet"
				onClick={(e) => e.stopPropagation()}
			>
				{/* Тактильный хэндл для свайпа */}
				<div className="tg-sheet-handle" />

				{/* Шапка шторки */}
				<div className="tg-sheet-header">
					<div>
						<div className="tg-sheet-title">
							<FileCheck2 size={18} className="text-[var(--primary-text)]" />
							<span>Справка для налогового вычета</span>
						</div>
						<div className="tg-sheet-subtitle">
							Для оформления социального вычета на лечение (13%)
						</div>
					</div>
					<DenteButton
						variant="ghost"
						size="sm"
						aria-label="Закрыть"
						className="rounded-full shrink-0"
						onClick={() => {
							onClose();
							onTriggerHaptic?.("light");
						}}
					>
						<X className="w-4 h-4 shrink-0" />
					</DenteButton>
				</div>

				{/* Тело шторки */}
				<div className="tg-sheet-body space-y-4">
					{!isTaxCertGenerated ? (
						<>
							{/* Выбор налогового периода */}
							<div>
								<label className="tg-field-label">
									Налоговый период (год оплаты):
								</label>
								<DenteSegmented
									ariaLabel="Налоговый период"
									fullWidth
									size="sm"
									value={String(taxYear)}
									onChange={(val) => {
										onChangeTaxYear(Number(val));
										onTriggerHaptic?.("light");
									}}
									options={availableTaxYears.map((y) => ({
										value: String(y),
										label: `${y} год`,
									}))}
								/>
							</div>

							{/* Кто выступает налогоплательщиком */}
							<div>
								<label className="tg-field-label">
									Кто выступает налогоплательщиком:
								</label>
								<DenteSegmented
									ariaLabel="Налогоплательщик"
									fullWidth
									size="sm"
									value={payerType}
									onChange={(val) => {
										onChangePayerType(val);
										onTriggerHaptic?.("light");
									}}
									options={PAYER_TYPE_OPTIONS.map((opt) => ({
										value: opt.id,
										label: opt.label,
									}))}
								/>
							</div>

							{/* Поля реквизитов налогоплательщика */}
							<div className="space-y-2.5 bg-[var(--paper-soft)] p-3 rounded-2xl border border-[var(--line)]">
								<DenteInput
									label="ФИО налогоплательщика:"
									type="text"
									value={payerFullName}
									onChange={(e) => onChangePayerFullName(e.target.value)}
									className="tg-field-input"
								/>

								<div className="grid grid-cols-2 gap-2">
									<DenteInput
										label="ИНН (12 цифр):"
										type="text"
										value={payerInn}
										maxLength={12}
										onChange={(e) => onChangePayerInn(e.target.value.replace(/\D/g, ""))}
										className="tg-field-input font-mono font-bold"
									/>
									<DenteInput
										label="Паспорт РФ:"
										type="text"
										value={payerPassport}
										onChange={(e) => onChangePayerPassport(e.target.value)}
										className="tg-field-input"
									/>
								</div>
							</div>

							{/* Код услуги ФНС */}
							<DenteRadioGroup<"1" | "2">
								label="Код медицинской услуги:"
								name="serviceCode"
								variant="card"
								value={serviceCode}
								onChange={onChangeServiceCode}
								options={[
									{
										value: "1",
										label: "Код 1 — Медицинские услуги",
										description: `Терапия, эндодонтия, гигиена (лимит ${rfLimitFormatted})`,
									},
									{
										value: "2",
										label: "Код 2 — Дорогостоящее лечение",
										description: "Дентальная имплантация, костная пластика (вычет БЕЗ лимита!)",
									},
								]}
							/>

							{/* Сводка и итоговая кнопка */}
							{totalYearExpense === 0 ? (
								<div className="p-3 rounded-xl bg-[var(--warning-soft)] border border-[var(--warning)]/30 text-[var(--ink)] text-xs">
									За {taxYear} год оплат не зарегистрировано. Справка для налогового вычета формируется строго на основании фактических фискальных чеков.
								</div>
							) : null}

							<div className="tg-deduction-summary-box">
								<span className="text-xs font-bold text-[var(--ink)]">
									Расчётная сумма вычета:
								</span>
								<span className="dente-money font-bold text-[var(--primary-text)] text-sm font-sans tabular-nums">
									+{formatMajorDisplayMoney(calculatedDeduction, moneyOpts)}
								</span>
							</div>

							<DenteButton
								variant="primary"
								size="md"
								fullWidth
								leftIcon={<CheckCircle2 className="w-4 h-4 shrink-0" />}
								onClick={() => {
									onGenerateCert();
									onTriggerHaptic?.("heavy");
								}}
							>
								Сформировать справку для налогового вычета (13% НДФЛ)
							</DenteButton>
						</>
					) : (
						/* Состояние готовой справки с печатью и QR-кодом */
						<div className="space-y-4">
							<div className="tg-tax-cert-preview">
								<div className="tg-cert-stamp-badge">
									<ShieldCheck size={16} className="text-[var(--ok-fg)]" />
									<span>Подписано УКЭП клиники</span>
								</div>

								<div className="text-center my-2">
									<div className="text-xs text-[var(--ink-muted)] font-medium">
										Справка для налогового вычета (13% НДФЛ)
									</div>
									<div className="text-sm font-bold text-[var(--ink)] mt-0.5">
										Справка об оплате медицинских услуг
									</div>
									<div className="text-[11px] text-[var(--ink-muted)]">
										№ {certNum} от {certDate}
									</div>
								</div>

								<div className="tg-cert-details-card space-y-1.5 my-3">
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">Клиника:</span>
										<span className="font-bold text-[var(--ink)] text-right">{clinicName || "Стоматологическая клиника"}</span>
									</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">ИНН / КПП:</span>
										<span className="font-mono text-[var(--ink)]">{clinicInn ? `${clinicInn}${clinicKpp ? ` / ${clinicKpp}` : ""}` : "—"}</span>
									</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">Лицензия:</span>
										<span className="text-[var(--ink)] text-right">{clinicLicense || "—"}</span>
									</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">Налогоплательщик:</span>
										<span className="font-bold text-[var(--ink)] text-right">{payerFullName || "—"}</span>
									</div>
									<div className="flex justify-between gap-2">
										<span className="text-[var(--ink-muted)]">ИНН физлица:</span>
										<span className="font-mono text-[var(--primary-text)] font-bold">{payerInn || "—"}</span>
									</div>
									<div className="flex justify-between pt-1 border-t border-[var(--line)]">
										<span className="text-[var(--ink)] font-bold">Сумма расходов:</span>
										<span className="dente-money font-bold text-[var(--ink)] font-sans tabular-nums">
											{formatMajorDisplayMoney(totalYearExpense, moneyOpts)}
										</span>
									</div>
								</div>

								{/* QR-код для Личного кабинета налогоплательщика */}
								<div className="flex items-center gap-3 bg-[var(--paper-soft)] p-2.5 rounded-xl border border-[var(--line)]">
									<div
										data-testid="tax-sheet-qr"
										data-preserve-white="true"
										className="w-14 h-14 bg-white dark:bg-white rounded-lg p-0.5 flex items-center justify-center flex-shrink-0 border border-[var(--line)] overflow-hidden"
										dangerouslySetInnerHTML={{ __html: sanitizeSignatureSvg(qrSvg) }}
									/>
									<div className="text-[11px] text-[var(--ink-muted)] leading-tight">
										<span className="font-bold text-[var(--primary-text)] block mb-0.5">
											QR-код для быстрой загрузки:
										</span>
										Отсканируйте камерой в приложении «Налоги ФЛ» для мгновенной предзаполненной декларации.
									</div>
								</div>
							</div>

							{/* Кнопки скачивания и отправки */}
							<div className="space-y-2">
								<DenteButton
									variant="primary"
									size="md"
									fullWidth
									leftIcon={<Download className="w-4 h-4 shrink-0" />}
									onClick={() => {
										onDownloadTaxCert();
										onTriggerHaptic?.("medium");
									}}
								>
									Скачать справку (PDF с печатью)
								</DenteButton>

								<DenteButton
									variant="secondary"
									size="md"
									fullWidth
									leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
									onClick={() => {
										onResetCert();
										onTriggerHaptic?.("light");
									}}
								>
									Изменить реквизиты или год
								</DenteButton>
							</div>

							{taxCopiedNotice && (
								<div className="p-2.5 rounded-xl bg-[var(--success-soft)] border border-[var(--success)]/40 text-[var(--ok-fg)] text-xs font-bold text-center">
									✓ Справка для налогового вычета (13% НДФЛ) сформирована и готова к отправке в ФНС!
								</div>
							)}
						</div>
					)}
				</div>
			</div>
		</div>
	);
});

CabinetTaxSheet.displayName = "CabinetTaxSheet";
