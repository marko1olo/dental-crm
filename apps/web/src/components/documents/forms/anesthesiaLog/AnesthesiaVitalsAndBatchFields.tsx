import React from "react";
import { DenteInput } from "../../../ui/index.js";
import { isDemoShowcaseMode } from "../../../../lib/demoMode";

export const AnesthesiaVitalsAndBatchFields: React.FC = React.memo(
	function AnesthesiaVitalsAndBatchFields() {
		return (
			<>
				<div className="document-payload-row">
					<DenteInput
						label="Серия / Партия карпулы"
						placeholder="напр. ART-2026 / 84019"
						defaultValue={isDemoShowcaseMode() ? "ART-2026 / 84019" : undefined}
					/>
					<DenteInput
						label="Срок годности (ГГГГ-ММ)"
						placeholder="напр. 2027-06"
						defaultValue={isDemoShowcaseMode() ? "2027-06" : undefined}
					/>
				</div>
				<div className="document-payload-row">
					<DenteInput
						label="АД (мм рт. ст.) / ЧСС (уд/мин)"
						placeholder="напр. 120/80 мм рт. ст., 72 уд/мин"
						defaultValue={isDemoShowcaseMode() ? "120/80 мм рт. ст., 72 уд/мин" : undefined}
					/>
					<DenteInput
						label="Медсестра / Ассистент"
						placeholder="ФИО ассистента"
						defaultValue={isDemoShowcaseMode() ? "Смирнова А. В." : undefined}
					/>
				</div>
			</>
		);
	},
);
