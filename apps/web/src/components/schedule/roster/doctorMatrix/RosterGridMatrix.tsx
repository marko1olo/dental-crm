/**
 * DENTE Dental CRM — Roster Grid Matrix (Layer 1)
 * Compliance: TK RF Article 350, Cabinet-Chair Weekly Schedule Matrix, Mandates 8e, 8d
 */

import React, { useMemo } from "react";
import { AlertTriangle, Building, Users } from "lucide-react";
import {
	DenteButton,
	DenteEmptyState,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../../ui";
import { type CabinetDefinition, SHIFT_ARCHETYPES } from "../doctorShiftRosterPresets";
import type { RosterGridMatrixProps } from "./types";

interface ChairMatrixRow {
	readonly cab: CabinetDefinition;
	readonly chair: CabinetDefinition["chairs"][number];
}

export const RosterGridMatrix: React.FC<RosterGridMatrixProps> = React.memo(
	function RosterGridMatrix({
		weekDays,
		weekStartDateIso,
		cabinets,
		shifts,
		conflicts,
		onCellClick,
	}) {
		const chairRows = useMemo<readonly ChairMatrixRow[]>(
			() => cabinets.flatMap((cab) => cab.chairs.map((chair) => ({ cab, chair }))),
			[cabinets],
		);

		const columns = useMemo<readonly DenteVirtualColumn<ChairMatrixRow>[]>(
			() => [
				{
					key: "lane",
					header: "Кабинет / Кресло",
					widthClass: "w-[220px]",
					render: ({ cab, chair }) => (
						<div className="roster-lane-header">
							<div className="text-[13px] font-semibold text-[var(--ink)]">{cab.name}</div>
							<div className="text-xs text-[var(--primary-text)] mt-0.5">{chair.name}</div>
							<div className="text-[11px] text-[var(--ink-muted)] mt-0.5">{chair.equipment}</div>
						</div>
					),
				},
				...weekDays.map<DenteVirtualColumn<ChairMatrixRow>>((day) => ({
					key: day.dateIso,
					header: `${day.dayName}, ${day.dayNumber}.${weekStartDateIso.substring(5, 7)}`,
					render: ({ cab, chair }) => {
						const cellShifts = shifts.filter(
							(s) =>
								s.chairId === chair.id &&
								s.dateIso === day.dateIso &&
								s.status !== "cancelled",
						);
						const cellConflicts = conflicts.filter(
							(c) =>
								c.dateIso === day.dateIso &&
								c.shiftIds.some((sId) => cellShifts.some((cs) => cs.id === sId)),
						);

						return (
							<div
								className="cursor-pointer space-y-1.5 min-w-[116px]"
								onClick={() =>
									onCellClick({
										dateIso: day.dateIso,
										cabinetId: cab.id,
										chairId: chair.id,
									})
								}
							>
								{cellShifts.map((shift) => {
									const arch =
										SHIFT_ARCHETYPES[shift.archetypeId] ||
										SHIFT_ARCHETYPES.morning_shift;
									const hasConflict = cellConflicts.some((c) =>
										c.shiftIds.includes(shift.id),
									);
									return (
										<div
											key={shift.id}
											className={`roster-shift-pill ${hasConflict ? "has-conflict" : ""}`}
											style={{
												backgroundColor: `${arch.color}15`,
												borderLeft: `4px solid ${arch.color}`,
												minHeight: "44px",
												cursor: "pointer",
											}}
											onClick={(e) => {
												e.stopPropagation();
												onCellClick({
													dateIso: day.dateIso,
													cabinetId: cab.id,
													chairId: chair.id,
													doctorId: shift.doctorId,
												});
											}}
											title="Выбрать смену или пресет"
										>
											<div className="roster-shift-time">
												<span style={{ color: arch.color }}>
													{shift.startTime}–{shift.endTime} ({shift.durationHours}ч)
												</span>
												{hasConflict && <AlertTriangle size={12} color="#ef4444" />}
											</div>
											<div className="roster-shift-doc" title={shift.doctorName}>
												{shift.doctorName}
											</div>
											{shift.assistantName ? (
												<div className="roster-shift-asst flex items-center gap-1">
													<Users size={11} className="shrink-0 text-[var(--primary-text)]" />
													<span>{shift.assistantName}</span>
												</div>
											) : shift.doctorRole === "surgeon" ? (
												<div
													className="flex items-center gap-1 text-[11px] text-[var(--warning-ink)]"
													title="Хирургический приём рекомендуется проводить с ассистентом"
												>
													<AlertTriangle size={11} className="shrink-0" />
													<span>Без ассистента (соло-приём)</span>
												</div>
											) : (
												<div className="flex items-center gap-1 text-[11px] text-[var(--ink-muted)] opacity-75">
													<span className="truncate">Индивидуальный приём</span>
												</div>
											)}
										</div>
									);
								})}

								<DenteButton
									variant="ghost"
									size="sm"
									fullWidth
									className="roster-cell-add-btn"
									onClick={(e) => {
										e.stopPropagation();
										onCellClick({
											dateIso: day.dateIso,
											cabinetId: cab.id,
											chairId: chair.id,
										});
									}}
									style={{ minHeight: "44px" }}
									title={`Назначить смену на ${day.dayName} (${chair.name})`}
								>
									+ Смена
								</DenteButton>
							</div>
						);
					},
				})),
			],
			[conflicts, onCellClick, shifts, weekDays, weekStartDateIso],
		);

		return (
			<DenteVirtualTable
				rows={chairRows}
				columns={columns}
				getRowKey={({ chair }) => chair.id}
				rowHeightPx={110}
				containerHeightPx={560}
				ariaLabel="Матрица смен по кабинетам и креслам"
				emptyState={
					<DenteEmptyState
						icon={<Building className="w-8 h-8" />}
						title="В клинике пока не настроены кабинеты и рабочие места"
						description="Добавьте кабинеты и кресла в настройках клиники"
					>
						<a
							href="/settings?tab=clinic"
							className="roster-btn roster-btn-secondary inline-flex items-center gap-2 min-h-[36px] no-underline"
						>
							+ Настроить кабинеты и кресла
						</a>
					</DenteEmptyState>
				}
				renderMobileCard={({ cab, chair }) => (
					<div className="space-y-2.5">
						<div>
							<div className="font-bold text-sm text-[var(--ink)]">{cab.name}</div>
							<div className="text-xs text-[var(--primary-text)]">{chair.name}</div>
							{chair.equipment ? (
								<div className="text-[11px] text-[var(--ink-muted)]">{chair.equipment}</div>
							) : null}
						</div>
						<div className="grid grid-cols-1 gap-1.5">
							{weekDays.map((day) => {
								const cellShifts = shifts.filter(
									(s) =>
										s.chairId === chair.id &&
										s.dateIso === day.dateIso &&
										s.status !== "cancelled",
								);
								return (
									<div
										key={day.dateIso}
										className="flex items-center justify-between gap-2 rounded-lg border border-[var(--line)] bg-[var(--paper-soft)] px-2.5 py-1.5 text-xs"
									>
										<span className="font-medium text-[var(--ink)] shrink-0">
											{day.dayName}, {day.dayNumber}.{weekStartDateIso.substring(5, 7)}
										</span>
										<div className="flex flex-wrap gap-1 justify-end items-center">
											{cellShifts.map((shift) => (
												<DenteButton
													key={shift.id}
													variant="secondary"
													size="sm"
													onClick={() =>
														onCellClick({
															dateIso: day.dateIso,
															cabinetId: cab.id,
															chairId: chair.id,
															doctorId: shift.doctorId,
														})
													}
												>
													{shift.startTime}–{shift.endTime} · {shift.doctorName}
												</DenteButton>
											))}
											<DenteButton
												variant="ghost"
												size="sm"
												className="roster-cell-add-btn"
												style={{ minHeight: "44px" }}
												onClick={() =>
													onCellClick({
														dateIso: day.dateIso,
														cabinetId: cab.id,
														chairId: chair.id,
													})
												}
											>
												+ Смена
											</DenteButton>
										</div>
									</div>
								);
							})}
						</div>
					</div>
				)}
			/>
		);
	},
);
