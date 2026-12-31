/**
 * apps/web/src/components/visit/intakeCockpitModules/IntakeQueueListColumn.tsx
 *
 * Левая колонка очереди пациентов на приём для VisitIntakeCockpit.
 */

import React from "react";
import {
	ArrowRight,
	Calendar,
	CheckCircle2,
	Clock,
	Heart,
	Phone,
	ShieldAlert,
} from "lucide-react";
import { formatInClinicTz } from "@dental/shared/time/clinicTime";
import {
	getEffectiveClinicTimezoneFromStore,
	useEffectiveClinicTimezone,
} from "../../../lib/effectiveClinicTimezone";
import { getSomaticBadgeInfo } from "../../../utils/somaticNorm";
import { clientLogger } from "../../../services/logging/clientLogger";
import { DenteButton } from "../../ui";
import type { Appointment } from "@dental/shared";
import type { IntakeDoctorInfo, IntakePatientExtended } from "./intakeCockpitTypes";

export const QUEUE_STATUS_META: Record<
	string,
	{ label: string; badgeClass: string; dotColor: string; priority: number }
> = {
	in_progress: {
		label: "В кресле (идёт приём)",
		badgeClass:
			"bg-[var(--ok-bg)] text-[var(--ok-fg)] border-[var(--ok-border)]",
		dotColor: "var(--ok-fg)",
		priority: 1,
	},
	checked_in: {
		label: "Ожидает в холле",
		badgeClass:
			"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		dotColor: "var(--warn-fg)",
		priority: 2,
	},
	arrived: {
		label: "Ожидает в холле",
		badgeClass:
			"bg-[var(--warn-bg)] text-[var(--warn-fg)] border-[var(--warn-border)]",
		dotColor: "var(--warn-fg)",
		priority: 2,
	},
	confirmed: {
		label: "Подтверждён",
		badgeClass:
			"bg-[var(--teal-surface)] text-[var(--teal-text)] border-[var(--teal-border)]",
		dotColor: "var(--primary)",
		priority: 3,
	},
	scheduled: {
		label: "Записан по плану",
		badgeClass:
			"bg-[var(--paper-soft)] text-[var(--ink-2)] border-[var(--line)]",
		dotColor: "var(--muted)",
		priority: 4,
	},
	completed: {
		label: "Приём завершён",
		badgeClass:
			"bg-[var(--paper-soft)] text-[var(--muted)] border-[var(--line)]",
		dotColor: "var(--muted)",
		priority: 5,
	},
};

export function formatQueueTime(
	isoStr?: string | null,
	clinicTimezone?: string | null | undefined,
): string {
	if (!isoStr) return "—:—";
	try {
		const d = new Date(isoStr);
		if (Number.isNaN(d.getTime())) return "—:—";
		const resolvedTz = getEffectiveClinicTimezoneFromStore({
			explicitTimezone: clinicTimezone,
		});
		return formatInClinicTz(d, resolvedTz, "HH:mm");
	} catch (err) {
		clientLogger.warn("[IntakeQueueListColumn] Invalid queue time", err);
		return "—:—";
	}
}

export function calculatePatientAge(birthDate?: string | null): string | null {
	if (!birthDate) return null;
	try {
		const dob = new Date(birthDate);
		if (Number.isNaN(dob.getTime())) return null;
		const years = Math.floor(
			(Date.now() - dob.getTime()) / (365.25 * 24 * 3600 * 1000),
		);
		if (years < 0 || years > 120) return null;
		const mod10 = years % 10;
		const mod100 = years % 100;
		let suffix = "лет";
		if (mod100 < 11 || mod100 > 14) {
			if (mod10 === 1) suffix = "год";
			else if (mod10 >= 2 && mod10 <= 4) suffix = "года";
		}
		return `${years} ${suffix}`;
	} catch (err) {
		clientLogger.warn("[IntakeQueueListColumn] Invalid patient birthDate", err);
		return null;
	}
}

export function formatQueueCabinet(
	room?: string | null,
	chairId?: string | null,
): string {
	if (room && !room.includes("-")) return room;
	if (chairId) {
		const match = chairId.match(/(\d+)$/);
		if (match && match[1]) {
			const num = parseInt(match[1], 10);
			if (!Number.isNaN(num) && num > 0) return String(num);
		}
	}
	return "1";
}

export interface EnrichedQueueItem {
	readonly apt: Appointment;
	readonly patient?: IntakePatientExtended | undefined;
	readonly statusMeta: {
		label: string;
		badgeClass: string;
		dotColor: string;
		priority: number;
	};
}

export interface IntakeQueueListColumnProps {
	readonly todayQueue: readonly EnrichedQueueItem[];
	readonly queueFilter: "all" | "waiting" | "my_doctor";
	readonly setQueueFilter: (val: "all" | "waiting" | "my_doctor") => void;
	readonly activeDoctor?: IntakeDoctorInfo | null | undefined;
	readonly clinicTimezone?: string | null | undefined;
	readonly onSelectPatient: (patientId: string, appointmentId?: string) => void;
}

