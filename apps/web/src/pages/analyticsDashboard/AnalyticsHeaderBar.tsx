import {
	Building2,
	Check,
	ChevronDown,
	DollarSign,
	Download,
	Printer,
	RefreshCw,
	TrendingUp,
} from "lucide-react";
import { useState } from "react";
import { DenteButton } from "../../components/ui/DenteButton";
import { DentePopover } from "../../components/ui/DentePopover";
import { DenteSegmented } from "../../components/ui/DenteSegmented";
import { useIsMobile } from "../../hooks/useIsMobile";
import { useWorkspaceProfile } from "../../hooks/useWorkspaceProfile";
import { useAppStore } from "../../store/appStore";
import { useSettingsStore } from "../../store/settingsStore";
import type { ClinicMode } from "../../lib/clinicCapabilities";
import { canViewFinancialReports, type StaffRole } from "@dental/shared";
import { BRANCH_OPTIONS, DATE_RANGES } from "./constants";
import type { AnalyticsHeaderBarProps } from "./types";

export function resolveAnalyticsHeaderVisibility(params: {
	readonly clinicMode: ClinicMode | null | undefined;
	readonly selectedWorkspaceRole: StaffRole | string;
	readonly hasLeadsKanban: boolean;
	readonly hasMarketingModule: boolean;
	readonly hasMultipleChairs: boolean;
}) {
	const isSoloDoctor = params.clinicMode === "solo_doctor";
	const showCurators = !isSoloDoctor && params.hasLeadsKanban;
	const showMarketing = !isSoloDoctor && params.hasMarketingModule;
	const showBranches = !isSoloDoctor && params.hasMultipleChairs;
	const showPnl =
		canViewFinancialReports(params.selectedWorkspaceRole) ||
		(params.selectedWorkspaceRole === "doctor" && isSoloDoctor);
	return { isSoloDoctor, showCurators, showMarketing, showBranches, showPnl };
}

