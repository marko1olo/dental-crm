/**
 * ManipulationsTableView.tsx — Детальная таблица выполненных манипуляций (DenteVirtualTable + mobile card).
 */

import React, { useMemo } from "react";
import { CheckCircle2, ClipboardList } from "lucide-react";
import { rublesToKopecks } from "@dental/shared";
import {
	DenteBadge,
	DenteEmptyState,
	DenteMoney,
	DenteVirtualTable,
	type DenteVirtualColumn,
} from "../../ui";
import type {
	DoctorEarningsAppointmentItem,
	DoctorEarningsServiceItem,
} from "./types.js";

export interface ManipulationsTableViewProps {
	readonly appointments: readonly DoctorEarningsAppointmentItem[];
}

interface ManipulationFlatRow {
	readonly rowKey: string;
	readonly appointment: DoctorEarningsAppointmentItem;
	readonly service: DoctorEarningsServiceItem;
}

export const ManipulationsTableView: React.FC<ManipulationsTableViewProps> = ({
	appointments,
}) => {
	const flatRows = useMemo<readonly ManipulationFlatRow[]>(
		() =>
			appointments.flatMap((apt) =>
				apt.services.map((srv, srvIdx) => ({
					rowKey: `${apt.appointmentId}-${srv.id}-${srvIdx}`,
					appointment: apt,
					service: srv,
				})),
			),
		[appointments],
	);

	const columns = useMemo<readonly DenteVirtualColumn<ManipulationFlatRow>[]>(
		() => [
			{
				key: "patient",
				header: "Время и пациент",
				render: ({ appointment: apt }) => (
					<div>
						<div className="font-bold text-[var(--ink)]">{apt.patientFullName}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">
							{apt.cardNumber} • {apt.startsAtIso.split("T")[1]?.slice(0, 5) || "09:00"}
						</div>
					</div>
				),
			},
			{
				key: "service",
				header: "Выполненная процедура",
				render: ({ service: srv }) => (
					<div>
						<div className="font-semibold text-[var(--ink)]">{srv.nameRu}</div>
						<div className="text-[11px] text-[var(--ink-muted)]">{srv.categoryRu}</div>
					</div>
				),
			},
			{
				key: "price",
				header: "Прайс",
				align: "right",
				render: ({ service: srv }) => (
					<DenteMoney kopecks={rublesToKopecks(srv.priceRub)} size="xs" className="font-semibold" />
				),
			},
			{
				key: "ztl",
				header: "Вычет ЗТЛ",
				align: "right",
				render: ({ appointment: apt, service: srv }) => {
					const matchedLab = apt.labOrders[0] ?? null;
					if (srv.labCostRub <= 0) {
						return <span className="text-[var(--ink-muted)] text-xs">—</span>;
					}
					return (
						<span
							className="dpr-badge-ztl inline-flex items-center gap-0.5"
							title={
								matchedLab
									? `ЗТЛ заказ: ${matchedLab.material || "Коронка"} (${matchedLab.statusRu})`
									: "Лабораторное удержание"
							}
						>
							<span>−</span>
							<DenteMoney kopecks={rublesToKopecks(srv.labCostRub)} size="xs" />
						</span>
					);
				},
			},
			{
				key: "rate",
				header: "Ставка",
				align: "right",
				render: ({ service: srv }) => (
					<span className="text-xs font-mono tabular-nums text-[var(--primary)] font-semibold">
						{srv.commissionPercent}%
					</span>
				),
			},
			{
				key: "earned",
				header: "Начислено",
				align: "right",
				render: ({ service: srv }) => (
					<span className="inline-flex items-center gap-0.5 text-[var(--primary)] font-bold">
						<span>+</span>
						<DenteMoney
							kopecks={rublesToKopecks(srv.earnedRub)}
							size="xs"
							emphasize="positive"
							className="text-[var(--primary)]"
						/>
					</span>
				),
			},
			{
				key: "status",
				header: "Статус оплаты",
				render: ({ appointment: apt }) =>
					apt.paymentStatus === "paid" ? (
						<DenteBadge tone="success" icon={<CheckCircle2 className="w-3 h-3" />}>
							Оплачено
						</DenteBadge>
					) : apt.paymentStatus === "partial" ? (
						<DenteBadge tone="warning">Частично</DenteBadge>
					) : (
						<DenteBadge tone="neutral">Ожидает кассу</DenteBadge>
					),
			},
		],
		[],
	);

	return (
		<div data-testid="dpr-manipulations-table">
			<DenteVirtualTable
				rows={flatRows}
				columns={columns}
				getRowKey={(row) => row.rowKey}
				rowHeightPx={56}
				containerHeightPx={420}
				ariaLabel="Выполненные манипуляции врача"
				emptyState={
					<DenteEmptyState
						icon={<ClipboardList className="w-8 h-8" />}
						title="Выполненных манипуляций за смену нет"
						description="После завершения приёма и проведения услуг они появятся здесь."
					/>
				}
				renderMobileCard={({ appointment: apt, service: srv }) => (
					<div className="space-y-2">
						<div className="flex items-start justify-between gap-2">
							<div className="min-w-0">
								<div className="font-bold text-xs text-[var(--ink)] truncate">
									{apt.patientFullName}
								</div>
								<div className="text-[11px] text-[var(--ink-muted)]">
									{apt.cardNumber} • {apt.startsAtIso.split("T")[1]?.slice(0, 5) || "09:00"}
								</div>
							</div>
							<DenteBadge
								tone={
									apt.paymentStatus === "paid"
										? "success"
										: apt.paymentStatus === "partial"
											? "warning"
											: "neutral"
								}
							>
								{apt.paymentStatus === "paid"
									? "Оплачено"
									: apt.paymentStatus === "partial"
										? "Частично"
										: "Ожидает кассу"}
							</DenteBadge>
						</div>

						<div className="flex items-start justify-between gap-2 text-xs pt-1 border-t border-[var(--line)]">
							<div className="min-w-0">
								<div className="font-medium text-[var(--ink)] truncate">
									{srv.nameRu}{" "}
									<span className="text-[var(--primary)] font-semibold">
										({srv.commissionPercent}%)
									</span>
								</div>
								<div className="text-[11px] text-[var(--ink-muted)]">{srv.categoryRu}</div>
							</div>
							<div className="text-right shrink-0">
								<DenteMoney kopecks={rublesToKopecks(srv.priceRub)} size="xs" />
								{srv.labCostRub > 0 && (
									<div className="text-[11px] text-[var(--ink-muted)]">
										ЗТЛ: −{srv.labCostRub.toLocaleString("ru-RU")} ₽
									</div>
								)}
							</div>
						</div>

						<div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--line-subtle)]">
							<span className="text-[var(--ink-muted)]">Начислено врачу:</span>
							<span className="inline-flex items-center gap-0.5 font-bold text-[var(--primary)]">
								<span>+</span>
								<DenteMoney
									kopecks={rublesToKopecks(srv.earnedRub)}
									size="xs"
									emphasize="positive"
									className="text-[var(--primary)]"
								/>
							</span>
						</div>
					</div>
				)}
			/>
		</div>
	);
};
