import React from "react";
import { Play, HeartPulse, Tag, UserCheck, UserPlus } from "lucide-react";
import { DenteButton } from "../../ui";
import type { IntakeDoctorInfo } from "./intakeCockpitTypes";

export interface IntakeCockpitHeaderProps {
	readonly activeDoctor?: IntakeDoctorInfo | null | undefined;
	readonly hasAppointments: boolean;
	readonly onStartNextInQueue: () => void;
	readonly isChairsideTriageOpen: boolean;
	readonly onToggleChairsideTriage: () => void;
	readonly onEmergencyIntake?: (() => void) | undefined;
	readonly onOpenPricelist?: (() => void) | undefined;
}

export function IntakeCockpitHeader({
	activeDoctor,
	hasAppointments,
	onStartNextInQueue,
	isChairsideTriageOpen,
	onToggleChairsideTriage,
	onEmergencyIntake,
	onOpenPricelist,
}: IntakeCockpitHeaderProps) {
	return (
		<header className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2 sm:gap-3 p-2.5 sm:p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs">
			<div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
				<div className="hidden sm:flex w-11 h-11 rounded-xl bg-[var(--teal-surface)] text-[var(--teal-text)] items-center justify-center shrink-0">
					<UserCheck size={24} />
				</div>
				<div className="min-w-0">
					<div className="flex items-center gap-2">
						<h1 className="m-0 text-sm sm:text-lg font-bold text-[var(--ink)] leading-tight truncate">
							Приём пациентов
						</h1>
						<span className="hidden sm:inline-flex text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)] shrink-0">
							Медицинская карта
						</span>
					</div>
					<p className="hidden sm:block m-0 text-xs text-[var(--muted)]">
						{activeDoctor?.fullName
							? `Дежурный врач: ${activeDoctor.fullName}`
							: "Выберите пациента из очереди смены или найдите карту в картотеке"}
					</p>
				</div>
			</div>

			{/* Быстрые действия дежурного врача */}
			<div className="flex items-center gap-2 flex-wrap w-full sm:w-auto">
				{hasAppointments && (
					<DenteButton
						type="button"
						variant="primary"
						onClick={onStartNextInQueue}
						id="btn-intake-start-next"
						className="flex-1 sm:flex-initial max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 max-md:text-xs max-md:gap-1.5 whitespace-nowrap"
						leftIcon={<Play className="w-4 h-4 shrink-0" fill="currentColor" />}
					>
						<span className="hidden sm:inline">Пригласить следующего</span>
						<span className="sm:hidden">Пригласить</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					onClick={onToggleChairsideTriage}
					className={`flex-1 sm:flex-initial max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 max-md:text-xs max-md:gap-1.5 whitespace-nowrap ${
						isChairsideTriageOpen
							? "border-[var(--teal-border)] bg-[var(--teal-surface)] text-[var(--primary-text)]"
							: ""
					}`}
					data-testid="btn-toggle-chairside-triage"
					leftIcon={<HeartPulse className="w-4 h-4 shrink-0" />}
				>
					<span className="hidden sm:inline">
						{isChairsideTriageOpen ? "Скрыть триаж" : "Триаж: АД и аллергии"}
					</span>
					<span className="sm:hidden">
						{isChairsideTriageOpen ? "Скрыть" : "Триаж"}
					</span>
				</DenteButton>

				{onOpenPricelist && (
					<DenteButton
						type="button"
						variant="secondary"
						onClick={onOpenPricelist}
						className="flex-1 sm:flex-initial max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 max-md:text-xs max-md:gap-1.5 whitespace-nowrap"
						data-testid="btn-intake-open-pricelist"
						leftIcon={<Tag className="w-4 h-4 shrink-0" />}
					>
						<span>Прейскурант</span>
					</DenteButton>
				)}

				{onEmergencyIntake && (
					<DenteButton
						type="button"
						variant={hasAppointments ? "destructive-ghost" : "primary"}
						onClick={onEmergencyIntake}
						className={`flex-1 sm:flex-initial max-md:min-h-[44px] max-md:h-11 max-md:px-2.5 max-md:text-xs max-md:gap-1.5 whitespace-nowrap ${
							hasAppointments
								? "border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20"
								: ""
						}`}
						data-testid="btn-intake-cito-emergency"
						leftIcon={<UserPlus className="w-4 h-4 shrink-0" />}
					>
						<span>Острая боль</span>
					</DenteButton>
				)}
			</div>
		</header>
	);
}
