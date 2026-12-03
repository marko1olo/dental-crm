import React from "react";
import { Play, HeartPulse, UserCheck, UserPlus } from "lucide-react";
import { DenteButton } from "../../ui";
import type { IntakeDoctorInfo } from "./intakeCockpitTypes";

export interface IntakeCockpitHeaderProps {
	readonly activeDoctor?: IntakeDoctorInfo | null | undefined;
	readonly hasAppointments: boolean;
	readonly onStartNextInQueue: () => void;
	readonly isChairsideTriageOpen: boolean;
	readonly onToggleChairsideTriage: () => void;
	readonly onEmergencyIntake?: (() => void) | undefined;
}

export function IntakeCockpitHeader({
	activeDoctor,
	hasAppointments,
	onStartNextInQueue,
	isChairsideTriageOpen,
	onToggleChairsideTriage,
	onEmergencyIntake,
}: IntakeCockpitHeaderProps) {
	return (
		<header className="flex flex-wrap items-center justify-between gap-3 p-3.5 sm:p-4 rounded-2xl bg-[var(--paper)] border border-[var(--line)] shadow-2xs">
			<div className="flex items-center gap-3">
				<div className="w-11 h-11 rounded-xl bg-teal-500/15 text-teal-600 dark:text-teal-400 flex items-center justify-center shrink-0">
					<UserCheck size={24} />
				</div>
				<div>
					<div className="flex items-center gap-2">
						<h1 className="m-0 text-base sm:text-lg font-bold text-[var(--ink)]">
							Клинический приём пациентов
						</h1>
						<span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[var(--paper-soft)] text-[var(--muted)] border border-[var(--line)]">
							Медицинская карта
						</span>
					</div>
					<p className="m-0 text-xs text-[var(--muted)]">
						{activeDoctor?.fullName
							? `Дежурный врач: ${activeDoctor.fullName}`
							: "Выберите пациента из очереди смены или найдите карту в архиве"}
					</p>
				</div>
			</div>

			{/* Быстрые действия дежурного врача */}
			<div className="flex items-center gap-2 flex-wrap">
				{hasAppointments && (
					<DenteButton
						type="button"
						variant="primary"
						onClick={onStartNextInQueue}
						id="btn-intake-start-next"
						leftIcon={<Play className="w-4 h-4 shrink-0" fill="currentColor" />}
					>
						<span>Пригласить следующего</span>
					</DenteButton>
				)}

				<DenteButton
					type="button"
					variant="secondary"
					onClick={onToggleChairsideTriage}
					className={
						isChairsideTriageOpen
							? "border-[var(--primary)] bg-[var(--primary)]/10 text-[var(--primary)]"
							: ""
					}
					data-testid="btn-toggle-chairside-triage"
					leftIcon={<HeartPulse className="w-4 h-4 shrink-0" />}
				>
					<span>{isChairsideTriageOpen ? "Скрыть триаж" : "Триаж: АД и аллергии"}</span>
				</DenteButton>

				{onEmergencyIntake && (
					<DenteButton
						type="button"
						variant="destructive-ghost"
						onClick={onEmergencyIntake}
						className="border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20"
						data-testid="btn-intake-cito-emergency"
						leftIcon={<UserPlus className="w-4 h-4 shrink-0" />}
					>
						<span>Острая боль (CITO)</span>
					</DenteButton>
				)}
			</div>
		</header>
	);
}
