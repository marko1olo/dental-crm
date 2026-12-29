import React, { useMemo } from "react";
import {
	Activity,
	Check,
	ChevronDown,
	ChevronUp,
	Clock,
	FileBadge,
	Printer,
	ShieldCheck,
	Smartphone,
	Wallet,
	Zap,
} from "lucide-react";
import { DOCTOR_APPOINTMENT_STATUS_META, formatShortEntityCode } from "@dental/shared";
import {
	DenteBadge,
	DenteButton,
	DenteEmptyState,
	DenteMoney,
	DenteSegmented,
	DenteStatusBanner,
	type DenteSegmentedOption,
} from "../../ui";
import { useIsMobile } from "../../../hooks/useIsMobile";
import { formatTime } from "../../../utils/dateTimeUtils";
import type { DoctorShiftTab, DoctorShiftTimelineProps } from "./types";

const EMBEDDED_UUID_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function formatSafeCardNumber(raw: string | undefined): string | null {
	if (!raw) return null;
	const trimmed = raw.trim();
	if (!trimmed) return null;
	if (EMBEDDED_UUID_RE.test(trimmed)) {
		const code = formatShortEntityCode(trimmed, 6);
		return code ? `Карта № ${code}` : null;
	}
	return trimmed;
}

export const DoctorShiftTimeline: React.FC<DoctorShiftTimelineProps> = ({
	doctorAppointments,
	filteredAppointments,
	activeTab,
	setActiveTab,
	expandedAptId,
	setExpandedAptId,
	earnings,
	unsignedAppointmentIds,
	clinicTimezone,
	isSoloDoctor = false,
	loadError = null,
	onRetryLoad,
	onStatusChange,
	onSessionPepSigning,
	onInitiateSingleSmsSigning,
	onEmergencyVisit,
	onPrintInsert,
}) => {
	const isMobile = useIsMobile(768);
	const tabOptions = useMemo<readonly DenteSegmentedOption<DoctorShiftTab>[]>(() => {
		const base: DenteSegmentedOption<DoctorShiftTab>[] = [
			{
				value: "all",
				label: "Все",
				count: doctorAppointments.length,
				testId: "tab-all",
			},
			{
				value: "in_chair",
				label: "В кресле",
				count: earnings.inChairAppointmentsCount,
				testId: "tab-in-chair",
			},
			{
				value: "waiting",
				label: "Ожидают",
				count: earnings.waitingAppointmentsCount,
				testId: "tab-waiting",
			},
			{
				value: "completed",
				label: "Завершены",
				count: earnings.completedAppointmentsCount,
				testId: "tab-completed",
			},
		];
		if (unsignedAppointmentIds.length > 0) {
			base.push({
				value: "needs_sign",
				label: "Нужна подпись",
				count: unsignedAppointmentIds.length,
				testId: "tab-needs-sign",
			});
		}
		if (!isSoloDoctor) {
			base.push({
				value: "wallet",
				label: "Сделка и ЗТЛ",
				icon: <Wallet className="w-3.5 h-3.5" aria-hidden="true" />,
				testId: "tab-wallet",
			});
		}
		return base;
	}, [
		doctorAppointments.length,
		earnings.inChairAppointmentsCount,
		earnings.waitingAppointmentsCount,
		earnings.completedAppointmentsCount,
		unsignedAppointmentIds.length,
		isSoloDoctor,
	]);

	const mobileTabRows = useMemo(() => {
		if (tabOptions.length <= 3) return [tabOptions];
		const splitAt = tabOptions.length <= 4 ? 2 : 3;
		return [tabOptions.slice(0, splitAt), tabOptions.slice(splitAt)];
	}, [tabOptions]);

	return (
		<>
			<div className="doctor-pwa-filter-tabs">
				{isMobile ? (
					<div className="flex flex-col gap-1 w-full">
						{mobileTabRows.map((rowOpts, idx) => (
							<DenteSegmented
								key={`mob-tabs-${idx}`}
								size="sm"
								fullWidth
								value={activeTab}
								onChange={setActiveTab}
								options={rowOpts}
								ariaLabel={
									idx === 0
										? "Фильтр приёмов смены"
										: "Дополнительные разделы смены"
								}
								className="w-full"
							/>
						))}
					</div>
				) : (
					<DenteSegmented
						size="sm"
						value={activeTab}
						onChange={setActiveTab}
						options={tabOptions}
						ariaLabel="Фильтр приёмов смены"
						className="w-full"
					/>
				)}
			</div>

			{loadError ? (
				<div className="px-4 pt-2">
					<DenteStatusBanner
						tone="warning"
						message={loadError}
						actionLabel={onRetryLoad ? "Повторить" : undefined}
						onAction={onRetryLoad}
					/>
				</div>
			) : null}

			<div className="doctor-pwa-feed" data-testid="doctor-appointments-feed">
				{doctorAppointments.length === 0 ? (
					<div data-testid="empty-shift-state">
						<DenteEmptyState
							icon={<Clock className="w-6 h-6" />}
							title="На сегодня приемов не запланировано"
							description="Смена открыта. Примите экстренного пациента без записи."
							className="py-3 px-3 gap-2"
						>
							<div className="max-w-full flex justify-center">
								<DenteButton
									variant="primary"
									size="md"
									clinicalAutonomy
									onClick={onEmergencyVisit}
									data-testid="emergency-patient-btn"
									className="max-w-full"
									leftIcon={<Zap className="w-4 h-4" />}
								>
									Экстренный приём
								</DenteButton>
							</div>
						</DenteEmptyState>
					</div>
				) : filteredAppointments.length === 0 ? (
					<DenteEmptyState
						icon={<Clock className="w-7 h-7" />}
						title="В этой категории нет приёмов"
						description="Выберите другую вкладку или просмотрите весь список смены."
					/>
				) : (
					filteredAppointments.map((apt) => {
						const isExpanded = expandedAptId === apt.id;
						const statusInfo = DOCTOR_APPOINTMENT_STATUS_META[apt.status];
						const emrLabelRu =
							apt.emrCard043uStatus === "signed"
								? "Карта подписана ПЭП"
								: apt.emrCard043uStatus === "draft"
									? "Черновик карты"
									: "Карта ожидает подписи";
						const startTimeStr = formatTime(apt.startsAtIso, clinicTimezone);
						const endTimeStr = formatTime(apt.endsAtIso, clinicTimezone);
						const safeCardNumber = formatSafeCardNumber(apt.cardNumber);

						const aptRevenueKop = apt.services.reduce(
							(acc, s) =>
								acc + (s.finalRevenueKop ?? s.totalCostKop ?? 0),
							0,
						);
						const aptEarnedKop = apt.services.reduce(
							(acc, s) => acc + (s.earnedDoctorPayoutKop || 0),
							0,
						);

						const statusTone =
							apt.status === "in_chair"
								? "success"
								: apt.status === "waiting"
									? "warning"
									: apt.status === "completed"
										? "accent"
										: "danger";

						return (
							<div
								key={apt.id}
								className={`doctor-pwa-card ${apt.status === "in_chair" ? "active-chair" : ""}`}
								data-testid={`appointment-card-${apt.id}`}
							>
								<div className="doctor-pwa-card-header">
									<div className="min-w-0">
										<div className="flex items-center gap-2 flex-wrap">
											<span className="font-semibold text-xs text-[var(--primary-text)] font-mono tabular-nums">
												{startTimeStr} – {endTimeStr}
											</span>
											{apt.chairName ? (
												<span className="text-xs text-[var(--ink-muted)]">
													{apt.chairName}
												</span>
											) : null}
										</div>
										<div className="doctor-pwa-patient-name mt-1">
											{apt.patientFullName}
										</div>
										<div className="doctor-pwa-patient-meta mt-0.5 gap-x-2.5 gap-y-0.5">
											{safeCardNumber ? (
												<span className="whitespace-nowrap">{safeCardNumber}</span>
											) : null}
											{apt.patientBirthDate ? (
												<span className="whitespace-nowrap">
													{apt.patientBirthDate.slice(0, 4)} г.р.
												</span>
											) : null}
											{apt.patientPhone ? (
												<span className="whitespace-nowrap">{apt.patientPhone}</span>
											) : null}
										</div>
									</div>

									<DenteBadge tone={statusTone}>{statusInfo.labelRu}</DenteBadge>
								</div>

								{(apt.diagnosisIcd10 || apt.diagnosisTooth) ? (
									<div className="doctor-pwa-card-diagnosis">
										<div className="flex items-center justify-between gap-2">
											<span className="font-semibold text-xs text-[var(--ink)]">
												{apt.diagnosisTooth
													? `Зуб ${apt.diagnosisTooth}`
													: "Осмотр"}{" "}
												{apt.diagnosisIcd10 ? `· ${apt.diagnosisIcd10}` : ""}
											</span>
											<span className="text-xs text-[var(--ink-muted)]">
												{apt.services.length} усл.
											</span>
										</div>
										{apt.treatmentDescription ? (
											<div className="text-xs text-[var(--ink-muted)] leading-snug">
												{apt.treatmentDescription}
											</div>
										) : null}
									</div>
								) : null}

								<div className="flex items-center justify-between text-xs pt-2 border-t border-[var(--line)]">
									<div className="flex items-center gap-1.5">
										{apt.emrCard043uStatus === "signed" ? (
											<DenteBadge
												tone="success"
												icon={<ShieldCheck className="w-3 h-3" />}
											>
												Карта подписана ПЭП
											</DenteBadge>
										) : (
											<DenteBadge
												tone="warning"
												icon={<FileBadge className="w-3 h-3" />}
											>
												{emrLabelRu}
											</DenteBadge>
										)}
									</div>
									<div className="font-semibold text-[var(--ink)] inline-flex items-center gap-1.5">
										<span>{isSoloDoctor ? "Сумма:" : "Врачу:"}</span>
										<DenteMoney
											kopecks={isSoloDoctor ? aptRevenueKop : aptEarnedKop}
											size="xs"
											emphasize="positive"
										/>
									</div>
								</div>

								{isExpanded ? (
									<div className="mt-2 pt-2 border-t border-[var(--line)] space-y-1.5">
										<div className="text-xs font-medium text-[var(--ink-muted)]">
											Выполненные процедуры:
										</div>
										{apt.services.map((srv) => (
											<div key={srv.id} className="doctor-pwa-service-item">
												<div className="flex-1 min-w-0 pr-2">
													<div className="font-medium truncate text-[var(--ink)]">
														{srv.nameRu}
													</div>
													<div className="text-xs text-[var(--ink-muted)] flex flex-wrap items-center gap-x-2">
														{!isSoloDoctor &&
														typeof srv.commissionPercent === "number" ? (
															<span>{srv.commissionPercent}% сделка</span>
														) : null}
														{(srv.directLabZtlCostKop ?? 0) > 0 ? (
															<span className="inline-flex items-center gap-0.5">
																ЗТЛ:
																<DenteMoney
																	kopecks={-(srv.directLabZtlCostKop ?? 0)}
																	size="xs"
																	emphasize="muted"
																/>
															</span>
														) : null}
														{(srv.directMaterialCostKop ?? 0) > 0 ? (
															<span className="inline-flex items-center gap-0.5">
																Материалы:
																<DenteMoney
																	kopecks={-(srv.directMaterialCostKop ?? 0)}
																	size="xs"
																	emphasize="muted"
																/>
															</span>
														) : null}
													</div>
												</div>
												<div className="text-right shrink-0 flex flex-col items-end">
													<DenteMoney
														kopecks={srv.finalRevenueKop ?? srv.totalCostKop ?? 0}
														size="xs"
													/>
													{!isSoloDoctor ? (
														<DenteMoney
															kopecks={srv.earnedDoctorPayoutKop ?? 0}
															size="xs"
															showSign
															emphasize="positive"
														/>
													) : null}
												</div>
											</div>
										))}
									</div>
								) : null}

								<div className="doctor-pwa-actions-row flex-wrap">
									{apt.status === "waiting" ? (
										<DenteButton
											variant="secondary"
											size="sm"
											onClick={() => onStatusChange(apt.id, "in_chair")}
											data-testid={`btn-in-chair-${apt.id}`}
											className="max-md:px-2.5 max-md:text-xs"
											leftIcon={<Activity className="w-3.5 h-3.5" />}
										>
											В кресло
										</DenteButton>
									) : null}

									{apt.status === "in_chair" ? (
										<DenteButton
											variant="secondary"
											size="sm"
											onClick={() => onStatusChange(apt.id, "completed")}
											data-testid={`btn-complete-${apt.id}`}
											className="max-md:px-2.5 max-md:text-xs"
											leftIcon={<Check className="w-3.5 h-3.5" />}
										>
											Завершить приём
										</DenteButton>
									) : null}

									{apt.status === "completed" &&
									apt.emrCard043uStatus !== "signed" ? (
										<>
											<DenteButton
												variant="secondary"
												size="sm"
												onClick={() => onSessionPepSigning([apt.id])}
												data-testid={`btn-sign-043-pep-${apt.id}`}
												title="Подписать сессионной электронной подписью"
												className="max-md:px-2.5 max-md:text-xs"
												leftIcon={<Zap className="w-3.5 h-3.5" />}
											>
												Подписать ПЭП
											</DenteButton>
											<DenteButton
												variant="secondary"
												size="sm"
												onClick={() => onInitiateSingleSmsSigning(apt.id)}
												data-testid={`btn-sign-043-${apt.id}`}
												title="Подписать через СМС-код подтверждения"
												className="max-md:px-2.5 max-md:text-xs"
												leftIcon={<Smartphone className="w-3.5 h-3.5" />}
											>
												Через СМС
											</DenteButton>
										</>
									) : null}

									{onPrintInsert ? (
										<DenteButton
											variant="secondary"
											size="sm"
											onClick={() => onPrintInsert(apt)}
											data-testid={`btn-print-insert-${apt.id}`}
											title="Распечатать вкладыш в медицинскую карту"
											className="max-md:px-2.5 max-md:text-xs"
											leftIcon={<Printer className="w-3.5 h-3.5" />}
										>
											Вкладыш в карту
										</DenteButton>
									) : null}

									<DenteButton
										variant="ghost"
										size="sm"
										className="ml-auto shrink-0 max-md:w-11 max-md:px-0"
										data-testid={`btn-expand-apt-${apt.id}`}
										onClick={() => setExpandedAptId(isExpanded ? null : apt.id)}
										aria-label={
											isExpanded ? "Свернуть услуги" : "Подробнее об услугах"
										}
										leftIcon={
											isExpanded ? (
												<ChevronUp className="w-4 h-4" />
											) : (
												<ChevronDown className="w-4 h-4" />
											)
										}
									/>
								</div>
							</div>
						);
					})
				)}
			</div>
		</>
	);
};
