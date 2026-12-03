import React, { useState } from "react";
import { WEEKDAY_LABELS, kopecksToRubles, rublesToKopecks, sumKopecks } from "@dental/shared";
import { Clock, CheckSquare, Square } from "lucide-react";
import { DenteBadge, DenteButton, DenteCard, DenteInput, DenteMoney, DenteSelect } from "../../../components/ui";
import type { LaunchScaleMode, WizardEditableService, WizardScheduleDraft } from "./onboardingV2Types";

export interface ClinicLaunchStep2ServicesProps {
	readonly scaleMode: LaunchScaleMode;
	readonly schedule: WizardScheduleDraft;
	readonly onChangeSchedule: (patch: Partial<WizardScheduleDraft>) => void;
	readonly onToggleWorkingDay: (day: number) => void;
	readonly services: readonly WizardEditableService[];
	readonly onToggleService: (code: string) => void;
	readonly onUpdateServicePriceKopecks: (code: string, priceKopecks: number) => void;
	readonly onSelectAllServices: () => void;
	readonly onDeselectAllServices: () => void;
}

const CATEGORY_LABELS: Readonly<Record<WizardEditableService["category"], string>> = {
	consultation: "Осмотр",
	therapy: "Терапия",
	surgery: "Хирургия",
	prosthetics: "Ортопедия",
	orthodontics: "Ортодонтия",
	hygiene: "Гигиена",
};

const VISIT_DURATION_OPTIONS = [
	{ value: "15", label: "15 минут" },
	{ value: "20", label: "20 минут" },
	{ value: "30", label: "30 минут" },
	{ value: "45", label: "45 минут" },
	{ value: "60", label: "60 минут" },
	{ value: "90", label: "90 минут" },
];

