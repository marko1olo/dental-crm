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
import { formatTime } from "../../../utils/dateTimeUtils";
import type {
	DoctorEarningsAppointmentItem,
	DoctorEarningsServiceItem,
} from "./types.js";

export interface ManipulationsTableViewProps {
	readonly appointments: readonly DoctorEarningsAppointmentItem[];
	readonly clinicTimezone?: string | undefined;
	readonly isSoloDoctor?: boolean | undefined;
}

interface ManipulationFlatRow {
	readonly rowKey: string;
	readonly appointment: DoctorEarningsAppointmentItem;
	readonly service: DoctorEarningsServiceItem;
}

export const ManipulationsTableView: React.FC<ManipulationsTableViewProps> = ({
	appointments,
	clinicTimezone,
	isSoloDoctor = false,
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
		() => {
			const cols: DenteVirtualColumn<ManipulationFlatRow>[] = [
				{
					key: "patient",
					header: "Время и пациент",
					render: ({ appointment: apt }) => (
						<div>
							<div className="font-semibold text-[var(--ink)]">
								{apt.patientFullName}
							</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{apt.cardNumber} · {formatTime(apt.startsAtIso, clinicTimezone)}
							</div>
						</div>
					),
				},
				{
					key: "service",
					header: "Выполненная процедура",
					render: ({ service: srv }) => (
						<div>
							<div className="font-medium text-[var(--ink)]">{srv.nameRu}</div>
							<div className="text-xs text-[var(--ink-muted)]">
								{srv.categoryRu}
							</div>
						</div>
					),
				},
				{
					key: "price",
					header: "Прайс",
					align: "right",
					render: ({ service: srv }) => (
						<DenteMoney
							kopecks={srv.priceKop ?? rublesToKopecks(srv.priceRub)}
							size="xs"
							className="font-semibold"
						/>
					),
				},
				{
					key: "ztl",
					header: "Вычет ЗТЛ",
					align: "right",
					render: ({ appointment: apt, service: srv }) => {
						const labKop = srv.labCostKop ?? rublesToKopecks(srv.labCostRub);
						const matchedLab = apt.labOrders[0] ?? null;
						if (labKop <= 0) {
							return <span className="text-[var(--ink-muted)] text-xs">—</span>;
						}
						return (
							<span
								className="dpr-badge-ztl inline-flex items-center"
								title={
									matchedLab
										? `ЗТЛ заказ: ${matchedLab.material || "Коронка"} (${matchedLab.statusRu})`
										: "Лабораторное удержание"
								}
							>
								<DenteMoney kopecks={-labKop} size="xs" emphasize="debt" />
							</span>
						);
					},
				},
			];

			if (!isSoloDoctor) {
				cols.push(
					{
						key: "rate",
						header: "Ставка",
						align: "right",
						render: ({ service: srv }) => (
							<span className="text-xs font-mono tabular-nums text-[var(--primary-text)] font-semibold">
								{srv.commissionPercent}%
							</span>
						),
					},
					{
						key: "earned",
						header: "Начислено",
						align: "right",
						render: ({ service: srv }) => (
							<DenteMoney
								kopecks={srv.earnedKop ?? rublesToKopecks(srv.earnedRub)}
								size="xs"
								showSign
								emphasize="positive"
							/>
						),
					},
				);
			}

			cols.push({
				key: "status",
				header: "Статус оплаты",
				render: ({ appointment: apt }) =>
					apt.paymentStatus === "paid" ? (
						<DenteBadge
							tone="success"
							icon={<CheckCircle2 className="w-3 h-3" />}
						>
							Оплачено
						</DenteBadge>
					) : apt.paymentStatus === "partial" ? (
						<DenteBadge tone="warning">Частично</DenteBadge>
					) : (
						<DenteBadge tone="neutral">Ожидает кассу</DenteBadge>
					),
			});

			return cols;
		},
		[clinicTimezone, isSoloDoctor],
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
						icon={<ClipboardList className="w-6 h-6" />}
						title="Выполненных манипуляций за смену нет"
						description="После завершения приёма и проведения услуг они появятся здесь."
						className="py-3 px-3 gap-1 max-md:py-2.5"
					/>
				}
				renderMobileCard={({ appointment: apt, service: srv }) => {
					const priceKop = srv.priceKop ?? rublesToKopecks(srv.priceRub);
					const labKop = srv.labCostKop ?? rublesToKopecks(srv.labCostRub);
					const earnedKop = srv.earnedKop ?? rublesToKopecks(srv.earnedRub);

					return (
						<div className="space-y-2">
							<div className="flex items-start justify-between gap-2">
								<div className="min-w-0">
									<div className="font-semibold text-xs text-[var(--ink)] truncate">
										{apt.patientFullName}
									</div>
									<div className="text-xs text-[var(--ink-muted)]">
										{apt.cardNumber} · {formatTime(apt.startsAtIso, clinicTimezone)}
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
									<div className="font-medium text-[var(--ink)] break-words whitespace-normal leading-snug">
										{srv.nameRu}{" "}
										{!isSoloDoctor ? (
											<span className="text-[var(--primary-text)] font-semibold">
												({srv.commissionPercent}%)
											</span>
										) : null}
									</div>
									<div className="text-xs text-[var(--ink-muted)]">
										{srv.categoryRu}
									</div>
								</div>
								<div className="text-right shrink-0 flex flex-col items-end">
									<DenteMoney kopecks={priceKop} size="xs" />
									{labKop > 0 ? (
										<span className="inline-flex items-center gap-1 text-xs text-[var(--ink-muted)]">
											ЗТЛ:
											<DenteMoney
												kopecks={-labKop}
												size="xs"
												emphasize="muted"
											/>
										</span>
									) : null}
								</div>
							</div>

							{!isSoloDoctor ? (
								<div className="flex items-center justify-between text-xs pt-1 border-t border-[var(--line)]">
									<span className="text-[var(--ink-muted)]">
										Начислено врачу:
									</span>
									<DenteMoney
										kopecks={earnedKop}
										size="xs"
										showSign
										emphasize="positive"
									/>
								</div>
							) : null}
						</div>
					);
				}}
			/>
		</div>
	);
};