export function AnalyticsHeaderBar({
	updatedAt,
	dateRange,
	setDateRange,
	branchFilter,
	setBranchFilter,
	analyticsSection,
	setAnalyticsSection,
	loading,
	onExportCsv,
	onRetry,
	onOpenFinancialAnalytics,
	onOpenExecutiveStudio,
}: AnalyticsHeaderBarProps) {
	const isCompactScreen = useIsMobile(640);
	const { hasLeadsKanban, hasMarketingModule, hasMultipleChairs } = useWorkspaceProfile();
	const selectedWorkspaceRole = useAppStore((s) => s.selectedWorkspaceRole);
	const clinicMode = useSettingsStore((s) => s.clinicMode);
	const { showCurators, showMarketing, showBranches, showPnl } = resolveAnalyticsHeaderVisibility({
		clinicMode,
		selectedWorkspaceRole,
		hasLeadsKanban,
		hasMarketingModule,
		hasMultipleChairs,
	});

	const [isSectionMoreOpen, setIsSectionMoreOpen] = useState(false);
	const [isDateMoreOpen, setIsDateMoreOpen] = useState(false);

	const sectionTabs = [
		{ value: "executive" as const, label: "Директор" },
		...(showPnl ? [{ value: "reports" as const, label: "Отчёты" }] : []),
		{ value: "operational" as const, label: "Графики" },
		...(showCurators && !isCompactScreen ? [{ value: "curators" as const, label: "Кураторы" }] : []),
	];
	const isMoreSectionActive =
		analyticsSection === "curators" ||
		analyticsSection === "lost_patients" ||
		analyticsSection === "freed_slots" ||
		analyticsSection === "marketing" ||
		analyticsSection === "clinic";

	return (
		<header className="analytics-header flex flex-wrap items-center justify-between gap-1 sm:gap-1.5 pb-1 sm:pb-1.5">
			<div className="analytics-header-title-group flex flex-wrap items-center gap-1.5 sm:gap-2 max-w-full">
				<h2
					className="analytics-title max-sm:sr-only"
					title={
						updatedAt
							? `Панель руководителя • Обновлено ${updatedAt.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}`
							: "Панель руководителя: воронка планов лечения, загрузка кресел и выработка врачей"
					}
				>
					Аналитика
				</h2>

				{/* Навигация по подразделам аналитики */}
				<div className="flex flex-wrap items-center gap-1.5 max-w-full min-w-0 w-full sm:w-auto">
					<DenteSegmented
						ariaLabel="Разделы аналитики"
						size="sm"
						className="max-w-full [&_[role=tab]]:max-md:min-h-[44px] [&_[role=tab]]:max-md:h-11 [&_[role=tab]]:max-md:px-2.5 max-sm:[&_[role=tab]]:px-2"
						value={analyticsSection}
						onChange={(val) => {
							setAnalyticsSection(val);
							setIsSectionMoreOpen(false);
						}}
						options={sectionTabs}
					/>

					{/* Контекстное меню «Ещё» для специализированных разделов (портал + clamp к viewport) */}
					<DentePopover
						open={isSectionMoreOpen}
						onOpenChange={setIsSectionMoreOpen}
						align="end"
						side="bottom"
						widthPx={252}
						ariaLabel="Дополнительные разделы аналитики"
						className="analytics-dropdown-menu max-w-[calc(100vw-24px)] p-1.5"
						trigger={
							<DenteButton
								variant="secondary"
								size="sm"
								className={`shrink-0 max-md:min-h-[44px] max-md:h-11 max-sm:px-2.5 ${
									isMoreSectionActive
										? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--primary-soft)]"
										: ""
								}`}
								aria-expanded={isSectionMoreOpen}
								title="Дополнительные разделы аналитики (Возврат, Освободившиеся окна, Маркетинг, Сводный пульт)"
								rightIcon={
									<ChevronDown
										size={13}
										className={`transition-transform duration-150 ${isSectionMoreOpen ? "rotate-180" : ""}`}
									/>
								}
							>
								{analyticsSection === "curators"
									? "Кураторы"
									: analyticsSection === "lost_patients"
										? "Возврат"
										: analyticsSection === "freed_slots"
											? "Окна"
											: analyticsSection === "marketing"
												? "Маркетинг"
												: analyticsSection === "clinic"
													? "Пульт"
													: "Ещё"}
							</DenteButton>
						}
					>
						{(close) => (
							<div className="flex flex-col gap-0.5 text-xs" role="menu">
								{showCurators && (
									<DenteButton
										variant="ghost"
										size="sm"
										fullWidth
										className={`justify-start text-left [&>span]:flex-1 [&>span]:text-left sm:hidden ${
											analyticsSection === "curators"
												? "bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
												: ""
										}`}
										role="menuitem"
										onClick={() => {
											setAnalyticsSection("curators");
											close();
										}}
										rightIcon={
											analyticsSection === "curators" ? (
												<Check size={14} className="text-[var(--primary-text)]" />
											) : undefined
										}
									>
										Кураторы лечения
									</DenteButton>
								)}

								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className={`justify-start text-left [&>span]:flex-1 [&>span]:text-left ${
										analyticsSection === "lost_patients"
											? "bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
											: ""
									}`}
									role="menuitem"
									onClick={() => {
										setAnalyticsSection("lost_patients");
										close();
									}}
									rightIcon={
										analyticsSection === "lost_patients" ? (
											<Check size={14} className="text-[var(--primary-text)]" />
										) : undefined
									}
								>
									Возврат пациентов
								</DenteButton>

								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className={`justify-start text-left [&>span]:flex-1 [&>span]:text-left ${
										analyticsSection === "freed_slots"
											? "bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
											: ""
									}`}
									role="menuitem"
									onClick={() => {
										setAnalyticsSection("freed_slots");
										close();
									}}
									rightIcon={
										analyticsSection === "freed_slots" ? (
											<Check size={14} className="text-[var(--primary-text)]" />
										) : undefined
									}
								>
									Освободившиеся окна
								</DenteButton>

								{showMarketing && (
									<DenteButton
										variant="ghost"
										size="sm"
										fullWidth
										className={`justify-start text-left [&>span]:flex-1 [&>span]:text-left ${
											analyticsSection === "marketing"
												? "bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
												: ""
										}`}
										role="menuitem"
										onClick={() => {
											setAnalyticsSection("marketing");
											close();
										}}
										rightIcon={
											analyticsSection === "marketing" ? (
												<Check size={14} className="text-[var(--primary-text)]" />
											) : undefined
										}
									>
										Окупаемость рекламы
									</DenteButton>
								)}

								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className={`justify-start text-left [&>span]:flex-1 [&>span]:text-left ${
										analyticsSection === "clinic"
											? "bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
											: ""
									}`}
									role="menuitem"
									onClick={() => {
										setAnalyticsSection("clinic");
										close();
									}}
									rightIcon={
										analyticsSection === "clinic" ? (
											<Check size={14} className="text-[var(--primary-text)]" />
										) : undefined
									}
								>
									Сводный пульт клиники
								</DenteButton>

								{showPnl && (
									<>
										<div className="my-1 border-t border-[var(--line)]" />

										<DenteButton
											variant="ghost"
											size="sm"
											fullWidth
											className="justify-start text-left [&>span:last-child]:flex-1 [&>span:last-child]:text-left text-[var(--primary-text)] font-semibold"
											role="menuitem"
											onClick={() => {
												if (onOpenExecutiveStudio) {
													onOpenExecutiveStudio();
												} else {
													setAnalyticsSection("executive");
												}
												close();
											}}
											data-testid="btn-open-executive-analytics-studio"
											title="Открыть управленческую аналитику и кассу"
											leftIcon={<TrendingUp size={14} className="text-[var(--primary-text)]" />}
										>
											Управленческая студия
										</DenteButton>

										<DenteButton
											variant="ghost"
											size="sm"
											fullWidth
											className="justify-start text-left [&>span:last-child]:flex-1 [&>span:last-child]:text-left text-[var(--primary-text)] font-semibold"
											role="menuitem"
											onClick={() => {
												onOpenFinancialAnalytics();
												close();
											}}
											data-testid="btn-open-financial-analytics-modal"
											title="Открыть финансовую аналитику доходов, расходов и кассовых остатков"
											leftIcon={<DollarSign size={14} className="text-[var(--primary-text)]" />}
										>
											Финансовая аналитика
										</DenteButton>
									</>
								)}
							</div>
						)}
					</DentePopover>
				</div>
			</div>

			{analyticsSection !== "executive" &&
				analyticsSection !== "clinic" &&
				analyticsSection !== "reports" &&
				analyticsSection !== "operational" &&
				analyticsSection !== "marketing" &&
				analyticsSection !== "curators" && (
				<div
					className="analytics-toolbar flex flex-wrap items-center gap-2"
					role="toolbar"
					aria-label="Фильтры аналитики"
				>
				{/* Филиал (Compact SegmentedControl, скрыт для соло-клиники и 1 кресла) */}
				{showBranches && (
					<DenteSegmented
						ariaLabel="Выбор филиала"
						size="sm"
						className="[&_[role=tab]]:max-md:min-h-[44px]"
						value={branchFilter}
						onChange={setBranchFilter}
						options={BRANCH_OPTIONS.map((b) => ({
							value: b.value,
							label: b.value === "all" ? "Все" : b.label,
							...(b.value === "all" ? { icon: <Building2 size={12} aria-hidden="true" /> } : {}),
						}))}
					/>
				)}

				{/* Период */}
				<div className="flex flex-wrap items-center gap-1.5">
					<DenteSegmented
						ariaLabel="Выбор периода"
						size="sm"
						className="[&_[role=tab]]:max-md:min-h-[44px]"
						value={dateRange}
						onChange={(val) => {
							setDateRange(val);
							setIsDateMoreOpen(false);
						}}
						options={DATE_RANGES.slice(0, 4).map((r) => ({
							value: r.value,
							label: r.label,
						}))}
					/>

					{/* Меню редких периодов: Год, Всё время (портал + clamp к viewport) */}
					<DentePopover
						open={isDateMoreOpen}
						onOpenChange={setIsDateMoreOpen}
						align="end"
						side="bottom"
						widthPx={160}
						ariaLabel="Дополнительные периоды"
						className="analytics-dropdown-menu max-w-[calc(100vw-24px)] p-1.5"
						trigger={
							<DenteButton
								variant="secondary"
								size="sm"
								className={`max-md:min-h-[44px] ${
									DATE_RANGES.slice(4).some((r) => r.value === dateRange)
										? "border-[var(--primary)] text-[var(--primary-text)] bg-[var(--primary-soft)]"
										: ""
								}`}
								aria-expanded={isDateMoreOpen}
								title="Выбрать расширенный период (Год, Всё время)"
								rightIcon={
									<ChevronDown
										size={11}
										className={`transition-transform duration-150 ${isDateMoreOpen ? "rotate-180" : ""}`}
									/>
								}
							>
								{DATE_RANGES.slice(4).find((r) => r.value === dateRange)?.label || "Ещё"}
							</DenteButton>
						}
					>
						{(close) => (
							<div className="flex flex-col gap-0.5 text-xs" role="menu">
								{DATE_RANGES.slice(4).map((r) => (
									<DenteButton
										key={r.value}
										variant="ghost"
										size="sm"
										fullWidth
										className={`justify-start text-left [&>span]:flex-1 [&>span]:text-left ${
											dateRange === r.value
												? "bg-[var(--primary-soft)] text-[var(--primary-text)] font-semibold"
												: ""
										}`}
										role="menuitem"
										onClick={() => {
											setDateRange(r.value);
											close();
										}}
										rightIcon={
											dateRange === r.value ? (
												<Check size={13} className="text-[var(--primary-text)]" />
											) : undefined
										}
									>
										{r.label}
									</DenteButton>
								))}
							</div>
						)}
					</DentePopover>
				</div>

				{/* Тактильные кнопки действий тулбара: Экспорт, Печать, Обновление */}
				<div
					className="flex items-center gap-1.5 shrink-0"
					role="group"
					aria-label="Действия с отчетом"
				>
					<DenteButton
						variant="secondary"
						size="sm"
						className="analytics-action-btn max-md:min-h-[44px]"
						onClick={onExportCsv}
						title="Экспорт сводного отчета в Excel / CSV"
						data-testid="analytics-export-csv-btn"
						leftIcon={<Download size={13} aria-hidden="true" />}
					>
						<span className="hidden xl:inline">Экспорт</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						className="analytics-action-btn max-md:min-h-[44px]"
						onClick={() => window.print()}
						title="Распечатать аналитику / Сохранить в PDF"
						data-testid="analytics-print-btn"
						leftIcon={<Printer size={13} aria-hidden="true" />}
					>
						<span className="hidden xl:inline">Печать</span>
					</DenteButton>

					<DenteButton
						variant="secondary"
						size="sm"
						className="analytics-action-btn max-md:min-h-[44px]"
						onClick={onRetry}
						title="Обновить данные аналитики"
						aria-label="Обновить данные аналитики"
						data-testid="analytics-refresh-btn"
						leftIcon={<RefreshCw size={13} className={loading ? "animate-spin text-[var(--primary-text)]" : ""} aria-hidden="true" />}
					/>
				</div>
			</div>
			)}
		</header>
	);
}
