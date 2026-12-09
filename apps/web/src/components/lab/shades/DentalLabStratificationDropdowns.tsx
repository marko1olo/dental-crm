import React from "react";
import { DenteSelect } from "../../ui/index.js";
import { VITA_CLASSICAL_SHADES } from "../labMath";

export function DentalLabStratificationDropdowns({
	shadeCervical,
	setShadeCervical,
	shadeBody,
	setShadeBody,
	shadeIncisal,
	setShadeIncisal,
}: {
	readonly shadeCervical: string;
	readonly setShadeCervical: (s: string) => void;
	readonly shadeBody: string;
	readonly setShadeBody: (s: string) => void;
	readonly shadeIncisal: string;
	readonly setShadeIncisal: (s: string) => void;
}) {
	const shadeOptions = VITA_CLASSICAL_SHADES.map((s) => ({
		value: s,
		label: `VITA ${s}`,
	}));

	return (
		<div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
			<DenteSelect
				id="shade-cervical-select"
				label="1. Пришейка"
				value={shadeCervical}
				onChange={setShadeCervical}
				options={shadeOptions}
			/>
			<DenteSelect
				id="shade-body-select"
				label="2. Тело зуба"
				value={shadeBody}
				onChange={setShadeBody}
				options={shadeOptions}
			/>
			<DenteSelect
				id="shade-incisal-select"
				label="3. Режущий край"
				value={shadeIncisal}
				onChange={setShadeIncisal}
				options={shadeOptions}
			/>
		</div>
	);
}