export function IntakeQueueListColumn({
	todayQueue,
	queueFilter,
	setQueueFilter,
	activeDoctor,
	clinicTimezone,
	onSelectPatient,
}: IntakeQueueListColumnProps) {
	const resolvedClinicTz = useEffectiveClinicTimezone(clinicTimezone);
	return (
		<div className="xl:col-span-7 flex flex-col gap-3">
			<div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pb-2 border-b border-[var(--line)]">
				<div className="flex items-center gap-2">
					<Calendar size={16} className="text-[var(--teal-text)] shrink-0" />
					<h3 className="m-0 text-sm font-extrabold text-[var(--ink)]">
						Очередь пациентов на приём ({todayQueue.length})
					</h3>
				</div>

				<div
					className="inline-flex items-center gap-1 p-1 rounded-xl bg-[var(--paper-soft)] border border-[var(--line)] self-start sm:self-auto max-w-full overflow-x-auto"
					role="tablist"
				>
					{(
						[
							{ id: "all", label: "Все визиты" },
							{ id: "waiting", label: "В очереди / В кресле" },
							...(activeDoctor
								? ([{ id: "my_doctor", label: "Мои пациенты" }] as const)
								: []),
						] as const
					).map((tab) => {
						const isActive = queueFilter === tab.id;
						return (
							<DenteButton
								key={tab.id}
								type="button"
								role="tab"
								variant="ghost"
								size="sm"
								aria-selected={isActive}
								onClick={() => setQueueFilter(tab.id)}
								className={`h-7 px-3 whitespace-nowrap shrink-0 ${
									isActive
										? "bg-[var(--paper)] text-[var(--teal-text)] shadow-xs font-bold"
										: "text-[var(--muted)] hover:text-[var(--ink)]"
								}`}
							>
								{tab.label}
							</DenteButton>
						);
					})}
				</div>
			</div>

			{todayQueue.length === 0 ? (
				<div className="p-6 rounded-2xl border border-dashed border-[var(--line)] bg-[var(--paper-soft)]/40 text-center space-y-2">
					<Clock size={24} className="mx-auto text-[var(--muted)]" />
					<div className="text-sm font-bold text-[var(--ink)]">
						По выбранному фильтру записей в очереди нет
					</div>
					<p className="text-xs text-[var(--muted)] max-w-md mx-auto m-0">
						Выберите пациента из картотеки, чтобы открыть приём, или
						переключите фильтр на «Все визиты».
					</p>
				</div>
			) : (
				<div className="space-y-2.5" data-testid="visit-intake-queue-list">
					{todayQueue.slice(0, 8).map(({ apt, patient, statusMeta }) => {
						const fullName = patient?.fullName || "Пациент клиники";
						const ageText = calculatePatientAge(patient?.birthDate);
						const somaticInfo = getSomaticBadgeInfo(
							patient?.allergies,
							patient?.medicalFlags || patient?.chronicDiseases,
						);

						return (
							<div
								key={apt.id}
								className="group p-3.5 rounded-xl bg-[var(--paper-soft)]/60 hover:bg-[var(--paper-soft)] border border-[var(--line)] hover:border-[var(--teal-border)] transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-2xs"
								data-testid={`visit-queue-card-${apt.id}`}
							>
								<div className="flex items-start gap-3 min-w-0">
									<div className="w-16 px-2 py-1.5 rounded-xl bg-[var(--paper)] border border-[var(--line)] text-center shrink-0">
										<div className="text-xs font-black text-[var(--ink)] font-mono">
											{formatQueueTime(apt.startsAt, resolvedClinicTz)}
										</div>
										<div className="text-[10px] text-[var(--muted)] font-medium truncate">
											Каб. {formatQueueCabinet("room" in apt && typeof apt.room === "string" ? apt.room : undefined, apt.chairId)}
										</div>
									</div>

									<div className="min-w-0 space-y-1">
										<div className="flex flex-wrap items-center gap-1.5">
											<span className="text-sm font-extrabold text-[var(--ink)] truncate">
												{fullName}
											</span>
											{ageText && (
												<span className="text-xs text-[var(--muted)] font-medium">
													• {ageText}
												</span>
											)}
											<span
												className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold border ${statusMeta.badgeClass}`}
											>
												<span
													className="w-1.5 h-1.5 rounded-full"
													style={{
														backgroundColor: statusMeta.dotColor,
													}}
												/>
												{statusMeta.label}
											</span>
										</div>

										<div className="text-xs text-[var(--muted)] flex flex-wrap items-center gap-x-3 gap-y-1">
											<span className="font-semibold text-[var(--ink)]/80">
												{apt.reason || "Плановый осмотр и консультация"}
											</span>
											{patient?.phone && (
												<span className="inline-flex items-center gap-1 font-mono text-[11px]">
													<Phone size={11} />
													{patient.phone}
												</span>
											)}
										</div>

										<div className="flex flex-wrap items-center gap-1.5 pt-0.5">
											{somaticInfo.hasAllergy ? (
												<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-[var(--bad-bg)] text-[var(--bad-fg)] border border-[var(--bad-line)]">
													<ShieldAlert size={11} className="text-current shrink-0" />
													Аллергия: {somaticInfo.allergyLabel}
												</span>
											) : (
												<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--ok-bg)] text-[var(--ok-fg)] border border-[var(--ok-border)]">
													<CheckCircle2 size={11} className="text-current shrink-0" />
													Соматически здоров
												</span>
											)}
											{somaticInfo.hasSomaticWarning && (
												<span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-bold bg-[var(--warn-bg)] text-[var(--warn-fg)] border border-[var(--warn-border)]">
													<Heart size={11} className="text-current shrink-0" />
													{somaticInfo.somaticLabel}
												</span>
											)}
										</div>
									</div>
								</div>

								<div className="flex items-center justify-end gap-2 shrink-0">
									<DenteButton
										type="button"
										variant="primary"
										onClick={() => onSelectPatient(apt.patientId || "", apt.id)}
										data-testid={`btn-start-visit-apt-${apt.id}`}
										rightIcon={<ArrowRight className="w-4 h-4 shrink-0" />}
									>
										<span>
											{apt.status === "in_treatment"
												? "Вернуться в приём"
												: "Начать приём"}
										</span>
									</DenteButton>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
}
