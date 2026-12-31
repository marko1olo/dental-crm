/**
 * RadiologyPatientResultsList.tsx — Layer 4: Список визитов и найденных снимков визиографа
 * Хронологическая группировка исследований пациента с номерами зубов и предпросмотром.
 */

import React from "react";
import { Layers, User } from "lucide-react";
import { resolveValidIanaTimeZone, todayDateKeyInTimeZone } from "@dental/shared";
import { useEffectiveClinicTimezone } from "../../../lib/effectiveClinicTimezone";
import { pluralizeRu } from "../../../lib/russianPlural";
import type { ClinicalVisiographyVisit } from "./types";
import { DenteButton } from "../../ui";

export interface RadiologyPatientResultsListProps {
	readonly filteredVisits: readonly ClinicalVisiographyVisit[];
	readonly onSelectVisit: (visit: ClinicalVisiographyVisit) => void;
	readonly onShowAll: () => void;
	readonly clinicTimezone?: string | null | undefined;
	readonly todayDateKey?: string | undefined;
	readonly referenceDate?: Date | undefined;
}

export const RadiologyPatientResultsList: React.FC<RadiologyPatientResultsListProps> = ({
	filteredVisits,
	onSelectVisit,
	onShowAll,
	clinicTimezone,
	todayDateKey,
	referenceDate,
}) => {
	const effectiveClinicTimezone = useEffectiveClinicTimezone(clinicTimezone);
	const resolvedTodayKey =
		todayDateKey && todayDateKey.trim().length > 0
			? todayDateKey.trim()
			: todayDateKeyInTimeZone(resolveValidIanaTimeZone(effectiveClinicTimezone), referenceDate);
	return (
		<div className="flex flex-col gap-2">
			<div className="flex items-center justify-between gap-2 flex-wrap">
				<span className="text-xs font-bold text-[var(--ink-2)] flex items-center gap-1.5">
					<Layers className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
					Визиты и приёмы со снимками ({filteredVisits.length})
				</span>
				<span className="text-[11px] text-[var(--ink-muted)]">
					Нажмите на визит, чтобы отфильтровать снимки
				</span>
			</div>

			{filteredVisits.length === 0 ? (
				<div className="flex flex-col items-center justify-center p-6 bg-[var(--paper-soft)] border border-[var(--line)] rounded-xl text-center">
					<Layers className="w-8 h-8 text-[var(--ink-muted)] mb-2 stroke-1 shrink-0" />
					<p className="text-xs font-bold text-[var(--ink)]">
						Снимков за выбранный период не найдено
					</p>
					<p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
						Попробуйте выбрать «Все снимки» или изменить строку поиска
					</p>
					<DenteButton
						variant="secondary"
						size="sm"
						onClick={onShowAll}
						className="mt-3 px-3 font-bold max-md:min-h-[44px]"
					>
						Показать все снимки пациента
					</DenteButton>
				</div>
			) : (
				<div className="flex flex-col gap-2" data-testid="radiology-visits-list">
					{filteredVisits.map((visit) => {
						const isToday = visit.dateStr.length > 0 && visit.dateStr === resolvedTodayKey;
						return (
							<div
								key={visit.id}
								onClick={() => onSelectVisit(visit)}
								data-is-today={isToday ? "true" : "false"}
								className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 p-3 rounded-xl border transition-all cursor-pointer ${
									isToday
										? "bg-[var(--ok-bg)] border-[var(--ok-fg)] shadow-xs"
										: "bg-[var(--paper-soft)] border-[var(--line)] hover:border-[var(--line-strong)]"
								}`}
								data-testid={`visit-item-${visit.id}`}
							>
								<div className="flex items-start sm:items-center gap-3 min-w-0">
									{/* Дата и статус приёма */}
									<div className="flex flex-col items-start shrink-0">
										<div className="flex items-center gap-1.5">
											<span className="text-xs font-extrabold font-mono text-[var(--ink)]">
												{visit.displayDate}
											</span>
											<span
												className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md ${
													isToday
														? "bg-[var(--paper)] text-[var(--ok-fg)] border border-[var(--ok-fg)]"
														: "bg-[var(--paper)] text-[var(--ink-muted)] border border-[var(--line)]"
												}`}
											>
												{visit.relativeLabel}
											</span>
										</div>
										<span className="text-[10px] text-[var(--ink-muted)] mt-0.5 flex items-center gap-1">
											<User className="w-3 h-3 text-current shrink-0" />
											{visit.doctorName} • {visit.specialty}
										</span>
									</div>

									{/* Зубы и клиническая заметка */}
									<div className="flex flex-col min-w-0">
										<div className="flex items-center gap-1.5 flex-wrap">
											<span className="text-[10px] font-semibold text-[var(--ink-muted)]">
												Зубы:
											</span>
											{visit.teeth.map((t) => (
												<span
													key={t}
													className="px-1.5 py-0.5 text-[10px] font-bold font-mono rounded bg-[var(--info-bg)] text-[var(--info-fg)] border border-[var(--info-fg)]"
												>
													{t}
												</span>
											))}
										</div>
										<span className="text-[11px] text-[var(--ink-2)] truncate mt-0.5" title={visit.clinicalNote}>
											{visit.clinicalNote}
										</span>
									</div>
								</div>

								{/* Количество снимков и кнопка действия */}
								<div className="flex items-center justify-between sm:justify-end gap-2 shrink-0 border-t sm:border-t-0 pt-2 sm:pt-0 border-[var(--line)]">
									<span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-[var(--teal-soft)] text-[var(--primary-text)] border border-[var(--teal-border)]">
										{visit.shotCount} {pluralizeRu(visit.shotCount, "RVG снимок", "RVG снимка", "RVG снимков")}
									</span>
									<DenteButton
										variant="secondary"
										size="sm"
										className="h-7 min-h-0 max-md:h-11 max-md:min-h-[44px] px-3 text-[11px] font-bold"
									>
										Выбрать
									</DenteButton>
								</div>
							</div>
						);
					})}
				</div>
			)}
		</div>
	);
};
