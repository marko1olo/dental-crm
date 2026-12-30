/**
 * PatientImplantPassportsPanel.tsx — Боевая панель сохранённых паспортов имплантатов,
 * регистрации по коду с упаковки и замера стабильности (Osstell RFA).
 * Встроена во вкладку «Паспорт имплантата» ChairsideSurgeryHubModal (Мандаты 8e, 8x, 8am, 8be, 8bi, 8zq).
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
	Activity,
	AlertTriangle,
	CheckCircle2,
	ExternalLink,
	Plus,
	QrCode,
	RefreshCw,
	ShieldCheck,
} from "lucide-react";
import { parseGs1ImplantUdi } from "@dental/shared";
import { DEFAULT_CLINIC_TIMEZONE, formatDateIsoInTimeZone, isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { DenteButton } from "../../ui/DenteButton";
import { DenteInput } from "../../ui/DenteInput";
import { DenteSegmented } from "../../ui/DenteSegmented";
import { DenteSelect } from "../../ui/DenteSelect";
import { clientLogger } from "../../../services/logging/clientLogger";
import {
	buildPublicImplantPassportUrl,
	extractTokenFromQrPublicPath,
} from "../../../lib/publicPortalRoute";
import { isUuid } from "../resolveSurgeryPatient";
import {
	computeDaysPostOp,
	createImplantManufacturerClaimApi,
	fetchClinicImplantRegistryApi,
	fetchPatientImplantInstallationsApi,
	fetchPatientImplantPassportsApi,
	getImplantPassportStatusLabel,
	getMilestoneStatusLabel,
	getMilestoneTypeLabel,
	getStabilityStatusLabel,
	recordImplantIsqApi,
	scanInstallImplantApi,
	updateImplantCheckpointApi,
	type ImplantPassportWithCheckpointsDto,
	type PatientImplantInstallationSummary,
	type RecordImplantIsqResponse,
	type ScanInstallImplantResponse,
} from "../surgeryHubApi";
import { showToast } from "../../GlobalToast";

export type ImplantScanInputMode = "barcode" | "manual";

export interface PatientImplantPassportsViewProps {
	readonly patientId: string;
	readonly defaultToothFdi: number | null;
	readonly clinicTimeZone?: string | undefined;
	readonly passports: readonly ImplantPassportWithCheckpointsDto[];
	readonly isLoadingPassports: boolean;
	readonly passportsError: string | null;
	readonly onRetryLoad: () => void;
	readonly installations: readonly PatientImplantInstallationSummary[];
	readonly isLoadingInstallations: boolean;
	readonly isScanFormOpen: boolean;
	readonly onToggleScanForm: () => void;
	readonly scanMode: ImplantScanInputMode;
	readonly onChangeScanMode: (mode: ImplantScanInputMode) => void;
	readonly scanTooth: string;
	readonly onChangeScanTooth: (value: string) => void;
	readonly rawBarcode: string;
	readonly onChangeRawBarcode: (value: string) => void;
	readonly manualGtin: string;
	readonly onChangeManualGtin: (value: string) => void;
	readonly manualLot: string;
	readonly onChangeManualLot: (value: string) => void;
	readonly isSubmittingScan: boolean;
	readonly scanError: string | null;
	readonly scanSuccess: ScanInstallImplantResponse | null;
	readonly onSubmitScan: () => void;
	readonly isIsqFormOpen: boolean;
	readonly onToggleIsqForm: () => void;
	readonly selectedInstallationId: string;
	readonly onChangeSelectedInstallationId: (id: string) => void;
	readonly daysPostOp: string;
	readonly onChangeDaysPostOp: (value: string) => void;
	readonly isqAlong: string;
	readonly onChangeIsqAlong: (value: string) => void;
	readonly isqAcross: string;
	readonly onChangeIsqAcross: (value: string) => void;
	readonly isSubmittingIsq: boolean;
	readonly isqError: string | null;
	readonly isqSuccess: RecordImplantIsqResponse | null;
	readonly onSubmitIsq: () => void;
	readonly onCompleteCheckpoint?: ((checkpointId: string) => void) | undefined;
	readonly onSubmitManufacturerClaim?: ((passportId: string, reason: string) => void) | undefined;
	readonly busyCheckpointId?: string | null | undefined;
	readonly claimingPassportId?: string | null | undefined;
	readonly clinicRegistryCount?: number | null | undefined;
	readonly onRefreshClinicRegistry?: (() => void) | undefined;
}

function formatDateRu(raw: string | null | undefined, tz: string): string {
	if (!raw) return "Не указана";
	const parsed = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T12:00:00Z`) : new Date(raw);
	if (Number.isNaN(parsed.getTime())) return raw;
	const safeTz = isValidIanaTimeZone(tz) ? tz : DEFAULT_CLINIC_TIMEZONE;
	const ymd = formatDateIsoInTimeZone(parsed, safeTz);
	const parts = ymd.split("-");
	if (parts.length !== 3) return ymd;
	return `${parts[2]}.${parts[1]}.${parts[0]}`;
}

function getPassportBadgeClass(status: ImplantPassportWithCheckpointsDto["status"]): string {
	if (status === "loaded" || status === "ready_for_loading") {
		return "bg-[var(--success-soft)] text-[var(--ink)] border border-[var(--success)]/30";
	}
	if (status === "explanted") {
		return "bg-[var(--danger-soft)] text-[var(--ink)] border border-[var(--danger)]/30";
	}
	return "bg-[var(--paper-soft)] text-[var(--ink)] border border-[var(--line)]";
}

function getCheckpointBadgeClass(status: ImplantPassportWithCheckpointsDto["checkpoints"][number]["status"]): string {
	if (status === "completed") {
		return "bg-[var(--success-soft)] border-[var(--success)]/30 text-[var(--ink)]";
	}
	if (status === "failed") {
		return "bg-[var(--danger-soft)] border-[var(--danger)]/30 text-[var(--ink)]";
	}
	return "bg-[var(--paper-soft)] border-[var(--line)] text-[var(--muted)]";
}

export const PatientImplantPassportsView: React.FC<PatientImplantPassportsViewProps> = ({
	patientId,
	clinicTimeZone = DEFAULT_CLINIC_TIMEZONE,
	passports,
	isLoadingPassports,
	passportsError,
	onRetryLoad,
	installations,
	isLoadingInstallations,
	isScanFormOpen,
	onToggleScanForm,
	scanMode,
	onChangeScanMode,
	scanTooth,
	onChangeScanTooth,
	rawBarcode,
	onChangeRawBarcode,
	manualGtin,
	onChangeManualGtin,
	manualLot,
	onChangeManualLot,
	isSubmittingScan,
	scanError,
	scanSuccess,
	onSubmitScan,
	isIsqFormOpen,
	onToggleIsqForm,
	selectedInstallationId,
	onChangeSelectedInstallationId,
	daysPostOp,
	onChangeDaysPostOp,
	isqAlong,
	onChangeIsqAlong,
	isqAcross,
	onChangeIsqAcross,
	isSubmittingIsq,
	isqError,
	isqSuccess,
	onSubmitIsq,
	onCompleteCheckpoint,
	onSubmitManufacturerClaim,
	busyCheckpointId,
	claimingPassportId,
	clinicRegistryCount,
	onRefreshClinicRegistry,
}) => {
	const [openClaimPassportId, setOpenClaimPassportId] = useState<string | null>(null);
	const [claimReasonInput, setClaimReasonInput] = useState<string>(
		"Отсутствие остеоинтеграции (периимплантит / подвижность)",
	);
	const hasBoundPatient = isUuid(patientId);
	const barcodePreview = useMemo(() => {
		const trimmed = rawBarcode.trim();
		if (trimmed.length < 14) return null;
		return parseGs1ImplantUdi(trimmed);
	}, [rawBarcode]);

	const installationOptions = useMemo(
		() =>
			installations.map((inst) => ({
				value: inst.id,
				label: `Зуб #${inst.toothNumberFdi} · ${inst.implantBrand} ${inst.implantDiameterMm}×${inst.implantLengthMm} мм`,
				description: `Установлен ${formatDateRu(inst.installedAt, clinicTimeZone)}`,
			})),
		[installations, clinicTimeZone],
	);

	const activeInstallation =
		installations.find((inst) => inst.id === selectedInstallationId) ?? installations[0] ?? null;

	return (
		<section
			className="p-3 sm:p-4 rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] space-y-3 min-w-0 max-w-full overflow-x-clip"
			data-testid="patient-implant-passports-panel"
			aria-label="Паспорта установленных имплантатов"
		>
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<div className="flex items-center gap-2 min-w-0">
					<ShieldCheck className="w-4 h-4 shrink-0 text-[var(--primary-text)]" />
					<h4 className="text-sm font-semibold text-[var(--ink)]">
						Паспорта пациента и стабильность
					</h4>
					{clinicRegistryCount !== null && clinicRegistryCount !== undefined && (
						<span className="text-[11px] text-[var(--muted)]">
							(реестр клиники: {clinicRegistryCount})
						</span>
					)}
				</div>
				{hasBoundPatient && (
					<div className="flex items-center gap-2 flex-wrap shrink-0">
						{onRefreshClinicRegistry && (
							<DenteButton
								type="button"
								variant="ghost"
								size="sm"
								onClick={onRefreshClinicRegistry}
								leftIcon={<RefreshCw className="w-3.5 h-3.5 shrink-0" />}
								className="max-md:min-h-[44px]"
								data-testid="btn-refresh-clinic-implant-registry"
							>
								Реестр клиники
							</DenteButton>
						)}
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onToggleScanForm}
							leftIcon={<Plus className="w-4 h-4 shrink-0" />}
							className="max-md:min-h-[44px]"
							data-testid="btn-toggle-scan-install-form"
						>
							{isScanFormOpen ? "Свернуть упаковку" : "Добавить по упаковке"}
						</DenteButton>
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							onClick={onToggleIsqForm}
							leftIcon={<Activity className="w-4 h-4 shrink-0" />}
							className="max-md:min-h-[44px]"
							data-testid="btn-toggle-isq-form"
						>
							{isIsqFormOpen ? "Свернуть замер" : "Записать стабильность"}
						</DenteButton>
					</div>
				)}
			</div>

			{!hasBoundPatient ? (
				<p
					className="text-xs text-[var(--muted)] p-3 rounded-lg border border-[var(--line)] bg-[var(--paper)]"
					data-testid="implant-passports-unbound-note"
				>
					Выберите карту пациента на вкладке «Протокол», чтобы увидеть сохранённые паспорта,
					зарегистрировать упаковку или записать стабильность имплантата.
				</p>
			) : (
				<div className="space-y-3">
					{/* Блок 1: Регистрация установленного имплантата по упаковке (<= 3 полей) */}
					{isScanFormOpen && (
						<div
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3"
							data-testid="implant-scan-install-form"
						>
							<div className="flex items-center justify-between gap-2 flex-wrap">
								<span className="text-xs font-semibold text-[var(--ink)]">
									Регистрация по упаковке
								</span>
								<DenteSegmented<ImplantScanInputMode>
									value={scanMode}
									onChange={onChangeScanMode}
									size="sm"
									ariaLabel="Способ ввода маркировки"
									options={[
										{ value: "barcode", label: "По штрихкоду", testId: "scan-mode-barcode" },
										{ value: "manual", label: "Вручную", testId: "scan-mode-manual" },
									]}
								/>
							</div>

							<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
								<DenteInput
									label="Зуб (постоянный)"
									type="number"
									min={11}
									max={48}
									value={scanTooth}
									onChange={(e) => onChangeScanTooth(e.target.value)}
									placeholder="46"
									data-testid="input-scan-tooth"
								/>
								{scanMode === "barcode" ? (
									<div className="sm:col-span-2">
										<DenteInput
											label="Код с упаковки"
											type="text"
											value={rawBarcode}
											onChange={(e) => onChangeRawBarcode(e.target.value)}
											placeholder="(01)08806140001234(17)281031(10)24C1102"
											hint="Отсканируйте квадратный код или вставьте строку целиком"
											data-testid="input-scan-raw-barcode"
										/>
									</div>
								) : (
									<>
										<DenteInput
											label="Код товара (14 цифр)"
											type="text"
											inputMode="numeric"
											maxLength={14}
											value={manualGtin}
											onChange={(e) => onChangeManualGtin(e.target.value)}
											placeholder="08806140001234"
											data-testid="input-scan-gtin"
										/>
										<DenteInput
											label="Номер партии"
											type="text"
											maxLength={64}
											value={manualLot}
											onChange={(e) => onChangeManualLot(e.target.value)}
											placeholder="24C1102"
											data-testid="input-scan-lot"
										/>
									</>
								)}
							</div>

							{scanMode === "barcode" && barcodePreview && (
								<div
									className={`text-xs p-2 rounded-lg border ${
										barcodePreview.isExpired || !barcodePreview.valid
											? "border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--ink)]"
											: "border-[var(--line)] bg-[var(--paper-soft)] text-[var(--ink)]"
									}`}
									data-testid="scan-barcode-preview"
								>
									{barcodePreview.isExpired
										? `Срок годности истёк (${formatDateRu(barcodePreview.expiryDateIso, clinicTimeZone)}). Проверьте упаковку.`
										: barcodePreview.valid
											? `Распознано: партия ${barcodePreview.lotNumber ?? "—"}, годен до ${formatDateRu(barcodePreview.expiryDateIso, clinicTimeZone)}`
											: "Код не распознался полностью — переключитесь на ввод вручную или пересканируйте."}
								</div>
							)}

							{scanError && (
								<div
									role="alert"
									className="text-xs p-2.5 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--ink)] flex items-start gap-2"
									data-testid="scan-install-error"
								>
									<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--danger)] mt-0.5" />
									<span>{scanError}</span>
								</div>
							)}

							{scanSuccess && (() => {
								const publicPassportToken =
									extractTokenFromQrPublicPath(scanSuccess.qrPublicPath) ??
									(scanSuccess.qrToken ? scanSuccess.qrToken.trim() : null);
								const publicPassportUrl = publicPassportToken
									? buildPublicImplantPassportUrl(publicPassportToken)
									: null;
								return (
									<div
										className="text-xs p-2.5 rounded-lg border border-[var(--success)]/30 bg-[var(--success-soft)] text-[var(--ink)] flex items-center justify-between gap-2 flex-wrap"
										data-testid="scan-install-success"
									>
										<span className="inline-flex items-center gap-1.5">
											<CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--success)]" />
											<span>
												Паспорт зуба #{scanSuccess.passport.toothNumber} сохранён (партия {scanSuccess.passport.lotNumber}).{" "}
												{scanSuccess.stockDeducted ? "Списано со склада." : "Без списания со склада."}
											</span>
										</span>
										{publicPassportUrl && (
											<a
												href={publicPassportUrl}
												target="_blank"
												rel="noopener noreferrer"
												className="inline-flex items-center gap-1 font-medium text-[var(--primary-text)] hover:underline max-md:min-h-[44px]"
												data-testid="scan-install-qr-link"
											>
												<QrCode className="w-3.5 h-3.5 shrink-0" />
												<span>Открыть паспорт</span>
												<ExternalLink className="w-3 h-3 shrink-0" />
											</a>
										)}
									</div>
								);
							})()}

							<div className="flex justify-end">
								<DenteButton
									type="button"
									variant="secondary"
									size="md"
									onClick={onSubmitScan}
									className="max-md:min-h-[44px]"
									data-testid="btn-scan-install-implant"
								>
									{isSubmittingScan ? "Сохраняем" : "Зарегистрировать имплантат"}
								</DenteButton>
							</div>
						</div>
					)}

					{/* Блок 2: Замер стабильности имплантата (<= 3 полей) */}
					{isIsqFormOpen && (
						<div
							className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-3"
							data-testid="implant-isq-form"
						>
							<div className="flex items-center justify-between gap-2 flex-wrap">
								<span className="text-xs font-semibold text-[var(--ink)]">
									Замер стабильности имплантата
								</span>
								{activeInstallation && installations.length === 1 && (
									<span className="text-xs text-[var(--muted)] font-mono">
										Зуб #{activeInstallation.toothNumberFdi} · {activeInstallation.implantBrand}
									</span>
								)}
							</div>

							{isLoadingInstallations ? (
								<p className="text-xs text-[var(--muted)]">Загружаем установленные имплантаты…</p>
							) : installations.length === 0 ? (
								<p
									className="text-xs text-[var(--muted)] p-2.5 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)]"
									data-testid="isq-no-installations-hint"
								>
									Для записи замеров стабильности сначала сохраните операцию имплантации на вкладке «Протокол».
								</p>
							) : (
								<>
									{installations.length > 1 && (
										<DenteSelect
											label="Имплантат"
											value={selectedInstallationId}
											onChange={onChangeSelectedInstallationId}
											options={installationOptions}
											testId="select-isq-installation"
										/>
									)}

									<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
										<DenteInput
											label="Дней после операции"
											type="number"
											min={0}
											max={1825}
											value={daysPostOp}
											onChange={(e) => onChangeDaysPostOp(e.target.value)}
											placeholder="0"
											data-testid="input-isq-days-post-op"
										/>
										<DenteInput
											label="Вдоль зубного ряда (1–100)"
											type="number"
											min={1}
											max={100}
											value={isqAlong}
											onChange={(e) => onChangeIsqAlong(e.target.value)}
											placeholder="72"
											data-testid="input-isq-along"
										/>
										<DenteInput
											label="Поперёк зубного ряда (1–100)"
											type="number"
											min={1}
											max={100}
											value={isqAcross}
											onChange={(e) => onChangeIsqAcross(e.target.value)}
											placeholder="74"
											data-testid="input-isq-across"
										/>
									</div>

									{isqError && (
										<div
											role="alert"
											className="text-xs p-2.5 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-[var(--ink)] flex items-start gap-2"
											data-testid="isq-submit-error"
										>
											<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--danger)] mt-0.5" />
											<span>{isqError}</span>
										</div>
									)}

									{isqSuccess && (
										<div
											className={`text-xs p-2.5 rounded-lg border space-y-1 text-[var(--ink)] ${
												isqSuccess.evaluation.isBiologicalDip
													? "border-[var(--warning)]/40 bg-[var(--warning-soft)]"
													: "border-[var(--success)]/30 bg-[var(--success-soft)]"
											}`}
											data-testid="isq-submit-success"
										>
											<div className="font-semibold flex items-center gap-1.5 flex-wrap">
												{isqSuccess.evaluation.isBiologicalDip ? (
													<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--warning)]" />
												) : (
													<CheckCircle2 className="w-4 h-4 shrink-0 text-[var(--success)]" />
												)}
												<span>
													Средняя стабильность: {isqSuccess.measurement.isqMean} · {getStabilityStatusLabel(isqSuccess.evaluation.status)}
												</span>
											</div>
											<p>{isqSuccess.evaluation.decisionRationale}</p>
											{isqSuccess.evaluation.isBiologicalDip && (
												<p className="font-medium" data-testid="isq-biological-dip-notice">
													Фаза временного снижения стабильности (2–4 недели после операции): избегайте жевательной нагрузки.
												</p>
											)}
										</div>
									)}

									<div className="flex justify-end">
										<DenteButton
											type="button"
											variant="secondary"
											size="md"
											onClick={onSubmitIsq}
											className="max-md:min-h-[44px]"
											data-testid="btn-submit-isq-measurement"
										>
											{isSubmittingIsq ? "Сохраняем" : "Сохранить замер"}
										</DenteButton>
									</div>
								</>
							)}
						</div>
					)}

					{/* Блок 3: Список сохранённых паспортов */}
					{isLoadingPassports ? (
						<p
							className="text-xs text-[var(--muted)] p-3 rounded-lg border border-[var(--line)] bg-[var(--paper)]"
							data-testid="implant-passports-loading"
						>
							Загружаем сохранённые паспорта имплантатов…
						</p>
					) : passportsError ? (
						<div
							role="alert"
							className="p-3 rounded-lg border border-[var(--danger)]/30 bg-[var(--danger-soft)] text-xs text-[var(--ink)] flex items-center justify-between gap-2 flex-wrap"
							data-testid="implant-passports-error"
						>
							<span className="inline-flex items-start gap-2 min-w-0">
								<AlertTriangle className="w-4 h-4 shrink-0 text-[var(--danger)] mt-0.5" />
								<span>{passportsError}</span>
							</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={onRetryLoad}
								leftIcon={<RefreshCw className="w-4 h-4 shrink-0" />}
								className="max-md:min-h-[44px]"
								data-testid="btn-retry-implant-passports"
							>
								Повторить
							</DenteButton>
						</div>
					) : passports.length === 0 ? (
						<div
							className="p-3 rounded-lg border border-[var(--line)] bg-[var(--paper)] text-xs text-[var(--muted)]"
							data-testid="implant-passports-empty"
						>
							У этого пациента пока нет паспортов с кодом маркировки. Нажмите «Добавить по упаковке»,
							чтобы зарегистрировать имплантат и получить график контрольных осмотров.
						</div>
					) : (
						<div className="space-y-2.5" data-testid="implant-passports-list">
							{passports.map((passport) => (
								<article
									key={passport.id}
									className="p-3 rounded-xl border border-[var(--line)] bg-[var(--paper)] space-y-2 text-xs min-w-0"
									data-testid={`implant-passport-item-${passport.toothNumber}`}
								>
									<div className="flex items-center justify-between gap-2 flex-wrap">
										<div className="flex items-center gap-2 min-w-0">
											<span className="px-2 py-0.5 rounded-md font-mono font-semibold bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] shrink-0">
												#{passport.toothNumber}
											</span>
											<strong className="text-[var(--ink)] truncate">
												{[passport.manufacturerName, passport.systemName].filter(Boolean).join(" ") || "Имплантат"}
												{passport.diameterMm && passport.lengthMm
													? ` · Ø${passport.diameterMm}×${passport.lengthMm} мм`
													: ""}
											</strong>
										</div>
										<span className={`px-2 py-0.5 rounded-md text-[11px] font-medium ${getPassportBadgeClass(passport.status)}`}>
											{getImplantPassportStatusLabel(passport.status)}
										</span>
									</div>

									<div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
										<div className="min-w-0">
											<span className="text-[var(--muted)] block">Партия</span>
											<span className="font-mono font-medium text-[var(--ink)] block truncate">{passport.lotNumber}</span>
										</div>
										<div className="min-w-0">
											<span className="text-[var(--muted)] block">Код товара</span>
											<span className="font-mono font-medium text-[var(--ink)] block truncate">{passport.gtin}</span>
										</div>
										<div className="min-w-0">
											<span className="text-[var(--muted)] block">Установлен</span>
											<span className="font-medium text-[var(--ink)] block">
												{formatDateRu(passport.installedAt, clinicTimeZone)}
											</span>
										</div>
										<div className="min-w-0">
											<span className="text-[var(--muted)] block">Плановая нагрузка</span>
											<span className="font-medium text-[var(--ink)] block">
												{formatDateRu(passport.expectedLoadingDate, clinicTimeZone)}
											</span>
										</div>
									</div>

									{(passport.primaryIsq !== null || passport.secondaryIsq !== null || passport.serialNumber) && (
										<div className="flex items-center gap-3 flex-wrap text-[11px] text-[var(--muted)]">
											{passport.serialNumber && (
												<span className="font-mono">Серийный №: {passport.serialNumber}</span>
											)}
											{passport.primaryIsq !== null && (
												<span>Первичная стабильность: {passport.primaryIsq}</span>
											)}
											{passport.secondaryIsq !== null && (
												<span>Вторичная стабильность: {passport.secondaryIsq}</span>
											)}
										</div>
									)}

									{passport.checkpoints.length > 0 && (
										<div className="flex flex-wrap gap-1.5 pt-1 border-t border-[var(--line-subtle,var(--line))]">
											{passport.checkpoints.map((cp) => (
												<span
													key={cp.id}
													className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] ${getCheckpointBadgeClass(cp.status)}`}
												>
													<span>
														{getMilestoneTypeLabel(cp.milestoneType)}: {formatDateRu(cp.dueDate, clinicTimeZone)} · {getMilestoneStatusLabel(cp.status)}
													</span>
													{cp.status === "pending" && onCompleteCheckpoint && (
														<DenteButton
															type="button"
															variant="ghost"
															size="sm"
															onClick={() => onCompleteCheckpoint(cp.id)}
															disabled={busyCheckpointId === cp.id}
															clinicalAutonomy
															className="!h-6 !px-1.5 !text-[11px]"
															data-testid={`btn-complete-checkpoint-${cp.id}`}
														>
															Отметить
														</DenteButton>
													)}
												</span>
											))}
										</div>
									)}

									{passport.status !== "explanted" && onSubmitManufacturerClaim && (
										<div className="pt-1 border-t border-[var(--line-subtle,var(--line))] space-y-2">
											{openClaimPassportId === passport.id ? (
												<div className="flex flex-col sm:flex-row sm:items-end gap-2">
													<div className="flex-1 min-w-0">
														<DenteInput
															label="Причина рекламации производителю"
															value={claimReasonInput}
															onChange={(e) => setClaimReasonInput(e.target.value)}
															placeholder="Укажите причину дезинтеграции"
															data-testid={`input-claim-reason-${passport.id}`}
														/>
													</div>
													<DenteButton
														type="button"
														variant="secondary"
														size="sm"
														onClick={() => {
															onSubmitManufacturerClaim(passport.id, claimReasonInput);
															setOpenClaimPassportId(null);
														}}
														disabled={claimingPassportId === passport.id}
														clinicalAutonomy
														data-testid={`btn-confirm-manufacturer-claim-${passport.id}`}
													>
														Оформить рекламацию
													</DenteButton>
												</div>
											) : (
												<DenteButton
													type="button"
													variant="ghost"
													size="sm"
													onClick={() => setOpenClaimPassportId(passport.id)}
													className="!h-7 !px-2 !text-[11px]"
													data-testid={`btn-open-manufacturer-claim-${passport.id}`}
												>
													Рекламация производителю
												</DenteButton>
											)}
										</div>
									)}
								</article>
							))}
						</div>
					)}
				</div>
			)}
		</section>
	);
};

export interface PatientImplantPassportsPanelProps {
	readonly patientId: string;
	readonly defaultToothFdi: number | null;
	readonly clinicTimeZone?: string | undefined;
}

export const PatientImplantPassportsPanel: React.FC<PatientImplantPassportsPanelProps> = ({
	patientId,
	defaultToothFdi,
	clinicTimeZone = DEFAULT_CLINIC_TIMEZONE,
}) => {
	const [passports, setPassports] = useState<readonly ImplantPassportWithCheckpointsDto[]>([]);
	const [isLoadingPassports, setIsLoadingPassports] = useState<boolean>(false);
	const [passportsError, setPassportsError] = useState<string | null>(null);
	const [installations, setInstallations] = useState<readonly PatientImplantInstallationSummary[]>([]);
	const [isLoadingInstallations, setIsLoadingInstallations] = useState<boolean>(false);
	const [reloadTick, setReloadTick] = useState<number>(0);

	const [isScanFormOpen, setIsScanFormOpen] = useState<boolean>(false);
	const [scanMode, setScanMode] = useState<ImplantScanInputMode>("barcode");
	const [scanTooth, setScanTooth] = useState<string>(defaultToothFdi && defaultToothFdi > 0 ? String(defaultToothFdi) : "46");
	const [rawBarcode, setRawBarcode] = useState<string>("");
	const [manualGtin, setManualGtin] = useState<string>("");
	const [manualLot, setManualLot] = useState<string>("");
	const [isSubmittingScan, setIsSubmittingScan] = useState<boolean>(false);
	const isSubmittingScanRef = useRef<boolean>(false);
	const [scanError, setScanError] = useState<string | null>(null);
	const [scanSuccess, setScanSuccess] = useState<ScanInstallImplantResponse | null>(null);

	const [isIsqFormOpen, setIsIsqFormOpen] = useState<boolean>(false);
	const [selectedInstallationId, setSelectedInstallationId] = useState<string>("");
	const [daysPostOp, setDaysPostOp] = useState<string>("0");
	const [isqAlong, setIsqAlong] = useState<string>("");
	const [isqAcross, setIsqAcross] = useState<string>("");
	const [isSubmittingIsq, setIsSubmittingIsq] = useState<boolean>(false);
	const isSubmittingIsqRef = useRef<boolean>(false);
	const [isqError, setIsqError] = useState<string | null>(null);
	const [isqSuccess, setIsqSuccess] = useState<RecordImplantIsqResponse | null>(null);
	const [busyCheckpointId, setBusyCheckpointId] = useState<string | null>(null);
	const [claimingPassportId, setClaimingPassportId] = useState<string | null>(null);
	const [clinicRegistryCount, setClinicRegistryCount] = useState<number | null>(null);

	const resetDraftsForPatient = useCallback(() => {
		setScanTooth(defaultToothFdi && defaultToothFdi > 0 ? String(defaultToothFdi) : "46");
		setRawBarcode("");
		setManualGtin("");
		setManualLot("");
		setScanError(null);
		setScanSuccess(null);
		setIsqError(null);
		setIsqSuccess(null);
		setIsqAlong("");
		setIsqAcross("");
		setSelectedInstallationId("");
		setDaysPostOp("0");
	}, [defaultToothFdi]);

	useEffect(() => {
		resetDraftsForPatient();
	}, [patientId, resetDraftsForPatient]);

	useEffect(() => {
		if (!isUuid(patientId) || typeof fetch !== "function") {
			setPassports([]);
			setInstallations([]);
			setPassportsError(null);
			return;
		}
		const controller = new AbortController();
		let cancelled = false;

		setIsLoadingPassports(true);
		setPassportsError(null);
		void fetchPatientImplantPassportsApi(patientId, { signal: controller.signal })
			.then((rows) => {
				if (!cancelled) setPassports(rows);
			})
			.catch((err: unknown) => {
				if (cancelled || (err instanceof Error && err.name === "AbortError")) return;
				clientLogger.warn("[PatientImplantPassportsPanel] Ошибка загрузки паспортов", err, {
					module: "PatientImplantPassportsPanel",
				});
				setPassportsError(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить паспорта имплантатов. Нажмите «Повторить».",
				);
			})
			.finally(() => {
				if (!cancelled) setIsLoadingPassports(false);
			});

		setIsLoadingInstallations(true);
		void fetchPatientImplantInstallationsApi(patientId, { signal: controller.signal })
			.then((rows) => {
				if (cancelled) return;
				setInstallations(rows);
				const first = rows[0];
				if (first) {
					setSelectedInstallationId((prev) =>
						rows.some((r) => r.id === prev) ? prev : first.id,
					);
					setDaysPostOp(String(computeDaysPostOp(first.installedAt, clinicTimeZone)));
				}
			})
			.catch((err: unknown) => {
				if (cancelled || (err instanceof Error && err.name === "AbortError")) return;
				clientLogger.warn("[PatientImplantPassportsPanel] Ошибка загрузки установок", err, {
					module: "PatientImplantPassportsPanel",
				});
			})
			.finally(() => {
				if (!cancelled) setIsLoadingInstallations(false);
			});

		return () => {
			cancelled = true;
			controller.abort();
		};
	}, [patientId, reloadTick, clinicTimeZone]);

	const handleSelectInstallation = useCallback(
		(nextId: string) => {
			setSelectedInstallationId(nextId);
			setIsqError(null);
			const found = installations.find((inst) => inst.id === nextId);
			if (found) {
				setDaysPostOp(String(computeDaysPostOp(found.installedAt, clinicTimeZone)));
			}
		},
		[installations, clinicTimeZone],
	);

	const handleSubmitScan = useCallback(async () => {
		if (isSubmittingScanRef.current) return;
		setScanError(null);
		setScanSuccess(null);

		const toothNumber = Number(scanTooth);
		if (!Number.isInteger(toothNumber) || toothNumber < 11 || toothNumber > 48) {
			setScanError("Укажите номер постоянного зуба от 11 до 48 (например, 46).");
			return;
		}
		const payload =
			scanMode === "barcode"
				? {
						patientId,
						toothNumber,
						rawGs1Datamatrix: rawBarcode.trim(),
					}
				: {
						patientId,
						toothNumber,
						gtin: manualGtin.trim(),
						lotNumber: manualLot.trim(),
					};

		isSubmittingScanRef.current = true;
		setIsSubmittingScan(true);
		try {
			const res = await scanInstallImplantApi(payload);
			setScanSuccess(res);
			setRawBarcode("");
			setManualGtin("");
			setManualLot("");
			setReloadTick((tick) => tick + 1);
		} catch (err: unknown) {
			clientLogger.warn("[PatientImplantPassportsPanel] Ошибка регистрации имплантата", err, {
				module: "PatientImplantPassportsPanel",
			});
			setScanError(
				err instanceof Error && err.message
					? err.message
					: "Не удалось зарегистрировать имплантат. Введённые данные сохранены в форме.",
			);
		} finally {
			isSubmittingScanRef.current = false;
			setIsSubmittingScan(false);
		}
	}, [patientId, scanMode, scanTooth, rawBarcode, manualGtin, manualLot]);

	const handleSubmitIsq = useCallback(async () => {
		if (isSubmittingIsqRef.current) return;
		setIsqError(null);
		setIsqSuccess(null);

		const targetId = selectedInstallationId || installations[0]?.id || "";
		if (!targetId) {
			setIsqError("Сначала сохраните операцию имплантации на вкладке «Протокол».");
			return;
		}
		const parsedDays = Number(daysPostOp);
		const parsedAlong = Number(isqAlong);
		const parsedAcross = Number(isqAcross);
		if (!Number.isInteger(parsedDays) || parsedDays < 0 || parsedDays > 1825) {
			setIsqError("Укажите целое число дней после операции (от 0 до 1825).");
			return;
		}
		if (
			!Number.isInteger(parsedAlong) ||
			parsedAlong < 1 ||
			parsedAlong > 100 ||
			!Number.isInteger(parsedAcross) ||
			parsedAcross < 1 ||
			parsedAcross > 100
		) {
			setIsqError("Замеры стабильности вдоль и поперёк ряда должны быть целыми числами от 1 до 100.");
			return;
		}

		isSubmittingIsqRef.current = true;
		setIsSubmittingIsq(true);
		try {
			const res = await recordImplantIsqApi(targetId, {
				daysPostOp: parsedDays,
				isqMesiodistal: parsedAlong,
				isqBuccolingual: parsedAcross,
			});
			setIsqSuccess(res);
			setIsqAlong("");
			setIsqAcross("");
			setReloadTick((tick) => tick + 1);
		} catch (err: unknown) {
			clientLogger.warn("[PatientImplantPassportsPanel] Ошибка записи замера стабильности", err, {
				module: "PatientImplantPassportsPanel",
			});
			setIsqError(
				err instanceof Error && err.message
					? err.message
					: "Не удалось сохранить замер стабильности. Введённые значения остались в форме.",
			);
		} finally {
			isSubmittingIsqRef.current = false;
			setIsSubmittingIsq(false);
		}
	}, [selectedInstallationId, installations, daysPostOp, isqAlong, isqAcross]);

	const handleCompleteCheckpoint = useCallback(async (checkpointId: string) => {
		setBusyCheckpointId(checkpointId);
		try {
			await updateImplantCheckpointApi(checkpointId, { status: "completed" });
			showToast("Контрольный осмотр имплантата отмечен выполненным", "success");
			setReloadTick((tick) => tick + 1);
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось обновить контрольный осмотр",
				"error",
			);
		} finally {
			setBusyCheckpointId(null);
		}
	}, []);

	const handleSubmitManufacturerClaim = useCallback(async (passportId: string, reason: string) => {
		const trimmed = reason.trim();
		if (trimmed.length < 3) {
			showToast("Укажите причину рекламации (минимум 3 символа)", "warning");
			return;
		}
		setClaimingPassportId(passportId);
		try {
			await createImplantManufacturerClaimApi(passportId, {
				explantationReason: trimmed,
			});
			showToast("Рекламация производителю оформлена", "success");
			setReloadTick((tick) => tick + 1);
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось оформить рекламацию производителю",
				"error",
			);
		} finally {
			setClaimingPassportId(null);
		}
	}, []);

	const handleRefreshClinicRegistry = useCallback(async () => {
		try {
			const rows = await fetchClinicImplantRegistryApi({ limit: 50 });
			setClinicRegistryCount(rows.length);
			showToast(`В реестре клиники найдено имплантатов: ${rows.length}`, "info");
		} catch (err: unknown) {
			showToast(
				err instanceof Error ? err.message : "Не удалось загрузить реестр имплантатов клиники",
				"warning",
			);
		}
	}, []);

	return (
		<PatientImplantPassportsView
			patientId={patientId}
			defaultToothFdi={defaultToothFdi}
			clinicTimeZone={clinicTimeZone}
			passports={passports}
			isLoadingPassports={isLoadingPassports}
			passportsError={passportsError}
			onRetryLoad={() => setReloadTick((tick) => tick + 1)}
			installations={installations}
			isLoadingInstallations={isLoadingInstallations}
			isScanFormOpen={isScanFormOpen}
			onToggleScanForm={() => setIsScanFormOpen((prev) => !prev)}
			scanMode={scanMode}
			onChangeScanMode={(mode) => {
				setScanMode(mode);
				setScanError(null);
			}}
			scanTooth={scanTooth}
			onChangeScanTooth={setScanTooth}
			rawBarcode={rawBarcode}
			onChangeRawBarcode={setRawBarcode}
			manualGtin={manualGtin}
			onChangeManualGtin={setManualGtin}
			manualLot={manualLot}
			onChangeManualLot={setManualLot}
			isSubmittingScan={isSubmittingScan}
			scanError={scanError}
			scanSuccess={scanSuccess}
			onSubmitScan={() => {
				void handleSubmitScan();
			}}
			isIsqFormOpen={isIsqFormOpen}
			onToggleIsqForm={() => setIsIsqFormOpen((prev) => !prev)}
			selectedInstallationId={selectedInstallationId}
			onChangeSelectedInstallationId={handleSelectInstallation}
			daysPostOp={daysPostOp}
			onChangeDaysPostOp={setDaysPostOp}
			isqAlong={isqAlong}
			onChangeIsqAlong={setIsqAlong}
			isqAcross={isqAcross}
			onChangeIsqAcross={setIsqAcross}
			isSubmittingIsq={isSubmittingIsq}
			isqError={isqError}
			isqSuccess={isqSuccess}
			onSubmitIsq={() => {
				void handleSubmitIsq();
			}}
			onCompleteCheckpoint={(id) => {
				void handleCompleteCheckpoint(id);
			}}
			onSubmitManufacturerClaim={(id, reason) => {
				void handleSubmitManufacturerClaim(id, reason);
			}}
			busyCheckpointId={busyCheckpointId}
			claimingPassportId={claimingPassportId}
			clinicRegistryCount={clinicRegistryCount}
			onRefreshClinicRegistry={() => {
				void handleRefreshClinicRegistry();
			}}
		/>
	);
};
