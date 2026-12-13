/**
 * DoctorPopoverDailyShifts.tsx — Daily single-shift buttons inside chair popover.
 */

import React from "react";
import { Building2, Moon, Sun } from "lucide-react";
import { DenteButton } from "../../../ui";
import type { ShiftPresetType } from "./chairDoctorPopoverTypes";

interface DoctorPopoverDailyShiftsProps {
	chair: { id: string; name: string };
	targetDocId: string;
	onAssign: (chairId: string, docId: string, preset: ShiftPresetType) => void;
	onClose: () => void;
}

export function DoctorPopoverDailyShifts({
	chair,
	targetDocId,
	onAssign,
	onClose,
}: DoctorPopoverDailyShiftsProps) {
	const handleSelect = (preset: ShiftPresetType) => {
		if (targetDocId) {
			onAssign(chair.id, targetDocId, preset);
		}
		onClose();
	};

	return (
		<>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => handleSelect("morning")}
				title="Утро 08:00–14:00"
				aria-label={`Назначить утреннюю смену 08:00–14:00 на кресло ${chair.name}`}
				data-testid={`chair-popover-shift-morning-${chair.id}`}
				leftIcon={<Sun />}
				className="justify-start"
			>
				Утро 08:00–14:00
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => handleSelect("morning_9")}
				title="1 смена: 09:00–15:00"
				aria-label={`Назначить 1 смену 09:00–15:00 на кресло ${chair.name}`}
				data-testid={`chair-popover-shift-morning-9-${chair.id}`}
				leftIcon={<Sun />}
				className="justify-start"
			>
				1 см. 09:00–15:00
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => handleSelect("evening")}
				title="Вечер 14:00–20:00"
				aria-label={`Назначить вечернюю смену 14:00–20:00 на кресло ${chair.name}`}
				data-testid={`chair-popover-shift-evening-${chair.id}`}
				leftIcon={<Moon />}
				className="justify-start"
			>
				Вечер 14:00–20:00
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => handleSelect("evening_15")}
				title="2 смена: 15:00–21:00"
				aria-label={`Назначить смену 15:00–21:00 на кресло ${chair.name}`}
				data-testid={`chair-popover-shift-evening-15-${chair.id}`}
				leftIcon={<Moon />}
				className="justify-start"
			>
				2 см. 15:00–21:00
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => handleSelect("full")}
				title="Весь день 08:00–20:00"
				aria-label={`Назначить смену на весь день 08:00–20:00 на кресло ${chair.name}`}
				data-testid={`chair-popover-shift-full-${chair.id}`}
				leftIcon={<Building2 />}
				className="justify-start"
			>
				Весь день 08:00–20:00
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={() => handleSelect("full_9_21")}
				title="Весь день 09:00–21:00"
				aria-label={`Назначить смену на весь день 09:00–21:00 на кресло ${chair.name}`}
				data-testid={`chair-popover-shift-full-9-21-${chair.id}`}
				leftIcon={<Building2 />}
				className="justify-start"
			>
				Весь день 09:00–21:00
			</DenteButton>
		</>
	);
}
