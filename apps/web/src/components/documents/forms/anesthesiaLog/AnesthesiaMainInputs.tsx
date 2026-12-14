import React from "react";
import { DenteButton, DenteInput } from "../../../ui/index.js";
import { useDocumentStore } from "../../../../store/documentStore";
import { useShallow } from "zustand/react/shallow";

export const AnesthesiaMainInputs: React.FC<{ zoneOfferedFromVisit?: string }> = React.memo(
	function AnesthesiaMainInputs({ zoneOfferedFromVisit }) {
		const {
			anesthesiaMethod, setAnesthesiaMethod,
			anesthesiaAnesthetic, setAnesthesiaAnesthetic,
			anesthesiaVasoconstrictor, setAnesthesiaVasoconstrictor,
			anesthesiaZone, setAnesthesiaZone,
		} = useDocumentStore(useShallow((s) => ({ anesthesiaMethod: s.anesthesiaMethod, setAnesthesiaMethod: s.setAnesthesiaMethod, anesthesiaAnesthetic: s.anesthesiaAnesthetic, setAnesthesiaAnesthetic: s.setAnesthesiaAnesthetic, anesthesiaVasoconstrictor: s.anesthesiaVasoconstrictor, setAnesthesiaVasoconstrictor: s.setAnesthesiaVasoconstrictor, anesthesiaZone: s.anesthesiaZone, setAnesthesiaZone: s.setAnesthesiaZone })));

		return (
			<>
				<DenteInput
					label="Метод"
					value={anesthesiaMethod}
					onChange={(e) => setAnesthesiaMethod(e.target.value)}
					placeholder="например: инфильтрационная"
				/>
				<DenteInput
					label="Препарат"
					value={anesthesiaAnesthetic}
					onChange={(e) => setAnesthesiaAnesthetic(e.target.value)}
					placeholder="например: артикаин 4%"
				/>
				<DenteInput
					label="Вазоконстриктор"
					value={anesthesiaVasoconstrictor}
					onChange={(e) => setAnesthesiaVasoconstrictor(e.target.value)}
					placeholder="например: 1:100000 или «без вазоконстриктора»"
				/>
				<div className="flex flex-col gap-1.5 min-w-0">
					<DenteInput
						label="Зона"
						value={anesthesiaZone}
						onChange={(e) => setAnesthesiaZone(e.target.value)}
						placeholder="например: 46 или нижняя челюсть справа"
					/>
					{zoneOfferedFromVisit ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="document-anamnesis-quick self-start"
							onClick={() => setAnesthesiaZone(zoneOfferedFromVisit)}
						>
							Подставить зону приёма: {zoneOfferedFromVisit}
						</DenteButton>
					) : null}
				</div>
			</>
		);
	},
);