export const ClinicLaunchStep2Services: React.FC<ClinicLaunchStep2ServicesProps> = ({
	scaleMode,
	schedule,
	onChangeSchedule,
	onToggleWorkingDay,
	services,
	onToggleService,
	onUpdateServicePriceKopecks,
	onSelectAllServices,
	onDeselectAllServices,
}) => {
	const [showScheduleEditor, setShowScheduleEditor] = useState(scaleMode !== "solo_doctor");
	const selectedServices = services.filter((s) => s.selected);
	const totalKopecks = sumKopecks(selectedServices.map((s) => s.basePriceKopecks));

	return (
		<div className="space-y-4 min-w-0" data-testid="clinic-launch-step-2">
			<DenteCard
				padding="md"
				title="График приёма"
				subtitle={`Часы работы ${schedule.workdayStart}–${schedule.workdayEnd} · длительность приёма ${schedule.defaultVisitMinutes} мин`}
				headerActions={
					<DenteButton
						variant="ghost"
						size="sm"
						onClick={() => setShowScheduleEditor((prev) => !prev)}
						leftIcon={<Clock className="w-3.5 h-3.5 shrink-0" />}
						data-testid="clinic-launch-toggle-schedule-btn"
					>
						{showScheduleEditor ? "Свернуть" : "Изменить график"}
					</DenteButton>
				}
			>
				{showScheduleEditor ? (
					<div className="space-y-3">
						<div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
							<DenteInput
								label="Начало смены"
								type="time"
								value={schedule.workdayStart}
								onChange={(e) => onChangeSchedule({ workdayStart: e.target.value })}
								data-testid="clinic-launch-workday-start"
							/>
							<DenteInput
								label="Окончание смены"
								type="time"
								value={schedule.workdayEnd}
								onChange={(e) => onChangeSchedule({ workdayEnd: e.target.value })}
								data-testid="clinic-launch-workday-end"
							/>
							<DenteSelect
								label="Стандартный визит"
								options={VISIT_DURATION_OPTIONS}
								value={String(schedule.defaultVisitMinutes)}
								onChange={(val) => onChangeSchedule({ defaultVisitMinutes: Number(val) || 30 })}
								testId="clinic-launch-visit-duration"
							/>
						</div>
						<div className="flex flex-wrap gap-1.5" role="group" aria-label="Рабочие дни недели">
							{WEEKDAY_LABELS.map((day) => {
								const active = schedule.workingDays.includes(day.value);
								return (
									<DenteButton
										key={day.value}
										variant="secondary"
										size="sm"
										aria-pressed={active}
										onClick={() => onToggleWorkingDay(day.value)}
										className={active ? "border-[var(--primary)] bg-[var(--teal-surface)]/45 font-semibold" : ""}
									>
										{day.shortLabel}
									</DenteButton>
								);
							})}
						</div>
					</div>
				) : (
					<div className="text-xs text-[var(--ink-muted)]">
						Выбрано рабочих дней: {schedule.workingDays.length}. Параметры можно поменять в любое время в Настройках.
					</div>
				)}
			</DenteCard>

			<DenteCard
				padding="md"
				title="Стартовый прейскурант"
				subtitle="Отметьте нужные услуги и при необходимости поправьте цену в рублях"
				headerActions={
					<div className="flex items-center gap-2">
						<DenteBadge tone="neutral">Выбрано: {selectedServices.length}</DenteBadge>
						<DenteMoney kopecks={totalKopecks} size="sm" />
					</div>
				}
			>
				<div className="space-y-3">
					<div className="flex flex-wrap items-center gap-2">
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onSelectAllServices}
							leftIcon={<CheckSquare className="w-3.5 h-3.5 shrink-0" />}
						>
							Выбрать все
						</DenteButton>
						<DenteButton
							variant="ghost"
							size="sm"
							onClick={onDeselectAllServices}
							leftIcon={<Square className="w-3.5 h-3.5 shrink-0" />}
						>
							Снять выбор
						</DenteButton>
					</div>

					<div className="space-y-2 max-h-[300px] overflow-y-auto pr-1" role="list">
						{services.map((svc) => {
							const rubValue = Math.round(kopecksToRubles(svc.basePriceKopecks));
							return (
								<div
									key={svc.code}
									role="listitem"
									className={[
										"rounded-xl border p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 transition-colors",
										svc.selected
											? "border-[var(--line)] bg-[var(--paper)]"
											: "border-[var(--line-subtle)] bg-[var(--paper-soft)]/60 opacity-75",
									].join(" ")}
								>
									<label className="flex items-start gap-2.5 cursor-pointer min-w-0 flex-1">
										<input
											type="checkbox"
											checked={svc.selected}
											onChange={() => onToggleService(svc.code)}
											className="mt-1 w-4 h-4 accent-[var(--primary)] shrink-0"
											aria-label={`Выбрать услугу ${svc.title}`}
										/>
										<div className="min-w-0 flex-1 space-y-0.5">
											<div className="text-sm font-medium text-[var(--ink)] break-words">
												{svc.title}
											</div>
											<div className="flex flex-wrap items-center gap-2 text-xs text-[var(--ink-muted)]">
												<span>{CATEGORY_LABELS[svc.category]}</span>
												<span>·</span>
												<span>{svc.durationMinutes} мин</span>
											</div>
										</div>
									</label>

									<div className="flex items-center gap-2 shrink-0 sm:w-[175px] justify-end">
										<DenteInput
											type="number"
											min={0}
											step={50}
											aria-label={`Цена услуги ${svc.title} в рублях`}
											value={String(rubValue)}
											onChange={(e) => {
												const nextRub = Number(e.target.value);
												const safeRub = Number.isFinite(nextRub) && nextRub >= 0 ? nextRub : 0;
												onUpdateServicePriceKopecks(svc.code, rublesToKopecks(safeRub));
											}}
											containerClassName="w-[104px]"
											data-testid={`clinic-launch-price-input-${svc.code}`}
										/>
										<div className="min-w-[68px] text-right">
											<DenteMoney kopecks={svc.basePriceKopecks} size="sm" />
										</div>
									</div>
								</div>
							);
						})}
					</div>
				</div>
			</DenteCard>
		</div>
	);
};
