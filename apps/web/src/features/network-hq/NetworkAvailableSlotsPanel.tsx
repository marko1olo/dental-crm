/**
 * NetworkAvailableSlotsPanel.tsx — Поиск свободного окна по всей сети филиалов.
 *
 * Строго 0px в solo_doctor или при <= 1 филиале.
 * Позволяет колл-центру или администратору подобрать свободное время у врача нужной
 * специальности сразу по всем филиалам и подставить окно в запись.
 */

import React, { useMemo, useState } from "react";
import { Building2, CalendarClock, Search } from "lucide-react";
import {
	DenteBadge,
	DenteButton,
	DenteCard,
	DenteSelect,
	DenteSkeleton,
	type DenteSelectOption,
} from "../../components/ui/index.js";
import type { NetworkAvailableSlot } from "./networkHqSchemas.js";
import {
	useActiveBranchContext,
	useNetworkAvailableSlotsQuery,
} from "./useNetworkHqApi.js";

const SPECIALTY_OPTIONS: readonly DenteSelectOption[] = [
	{ value: "", label: "Все специальности" },
	{ value: "therapist", label: "Терапевт" },
	{ value: "orthopedist", label: "Ортопед" },
	{ value: "surgeon", label: "Хирург / Имплантолог" },
	{ value: "orthodontist", label: "Ортодонт" },
	{ value: "hygienist", label: "Гигиенист" },
	{ value: "pediatric", label: "Детский стоматолог" },
];

export interface NetworkAvailableSlotsPanelProps {
	readonly durationMinutes: number;
	readonly onSelectNetworkSlot: (slot: NetworkAvailableSlot) => void;
}

export const NetworkAvailableSlotsPanel: React.FC<
	NetworkAvailableSlotsPanelProps
> = ({ durationMinutes, onSelectNetworkSlot }) => {
	const { isSoloDoctor, isMultiBranch, branches, selectActiveClinic } =
		useActiveBranchContext();
	const [isExpanded, setIsExpanded] = useState(false);
	const [specialty, setSpecialty] = useState("");
	const [selectedClinicId, setSelectedClinicId] = useState("");

	const dateBounds = useMemo(() => {
		const now = new Date();
		const from = now.toISOString();
		const toDate = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
		return { from, to: toDate.toISOString() };
	}, []);

	const canRender = !isSoloDoctor && isMultiBranch;

	const slotsQuery = useNetworkAvailableSlotsQuery({
		specialty: specialty || undefined,
		clinicIds: selectedClinicId ? [selectedClinicId] : undefined,
		from: dateBounds.from,
		to: dateBounds.to,
		durationMinutes,
		enabled: canRender && isExpanded,
	});

	if (!canRender) {
		return null;
	}

	const branchOptions: DenteSelectOption[] = [
		{ value: "", label: "Все филиалы сети" },
		...branches.map((b) => ({ value: b.id, label: b.name })),
	];

	const slots = slotsQuery.data?.slots ?? [];

	return (
		<div className="space-y-2" data-testid="network-available-slots-panel">
			<div className="flex items-center justify-end">
				<DenteButton
					type="button"
					variant="ghost"
					size="sm"
					onClick={() => setIsExpanded((prev) => !prev)}
					leftIcon={<Search className="w-3.5 h-3.5" />}
					data-testid="btn-toggle-network-slots"
				>
					{isExpanded ? "Скрыть окна по сети" : "Свободное окно по сети"}
				</DenteButton>
			</div>

			{isExpanded && (
				<DenteCard className="p-3 space-y-3 bg-[var(--paper-soft)]">
					<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
						<DenteSelect
							label="Специальность врача"
							options={SPECIALTY_OPTIONS}
							value={specialty}
							onChange={setSpecialty}
						/>
						<DenteSelect
							label="Филиал"
							options={branchOptions}
							value={selectedClinicId}
							onChange={setSelectedClinicId}
						/>
					</div>

					{slotsQuery.isLoading ? (
						<DenteSkeleton variant="card" />
					) : slotsQuery.isError ? (
						<div className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-[var(--danger-soft)] text-xs text-[var(--danger)]">
							<span>{slotsQuery.error?.message || "Ошибка подбора окон"}</span>
							<DenteButton
								type="button"
								variant="secondary"
								size="sm"
								onClick={() => void slotsQuery.refetch()}
							>
								Повторить
							</DenteButton>
						</div>
					) : slots.length === 0 ? (
						<div className="text-xs text-[var(--ink-muted)] py-2 text-center">
							Свободных окон на ближайшие 7 дней по заданным параметрам не найдено
						</div>
					) : (
						<div className="space-y-1.5 max-h-52 overflow-y-auto pr-1">
							{slots.slice(0, 12).map((slot) => (
								<DenteButton
									key={`${slot.clinicId}-${slot.doctorId}-${slot.startsAt}`}
									type="button"
									variant="secondary"
									size="sm"
									fullWidth
									className="h-auto min-h-[40px] max-md:min-h-[44px] py-1.5 px-2.5 justify-between text-left"
									onClick={() => {
										selectActiveClinic(slot.clinicId);
										onSelectNetworkSlot(slot);
										setIsExpanded(false);
									}}
									data-testid={`network-slot-item-${slot.clinicId}`}
								>
									<div className="flex items-center justify-between gap-2 w-full min-w-0">
										<div className="min-w-0">
											<div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink)] truncate">
												<Building2 className="w-3.5 h-3.5 text-[var(--primary-text)] shrink-0" />
												<span className="truncate">{slot.clinicName}</span>
												<span className="text-[var(--ink-muted)]">· {slot.doctorName}</span>
											</div>
											<div className="text-xs text-[var(--ink-muted)] truncate">
												{slot.localDate} в {slot.localTime}
												{slot.chairName ? ` · ${slot.chairName}` : ""}
											</div>
										</div>
										<DenteBadge tone="neutral">
											<CalendarClock className="w-3 h-3 mr-1 inline" />
											{slot.localTime}
										</DenteBadge>
									</div>
								</DenteButton>
							))}
						</div>
					)}
				</DenteCard>
			)}
		</div>
	);
};
