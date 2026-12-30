import {
	AlertTriangle,
	Calendar,
	Clock,
	Shield,
	Sparkles,
	User,
	Wallet,
	Zap,
} from "lucide-react";
import React from "react";
import { CHANNEL_BADGE_COLORS } from "../telephonyAttribution";
import { IncomingCallerStatusBadge } from "./IncomingCallerStatusBadge";
import type { IncomingCallerCardProps } from "./types";
import type { TelephonyPatientCategory, PatientSomaticAlert } from "../../../store/telephonyTypes";

interface CompactProps extends IncomingCallerCardProps {
	resolvedCategory: TelephonyPatientCategory;
	hasDebt: boolean;
	hasDms: boolean;
	allergyAlerts: PatientSomaticAlert[];
	acutePainAlerts: PatientSomaticAlert[];
}

export const IncomingCallerCardCompact: React.FC<CompactProps> = ({
	callerName,
	formattedPhone,
	initials,
	avatarColors,
	isKnownPatient,
	resolvedCategory,
	callAttribution,
	hasDebt,
	hasDms,
	financialSummary,
	upcomingAppointment,
	lastVisitSummary,
	activeTreatmentPlan,
	allergyAlerts,
	acutePainAlerts,
	className = "",
}) => {
	const doctor = upcomingAppointment?.doctorName || lastVisitSummary?.doctorName;
	const isBalanceUnverified = financialSummary.balanceRub === null;
	const showFinancialTile =
		hasDebt ||
		isBalanceUnverified ||
		(financialSummary.balanceRub !== null && financialSummary.balanceRub > 0) ||
		hasDms;

	return (
		<div className={`space-y-2 ${className}`}>
			{/* Top Bar: Caller Identity */}
			<div className="flex items-center gap-3 p-2 rounded-xl bg-[var(--paper-soft,#f8fafc)] border border-[var(--line,#e2e8f0)]">
				<div
					className="w-11 h-11 min-h-[44px] min-w-[44px] rounded-2xl flex items-center justify-center text-sm font-black shrink-0 shadow-xs border border-[var(--line-strong,var(--line,#e2e8f0))]"
					style={{ backgroundColor: avatarColors.bg, color: avatarColors.text }}
					title={callerName}
				>
					{initials}
				</div>
				<div className="min-w-0 flex-1">
					<div className="flex items-center gap-1.5 flex-wrap">
						<h3
							className="text-sm font-bold text-[var(--ink)] break-words leading-tight"
							title={callerName}
						>
							{callerName}
						</h3>
						<IncomingCallerStatusBadge
							isKnownPatient={isKnownPatient}
							resolvedCategory={resolvedCategory}
						/>
						{!isKnownPatient && callAttribution && (
							<span
								className="text-[10px] font-bold px-1.5 py-0.5 rounded-md shrink-0 inline-flex items-center gap-1"
								style={{
									backgroundColor: CHANNEL_BADGE_COLORS[callAttribution.channelKey].bg,
									color: CHANNEL_BADGE_COLORS[callAttribution.channelKey].text,
									border: `1px solid ${CHANNEL_BADGE_COLORS[callAttribution.channelKey].border}`,
								}}
								data-testid="incoming-call-marketing-channel-badge"
							>
								{callAttribution.channelLabel}
							</span>
						)}
					</div>
					<div className="flex items-center gap-2 text-xs font-mono text-[var(--primary-text)] font-bold mt-0.5">
						<span>{formattedPhone}</span>
					</div>
				</div>
			</div>

			{/* Information Tiles Grid (Apple Health / Grouped Cards Style) */}
			<div className={`grid ${showFinancialTile ? "grid-cols-2" : "grid-cols-1"} gap-2 text-xs`}>
				{/* Tile 1: Financial Balance & Insurance (0px visual noise for 99% norm when no debt/advance/DMS) */}
				{showFinancialTile && (
					<div className="p-2.5 rounded-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex flex-col justify-between gap-1 shadow-xs">
						<div className="flex items-center justify-between gap-1">
							<span className="text-[10px] font-semibold text-[var(--muted,#64748b)] flex items-center gap-1">
								<Wallet size={11} className="text-[var(--primary-text)] shrink-0" />
								Баланс
							</span>
							{hasDms && (
								<span className="px-1.5 py-0.5 rounded-md text-[9px] font-bold bg-[var(--info-soft)] text-[var(--info)] border border-[var(--info-soft)] flex items-center gap-0.5 shrink-0">
									<Shield size={9} className="text-[var(--info)]" /> ДМС
								</span>
							)}
						</div>
						<div className="pt-0.5">
							{isBalanceUnverified ? (
								<span
									className="text-xs font-medium text-[var(--muted)]"
									data-testid="incoming-caller-balance-unverified"
								>
									Не рассчитан
								</span>
							) : hasDebt ? (
								<span className="text-xs font-bold text-[var(--danger)]">
									Долг:{" "}
									{financialSummary.formattedDebt ||
										(financialSummary.debtRub !== null && financialSummary.debtRub > 0
											? `${Math.abs(financialSummary.debtRub)} ₽`
											: "уточните в карте")}
								</span>
							) : financialSummary.balanceRub !== null && financialSummary.balanceRub > 0 ? (
								<span className="text-xs font-bold text-[var(--success)]">
									Аванс: {financialSummary.formattedBalance || `+${financialSummary.balanceRub} ₽`}
								</span>
							) : (
								<span className="text-xs font-medium text-[var(--ink)]">
									{financialSummary.formattedBalance || "0 ₽"}
								</span>
							)}
						</div>
					</div>
				)}

				{/* Tile 2: Appointment / Last Visit */}
				<div className="p-2.5 rounded-xl border border-[var(--line,#e2e8f0)] bg-[var(--paper-soft,#f8fafc)] flex flex-col justify-between gap-1 shadow-xs">
					<div className="flex items-center justify-between gap-1">
						<span className="text-[10px] font-semibold text-[var(--muted,#64748b)] flex items-center gap-1">
							{upcomingAppointment ? (
								<>
									<Calendar size={11} className="text-[var(--primary-text)] shrink-0" />
									Запись
								</>
							) : (
								<>
									<Clock size={11} className="text-[var(--primary-text)] shrink-0" />
									Визит
								</>
							)}
						</span>
						{doctor && (
							<span
								className="text-[10px] font-medium text-[var(--ink)] flex items-center gap-0.5 shrink-0"
								title={`Лечащий врач: ${doctor}`}
								data-testid="incoming-caller-doctor"
							>
								<User size={10} className="text-[var(--primary-text)] shrink-0" />
								<span className="truncate max-w-[120px] sm:max-w-[180px]">{doctor}</span>
							</span>
						)}
					</div>
					<div className="pt-0.5 text-xs font-semibold text-[var(--ink)]">
						{upcomingAppointment ? (
							<span className="text-[var(--primary-text)] font-bold">
								{upcomingAppointment.isToday
									? "Сегодня"
									: upcomingAppointment.isTomorrow
										? "Завтра"
										: upcomingAppointment.formattedDate}{" "}
								{upcomingAppointment.formattedTime}
							</span>
						) : lastVisitSummary && lastVisitSummary.lastVisitDate ? (
							<span>
								{lastVisitSummary.formattedLastVisit.split(" в ")[0] ||
									lastVisitSummary.formattedLastVisit}
							</span>
						) : (
							<span className="text-[var(--muted,#64748b)] font-normal">Нет записей</span>
						)}
					</div>
				</div>
			</div>

			{/* Active Treatment Plan Tile */}
			{activeTreatmentPlan && activeTreatmentPlan.hasActivePlan && (
				<div
					className="p-2.5 rounded-xl border border-[var(--teal-border)] bg-[var(--teal-soft)] flex items-center justify-between gap-2 shadow-xs"
					data-testid="incoming-call-active-plan-badge"
				>
					<div className="flex items-center gap-1.5 min-w-0">
						<Sparkles size={13} className="text-amber-500 shrink-0" />
						<span className="text-xs font-bold text-[var(--primary-text)] truncate">
							{activeTreatmentPlan.planTitle}
						</span>
					</div>
					<span className="text-[11px] font-bold text-[var(--primary-text)] font-mono shrink-0">
						{activeTreatmentPlan.progressPercent}% выполнено
					</span>
				</div>
			)}

			{/* Urgent Somatic Alerts */}
			{allergyAlerts.length > 0 && (
				<div className="p-2 rounded-xl border border-[var(--danger-soft)] bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-bold flex items-center gap-2">
					<AlertTriangle size={14} className="text-[var(--danger)] shrink-0" />
					<span>В карте отмечена аллергия — уточните препараты</span>
				</div>
			)}

			{acutePainAlerts.length > 0 && (
				<div className="p-2 rounded-xl border border-[var(--danger)] bg-[var(--danger-soft)] text-[var(--danger)] text-xs font-bold flex items-center gap-2">
					<Zap size={14} className="text-[var(--danger)] shrink-0" />
					<span>Острая боль — предложите ближайший внеочередной приём</span>
				</div>
			)}
		</div>
	);
};
