/**
 * apps/web/src/components/analytics/RebookingConversionPanel.tsx
 *
 * ФИЧА 54: Клинический алгоритм разделения конверсии повторной записи
 * (15-минутный порог — Врач у кресла при Δt <= 15 мин vs Администратор при Δt > 15 мин).
 *
 * Инварианты DENTE CRM:
 * - 100% семантические дизайн-токены: var(--paper), var(--ink), var(--line), var(--primary)
 * - Норматив удержания клиники >= 70% (Мандаты 8e, 8n)
 * - Десктоп и мобильные <= 768px через DenteVirtualTable + renderMobileCard, 0px x-scroll
 * - Кнопки на DenteButton (clinicalAutonomy), периоды и фильтры на DenteSegmented
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
	AlertCircle,
	Calendar,
	CheckCircle2,
	Clock,
	Plus,
	Printer,
	RefreshCw,
	Repeat,
	ShieldCheck,
	UserCheck,
} from "lucide-react";
import { isDemoOrganizationId } from "@dental/shared";
import { isDemoShowcaseMode } from "../../lib/demoMode";
import { resolveActiveOfflineOrgScope, UNSCOPED_OFFLINE_ORG_SCOPE } from "../../services/offline/storage/constants";
import {
	fetchRebookingConversionApi,
	recordRebookingConversionApi,
} from "../../services/analyticsApi";
import { clientLogger } from "../../services/logging/clientLogger";
import { useEffectiveClinicTimezone } from "../../lib/effectiveClinicTimezone";
import { showToast } from "../GlobalToast";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteCheckbox,
	DenteEmptyState,
	DenteInput,
	DenteSegmented,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../ui";
import { todayIso } from "./periodMapping";
import {
	CLINICAL_TARGET_PERCENT,
	DEMO_REBOOKING_FALLBACK,
	normalizeStaffItem,
	type NormalizedRebookingStaffStats,
	type RebookingAuditEvent,
	type RebookingStaffStats,
	type RebookingSummary,
} from "./rebookingTypesAndUtils";

export {
	CLINICAL_TARGET_PERCENT,
	normalizeStaffItem,
	type NormalizedRebookingStaffStats,
	type RebookingAuditEvent,
	type RebookingStaffStats,
	type RebookingSummary,
};

export interface RebookingConversionPanelProps {
	readonly period?: string | undefined;
	readonly onPeriodChange?: ((period: string) => void) | undefined;
	readonly onPrint?: (() => void) | undefined;
	readonly hidePeriodSelector?: boolean | undefined;
}

const PERIOD_OPTIONS = [
	{ value: "today", label: "Сегодня" },
	{ value: "week", label: "Неделя" },
	{ value: "month", label: "Месяц" },
	{ value: "quarter", label: "Квартал" },
	{ value: "year", label: "Год" },
] as const;

const ROLE_FILTER_OPTIONS = [
	{ value: "all", label: "Все" },
	{ value: "doctor", label: "Врачи" },
] as const;

export const RebookingConversionPanel: React.FC<RebookingConversionPanelProps> = ({
	period = "month",
	onPeriodChange,
	onPrint,
	hidePeriodSelector = false,
}) => {
	const [activePeriod, setActivePeriod] = useState<string>(period);
	useEffect(() => {
		setActivePeriod(period);
	}, [period]);
	const clinicTimezone = useEffectiveClinicTimezone();
	const [isSoloDoctor, setIsSoloDoctor] = useState<boolean>(false);
	const [loading, setLoading] = useState<boolean>(true);
	const [loadError, setLoadError] = useState<string | null>(null);
	const [summary, setSummary] = useState<RebookingSummary | null>(null);
	const [staffList, setStaffList] = useState<NormalizedRebookingStaffStats[]>([]);
	const [recentEvents, setRecentEvents] = useState<RebookingAuditEvent[]>([]);
	const [selectedRoleFilter, setSelectedRoleFilter] = useState<"all" | "doctor">("all");
	const [showRecordForm, setShowRecordForm] = useState<boolean>(false);
	const [savingRecord, setSavingRecord] = useState<boolean>(false);
	const [draftPatientName, setDraftPatientName] = useState<string>("");
	const [draftRebookedBy, setDraftRebookedBy] = useState<string>("");
	const [draftDeltaMinutes, setDraftDeltaMinutes] = useState<string>("5");

	const handlePeriodSelect = useCallback(
		(nextPeriod: string) => {
			setActivePeriod(nextPeriod);
			if (onPeriodChange) onPeriodChange(nextPeriod);
		},
		[onPeriodChange],
	);

	const applyFallbackData = useCallback(() => {
		setSummary(DEMO_REBOOKING_FALLBACK.summary);
		setStaffList([...DEMO_REBOOKING_FALLBACK.staff]);
		setRecentEvents([...DEMO_REBOOKING_FALLBACK.events]);
	}, []);

	const fetchConversionData = useCallback(async () => {
		setLoading(true);
		setLoadError(null);
		try {
			const parsedData = await fetchRebookingConversionApi({
				range: activePeriod,
				isSoloDoctor,
			});
			setSummary(parsedData.summary ?? null);
			setStaffList(
				(parsedData.byStaff ?? []).map((item, idx) => normalizeStaffItem(item, idx)),
			);
			setRecentEvents([...(parsedData.events ?? [])]);
		} catch (err) {
			clientLogger.warn("Сбой загрузки аналитики повторной записи", {
				module: "RebookingConversionPanel",
				error: err instanceof Error ? err.message : String(err),
			});
			const activeOrgScope = resolveActiveOfflineOrgScope();
			const isDemoOrgAllowed =
				activeOrgScope === UNSCOPED_OFFLINE_ORG_SCOPE ||
				isDemoOrganizationId(activeOrgScope);
			if (isDemoShowcaseMode() && isDemoOrgAllowed) {
				applyFallbackData();
			} else {
				setSummary(null);
				setStaffList([]);
				setRecentEvents([]);
				setLoadError(
					err instanceof Error && err.message
						? err.message
						: "Не удалось загрузить данные повторной записи",
				);
			}
		} finally {
			setLoading(false);
		}
	}, [activePeriod, applyFallbackData, isSoloDoctor]);

	const handleRecordRebooking = useCallback(async () => {
		const patientName = draftPatientName.trim();
		const rebookedBy = draftRebookedBy.trim();
		if (!patientName || !rebookedBy) {
			showToast("Укажите имя пациента и сотрудника, оформившего запись", "warning");
			return;
		}
		const parsedDelta = Number.parseInt(draftDeltaMinutes, 10);
		const timeDeltaMinutes =
			Number.isFinite(parsedDelta) && parsedDelta >= 0 ? parsedDelta : 0;

		setSavingRecord(true);
		try {
			await recordRebookingConversionApi({
				patientName,
				rebookedBy,
				timeDeltaMinutes,
				appointmentDate: todayIso(clinicTimezone),
				isSoloDoctor,
			});
			showToast("Повторная запись добавлена в журнал конверсии", "success");
			setDraftPatientName("");
			setDraftRebookedBy("");
			setDraftDeltaMinutes("5");
			setShowRecordForm(false);
			await fetchConversionData();
		} catch (err: unknown) {
			clientLogger.warn("Не удалось зафиксировать повторную запись", {
				module: "RebookingConversionPanel",
				error: err instanceof Error ? err.message : String(err),
			});
			showToast(
				err instanceof Error && err.message
					? err.message
					: "Не удалось сохранить повторную запись. Повторите попытку.",
				"error",
			);
		} finally {
			setSavingRecord(false);
		}
	}, [
		clinicTimezone,
		draftDeltaMinutes,
		draftPatientName,
		draftRebookedBy,
		fetchConversionData,
		isSoloDoctor,
	]);

	useEffect(() => {
		void fetchConversionData();
	}, [fetchConversionData]);

	const filteredStaff = useMemo(() => {
		if (selectedRoleFilter === "all") return staffList;
		return staffList.filter((s) => s.role === selectedRoleFilter);
	}, [staffList, selectedRoleFilter]);

	const staffColumns = useMemo<readonly DenteVirtualColumn<NormalizedRebookingStaffStats>[]>(
		() => [
			{
				key: "staffName",
				header: "Специалист",
				render: (staff) => (
					<div>
						<div className="font-medium text-[var(--ink)]">
							{staff.staffName.trim() || (staff.role === "administrator" ? "Администратор и ресепшен" : "Без назначенного врача")}
						</div>
						{staff.specialty && (
							<div className="text-[11px] text-[var(--ink-muted)]">{staff.specialty}</div>
						)}
					</div>
				),
			},
			{
				key: "completedVisitsCount",
				header: "Завершено приёмов",
				align: "right",
				render: (staff) => (
					<span className="font-mono tabular-nums text-[var(--ink)]">
						{staff.completedVisitsCount}
					</span>
				),
			},
			{
				key: "chairsideResolved",
				header: "У кресла (≤15 мин)",
				align: "right",
				render: (staff) => (
					<span className="font-mono tabular-nums text-[var(--success)] font-semibold">
						{staff.chairsideResolved}
					</span>
				),
			},
			{
				key: "adminResolved",
				header: "Ресепшен (>15 мин)",
				align: "right",
				render: (staff) => (
					<span className="font-mono tabular-nums text-[var(--ink-muted)]">
						{staff.adminResolved}
					</span>
				),
			},
			{
				key: "conversionRate",
				header: "Конверсия врача",
				align: "right",
				render: (staff) => {
					if (staff.conversionRate === null) {
						return (
							<span className="font-mono tabular-nums font-bold text-sm text-[var(--ink-muted)]">
								—
							</span>
						);
					}
					const isTargetMet = staff.conversionRate >= CLINICAL_TARGET_PERCENT;
					return (
						<span
							className={`font-mono tabular-nums font-bold text-sm ${
								isTargetMet ? "text-[var(--success)]" : "text-[var(--warning)]"
							}`}
						>
							{staff.conversionRate.toFixed(1)}%
						</span>
					);
				},
			},
			{
				key: "status",
				header: "Статус норматива",
				align: "center",
				render: (staff) => {
					if (staff.conversionRate === null) {
						return <DenteBadge tone="neutral">Нет визитов</DenteBadge>;
					}
					const isTargetMet = staff.conversionRate >= CLINICAL_TARGET_PERCENT;
					return (
						<DenteBadge
							tone={isTargetMet ? "success" : "warning"}
							icon={isTargetMet ? <CheckCircle2 className="w-3 h-3" /> : <AlertCircle className="w-3 h-3" />}
						>
							{isTargetMet ? "Норма ≥70%" : "Недобор"}
						</DenteBadge>
					);
				},
			},
		],
		[],
	);

	const chairsideRetentionRate = summary?.chairsideRetentionRate ?? null;
	const meetsClinicTarget =
		chairsideRetentionRate !== null && chairsideRetentionRate >= CLINICAL_TARGET_PERCENT;

	return (
		<div
			className="rebooking-conversion-panel space-y-4 max-w-full overflow-x-clip pb-20"
			data-testid="rebooking-conversion-panel"
		>
			{!hidePeriodSelector && (
				<div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5 p-2 rounded-xl bg-[var(--paper)] border border-[var(--line)] shadow-sm">
					<DenteSegmented
						options={PERIOD_OPTIONS.map((opt) => ({
							value: opt.value,
							label: opt.label,
						}))}
						value={activePeriod}
						onChange={handlePeriodSelect}
						size="sm"
						ariaLabel="Период конверсии"
						className="w-full sm:w-auto"
					/>

					<div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
						<DenteCheckbox
							label="Соло-практика"
							checked={isSoloDoctor}
							onChange={(e) => setIsSoloDoctor(e.target.checked)}
							className="inline-flex items-center gap-2 px-2.5 h-8 rounded-lg bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink)] cursor-pointer select-none"
						/>

						<DenteButton
							variant="secondary"
							size="sm"
							onClick={() => void fetchConversionData()}
							clinicalAutonomy
							leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />}
							title="Обновить данные"
							aria-label="Обновить аналитику повторной записи"
						>
							<span className="hidden sm:inline">Обновить</span>
						</DenteButton>

						{onPrint && (
							<DenteButton
								variant="secondary"
								size="sm"
								onClick={onPrint}
								clinicalAutonomy
								leftIcon={<Printer className="w-3.5 h-3.5" />}
								title="Печать аналитики"
							>
								<span className="hidden sm:inline">Печать</span>
							</DenteButton>
						)}
					</div>
				</div>
			)}

			{loadError && (
				<div className="p-3 rounded-xl bg-[var(--danger-soft)] border border-[var(--danger)]/30 text-xs text-[var(--danger)] flex items-center justify-between gap-2">
					<span>{loadError}</span>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={() => void fetchConversionData()}
						clinicalAutonomy
					>
						Повторить
					</DenteButton>
				</div>
			)}

			<div className="p-3.5 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] text-xs text-[var(--ink-muted)] flex items-start gap-2.5">
				<ShieldCheck className="w-4 h-4 text-[var(--primary-text)] shrink-0 mt-0.5" />
				<div className="space-y-0.5">
					<div className="font-semibold text-[var(--ink)]">
						Справедливое разделение конверсии повторной записи (15-минутный порог)
					</div>
					<div>
						Запись у кресла (во время приёма или в течение 15 минут после завершения) атрибутируется{" "}
						<strong className="text-[var(--ink)]">врачу</strong>. Запись позже 15 минут или
						выполненная ресепшеном — <strong className="text-[var(--ink)]">администратору</strong>.
						Норматив удержания клиники: <strong className="text-[var(--primary-text)]">≥ 70%</strong>.
					</div>
				</div>
			</div>

			<div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
				<DenteCard padding="md" className="flex flex-col justify-between">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Общая конверсия</span>
						<Repeat className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					</div>
					<div className="mt-2 flex items-baseline justify-between">
						<span className="text-2xl font-bold font-mono tabular-nums tracking-tight text-[var(--ink)]">
							{summary?.rebookingRate != null ? `${summary.rebookingRate.toFixed(1)}%` : "—"}
						</span>
						<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
							{summary?.totalRebookings ?? 0} из {summary?.totalCompletedVisits ?? 0}
						</span>
					</div>
					<div className="mt-2 text-[11px] text-[var(--ink-muted)]">
						Доля пациентов, записавшихся на следующий визит
					</div>
				</DenteCard>

				<DenteCard padding="md" className="flex flex-col justify-between">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Удержание у кресла (≤15 мин)</span>
						<UserCheck className="w-3.5 h-3.5 text-[var(--success)]" />
					</div>
					<div className="mt-2 flex items-baseline justify-between">
						<span className="text-2xl font-bold font-mono tabular-nums tracking-tight text-[var(--success)]">
							{chairsideRetentionRate != null ? `${chairsideRetentionRate.toFixed(1)}%` : "—"}
						</span>
						<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
							{summary?.doctorRebookingsCount ?? 0} записей
						</span>
					</div>
					<div className="mt-2 flex items-center gap-1.5">
						<DenteBadge
							tone={chairsideRetentionRate === null ? "neutral" : meetsClinicTarget ? "success" : "warning"}
							icon={
								chairsideRetentionRate === null ? undefined : meetsClinicTarget ? (
									<CheckCircle2 className="w-3 h-3" />
								) : (
									<AlertCircle className="w-3 h-3" />
								)
							}
						>
							{chairsideRetentionRate === null
								? "Нет визитов"
								: meetsClinicTarget
									? "Норматив ≥70% соблюдён"
									: "Ниже норматива (70%)"}
						</DenteBadge>
					</div>
				</DenteCard>

				<DenteCard padding="md" className="flex flex-col justify-between">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Ресепшен и администратор</span>
						<Clock className="w-3.5 h-3.5 text-[var(--primary-text)]" />
					</div>
					<div className="mt-2 flex items-baseline justify-between">
						<span className="text-2xl font-bold font-mono tabular-nums tracking-tight text-[var(--ink)]">
							{summary?.adminRebookingsCount ?? 0}
						</span>
						<span className="text-xs text-[var(--ink-muted)] font-mono tabular-nums">
							{summary?.totalRebookings
								? (((summary.adminRebookingsCount ?? 0) / summary.totalRebookings) * 100).toFixed(1)
								: "0.0"}
							%
						</span>
					</div>
					<div className="mt-2 text-[11px] text-[var(--ink-muted)]">
						Записи, оформленные после ухода из кресла (&gt;15 мин)
					</div>
				</DenteCard>

				<DenteCard padding="md" className="flex flex-col justify-between">
					<div className="flex items-center justify-between text-xs text-[var(--ink-muted)]">
						<span>Завершено визитов</span>
						<Calendar className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
					</div>
					<div className="mt-2 flex items-baseline justify-between">
						<span className="text-2xl font-bold font-mono tabular-nums tracking-tight text-[var(--ink)]">
							{summary?.totalCompletedVisits ?? 0}
						</span>
						<span className="text-xs text-[var(--success)] font-medium">100% базы</span>
					</div>
					<div className="mt-2 text-[11px] text-[var(--ink-muted)]">
						База завершённых медицинских приёмов
					</div>
				</DenteCard>
			</div>

			<DenteCard padding="none" className="overflow-hidden">
				<div className="p-4 border-b border-[var(--line)] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2">
					<div>
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							Конверсия удержания по врачам клиники
						</h3>
						<p className="text-xs text-[var(--ink-muted)]">
							Сравнение индивидуальной результативности с целевым стандартом (≥ 70%)
						</p>
					</div>
					<div className="flex items-center gap-2 text-xs">
						<span className="text-[var(--ink-muted)]">Фильтр:</span>
						<DenteSegmented
							options={[...ROLE_FILTER_OPTIONS]}
							value={selectedRoleFilter}
							onChange={(val) => setSelectedRoleFilter(val)}
							size="sm"
							ariaLabel="Фильтр по роли специалиста"
						/>
					</div>
				</div>

				<DenteVirtualTable
					rows={filteredStaff}
					columns={staffColumns}
					getRowKey={(staff) => staff.stableKey}
					rowHeightPx={56}
					containerHeightPx={420}
					ariaLabel="Конверсия повторной записи по специалистам"
					className="border-0 rounded-none"
					emptyState={
						<DenteEmptyState
							icon={<Repeat className="w-10 h-10" />}
							title="Данные по специалистам отсутствуют"
							description="За выбранный период нет завершённых приёмов для расчёта конверсии."
							actionLabel="Обновить"
							onAction={() => void fetchConversionData()}
							actionIcon={<RefreshCw className="w-4 h-4" />}
						/>
					}
					renderMobileCard={(staff) => {
						const hasRate = staff.conversionRate !== null;
						const isTargetMet = hasRate && staff.conversionRate >= CLINICAL_TARGET_PERCENT;
						return (
							<div
								data-testid={`mobile-staff-card-${staff.stableKey}`}
								className="space-y-2.5"
							>
								<div className="flex items-start justify-between gap-2">
									<div className="min-w-0">
										<div className="font-semibold text-sm text-[var(--ink)] truncate">
											{staff.staffName.trim() || (staff.role === "administrator" ? "Администратор и ресепшен" : "Без назначенного врача")}
										</div>
										{staff.specialty && (
											<div className="text-xs text-[var(--ink-muted)] truncate">
												{staff.specialty}
											</div>
										)}
									</div>
									<DenteBadge tone={!hasRate ? "neutral" : isTargetMet ? "success" : "warning"}>
										{!hasRate ? "Нет визитов" : isTargetMet ? "Норма ≥70%" : "Недобор"}
									</DenteBadge>
								</div>

								<div className="grid grid-cols-3 gap-2 pt-1 border-t border-[var(--line)] text-center">
									<div>
										<div className="text-xs text-[var(--ink-muted)]">Приёмов</div>
										<div className="font-mono tabular-nums font-semibold text-xs text-[var(--ink)]">
											{staff.completedVisitsCount}
										</div>
									</div>
									<div>
										<div className="text-xs text-[var(--ink-muted)]">У кресла</div>
										<div className="font-mono tabular-nums font-bold text-xs text-[var(--success)]">
											{staff.chairsideResolved}
										</div>
									</div>
									<div>
										<div className="text-xs text-[var(--ink-muted)]">Конверсия</div>
										<div
											className={`font-mono tabular-nums font-bold text-xs ${
												!hasRate
													? "text-[var(--ink-muted)]"
													: isTargetMet
														? "text-[var(--success)]"
														: "text-[var(--warning)]"
											}`}
										>
											{staff.conversionRate !== null ? `${staff.conversionRate.toFixed(1)}%` : "—"}
										</div>
									</div>
								</div>
							</div>
						);
					}}
				/>
			</DenteCard>

			<DenteCard padding="none" className="overflow-hidden">
				<div className="p-4 border-b border-[var(--line)] flex flex-wrap items-center justify-between gap-2">
					<div>
						<h3 className="text-sm font-semibold text-[var(--ink)]">
							Журнал повторных записей
						</h3>
						<p className="text-xs text-[var(--ink-muted)]">
							Обоснование атрибуции по времени между завершением визита и новой записью
						</p>
					</div>
					<div className="flex items-center gap-2">
						<span className="text-xs font-mono tabular-nums text-[var(--ink-muted)]">
							{recentEvents.length} событий
						</span>
						<DenteButton
							variant="secondary"
							size="sm"
							clinicalAutonomy
							leftIcon={<Plus className="w-4 h-4" />}
							onClick={() => setShowRecordForm((prev) => !prev)}
							data-testid="rebooking-toggle-record-form-btn"
						>
							{showRecordForm ? "Скрыть форму" : "Зафиксировать запись"}
						</DenteButton>
					</div>
				</div>

				{showRecordForm && (
					<div className="p-4 border-b border-[var(--line)] bg-[var(--paper-soft)]/50 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
						<DenteInput
							label="Пациент"
							placeholder="Иванова Мария"
							value={draftPatientName}
							onChange={(e) => setDraftPatientName(e.target.value)}
						/>
						<DenteInput
							label="Кто записал"
							placeholder="Врач или администратор"
							value={draftRebookedBy}
							onChange={(e) => setDraftRebookedBy(e.target.value)}
						/>
						<DenteInput
							label="Минут после визита"
							type="number"
							min={0}
							max={1440}
							value={draftDeltaMinutes}
							onChange={(e) => setDraftDeltaMinutes(e.target.value)}
						/>
						<div className="flex items-center gap-2">
							<DenteButton
								variant="secondary"
								size="sm"
								clinicalAutonomy
								loading={savingRecord}
								onClick={() => void handleRecordRebooking()}
								data-testid="rebooking-save-record-btn"
							>
								Сохранить запись
							</DenteButton>
						</div>
					</div>
				)}

				<div className="divide-y divide-[var(--line)] max-h-80 overflow-y-auto">
					{recentEvents.length === 0 ? (
						<DenteEmptyState
							icon={<Clock className="w-8 h-8" />}
							title="Нет зафиксированных повторных записей"
							description="События атрибуции появятся после оформления повторных визитов."
							className="py-8"
						/>
					) : (
						recentEvents.map((ev) => (
							<div
								key={ev.id}
								className="p-3 sm:px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-[var(--paper-soft)]/40 transition-colors text-xs"
								data-testid={`event-row-${ev.id}`}
							>
								<div className="space-y-0.5 min-w-0">
									<div className="flex items-center gap-2">
										<span className="font-semibold text-[var(--ink)] truncate">{ev.patientName}</span>
										{ev.doctorName.trim() ? (
											<>
												<span className="text-[var(--ink-muted)]">•</span>
												<span className="text-[var(--ink-muted)] truncate">{ev.doctorName}</span>
											</>
										) : null}
									</div>
									<div className="text-[11px] text-[var(--ink-muted)] flex flex-wrap items-center gap-2">
										<span>
											Запись на: <strong className="text-[var(--ink)] font-mono">{ev.appointmentDate}</strong>
										</span>
										{ev.rebookedBy.trim() ? (
											<>
												<span>•</span>
												<span>
													Оформлена: <strong className="text-[var(--ink)]">{ev.rebookedBy}</strong>
												</span>
											</>
										) : null}
									</div>
								</div>

								<div className="flex items-center gap-2 shrink-0">
									<DenteBadge tone={ev.creditedRole === "doctor" ? "success" : "info"}>
										<span>{ev.creditedRole === "doctor" ? "У кресла" : "Ресепшен"}</span>
										{ev.timeDeltaMinutes !== null && (
											<span className="font-mono text-xs">(Δt = {ev.timeDeltaMinutes} мин)</span>
										)}
									</DenteBadge>
								</div>
							</div>
						))
					)}
				</div>
			</DenteCard>
		</div>
	);
};
