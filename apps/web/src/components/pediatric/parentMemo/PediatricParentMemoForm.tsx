import React from "react";
import type { FranklRating } from "@dental/shared";
import { DenteCheckbox } from "../../ui/DenteCheckbox";
import { DenteTextarea } from "../../ui/DenteTextarea";
import { PediatricParentMemoFranklSelect } from "./PediatricParentMemoFranklSelect";

interface PediatricParentMemoFormProps {
	readonly frankl: FranklRating;
	readonly setFrankl: (f: FranklRating) => void;
	readonly hasAnesthesia: boolean;
	readonly setHasAnesthesia: (v: boolean) => void;
	readonly hasPulpotomy: boolean;
	readonly setHasPulpotomy: (v: boolean) => void;
	readonly pulpotomyTooth: number | undefined;
	readonly setPulpotomyTooth: (t: number | undefined) => void;
	readonly hasFissureSealing: boolean;
	readonly setHasFissureSealing: (v: boolean) => void;
	readonly fissureTeeth: string;
	readonly setFissureTeeth: (s: string) => void;
	readonly hasSilvering: boolean;
	readonly setHasSilvering: (v: boolean) => void;
	readonly silveringTeeth: string;
	readonly setSilveringTeeth: (s: string) => void;
	readonly hasTrauma?: boolean | undefined;
	readonly setHasTrauma?: ((v: boolean) => void) | undefined;
	readonly hasSpaceMaintainer?: boolean | undefined;
	readonly setHasSpaceMaintainer?: ((v: boolean) => void) | undefined;
	readonly customNotes: string;
	readonly setCustomNotes: (s: string) => void;
}

export const PediatricParentMemoForm: React.FC<PediatricParentMemoFormProps> = ({
	frankl,
	setFrankl,
	hasAnesthesia,
	setHasAnesthesia,
	hasPulpotomy,
	setHasPulpotomy,
	pulpotomyTooth,
	setPulpotomyTooth,
	hasFissureSealing,
	setHasFissureSealing,
	fissureTeeth,
	setFissureTeeth,
	hasSilvering,
	setHasSilvering,
	silveringTeeth,
	setSilveringTeeth,
	hasTrauma = false,
	setHasTrauma,
	hasSpaceMaintainer = false,
	setHasSpaceMaintainer,
	customNotes,
	setCustomNotes,
}) => {
	return (
		<div className="space-y-3">
			<PediatricParentMemoFranklSelect frankl={frankl} setFrankl={setFrankl} />

			<div className="rounded-xl border border-[var(--line)] bg-[var(--paper-soft)] p-3 space-y-2">
				<DenteCheckbox
					label="Проводилась местная анестезия (памятка по защите онемевшей губы)"
					checked={hasAnesthesia}
					onChange={(e) => setHasAnesthesia(e.target.checked)}
					data-testid="memo-checkbox-anesthesia"
				/>
				<DenteCheckbox
					label={pulpotomyTooth !== undefined ? `Пульпотомия / Лечение пульпита (зуб ${pulpotomyTooth})` : "Пульпотомия / Лечение пульпита"}
					checked={hasPulpotomy}
					onChange={(e) => setHasPulpotomy(e.target.checked)}
					data-testid="memo-checkbox-pulpotomy"
				/>
				<DenteCheckbox
					label={`Герметизация фиссур (${fissureTeeth})`}
					checked={hasFissureSealing}
					onChange={(e) => setHasFissureSealing(e.target.checked)}
					data-testid="memo-checkbox-fissure"
				/>
				<DenteCheckbox
					label={`Серебрение / Фторирование (${silveringTeeth})`}
					checked={hasSilvering}
					onChange={(e) => setHasSilvering(e.target.checked)}
					data-testid="memo-checkbox-silvering"
				/>
				<DenteCheckbox
					label="Острая травма зубов IADT (щадящая диета 14 дней, гигиена, календарь явок)"
					checked={hasTrauma}
					onChange={(e) => setHasTrauma?.(e.target.checked)}
					data-testid="memo-checkbox-trauma"
				/>
				<DenteCheckbox
					label="Удерживатель места / кольцо-петля (запрет липких сладостей, контроль фиксации)"
					checked={hasSpaceMaintainer}
					onChange={(e) => setHasSpaceMaintainer?.(e.target.checked)}
					data-testid="memo-checkbox-space-maintainer"
				/>
			</div>

			<div>
				<label htmlFor="memo-custom-notes" className="block text-[11px] font-medium text-[var(--ink-muted)] mb-1">
					Дополнительные врачебные рекомендации:
				</label>
				<DenteTextarea
					id="memo-custom-notes"
					rows={2}
					value={customNotes}
					onChange={(e) => setCustomNotes(e.target.value)}
					style={{ resize: "none" }}
					placeholder="Индивидуальные назначения врача (диета, гигиена, запись на осмотр)..."
				/>
			</div>
		</div>
	);
};
