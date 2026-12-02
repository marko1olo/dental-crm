import React from "react";
import { DenteButton } from "../../../ui/index.js";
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
				<label>
					Метод
					<input
						value={anesthesiaMethod}
						onChange={(e) => setAnesthesiaMethod(e.target.value)}
						placeholder="например: инфильтрационная"
					/>
				</label>
				<label>
					Препарат
					<input
						value={anesthesiaAnesthetic}
						onChange={(e) => setAnesthesiaAnesthetic(e.target.value)}
						placeholder="например: артикаин 4%"
					/>
				</label>
				<label>
					Вазоконстриктор
					<input
						value={anesthesiaVasoconstrictor}
						onChange={(e) => setAnesthesiaVasoconstrictor(e.target.value)}
						placeholder="например: 1:100000 или «без вазоконстриктора»"
					/>
				</label>
				<label>
					Зона
					<input
						value={anesthesiaZone}
						onChange={(e) => setAnesthesiaZone(e.target.value)}
						placeholder="например: 46 или нижняя челюсть справа"
					/>
					{zoneOfferedFromVisit ? (
						<DenteButton
							type="button"
							variant="secondary"
							size="sm"
							className="document-anamnesis-quick"
							onClick={() => setAnesthesiaZone(zoneOfferedFromVisit)}
						>
							Подставить зону приёма: {zoneOfferedFromVisit}
						</DenteButton>
					) : null}
				</label>
			</>
		);
	},
);
