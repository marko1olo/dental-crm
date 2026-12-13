import React from "react";
import {
	OdontogramBaseToothShaders,
	scopeOdontogramId,
	useOdontogramIdPrefix,
	useOdontogramSharedDefs,
	useToothNumber,
} from "../../OdontogramSharedDefsContext";
import { ToothAnteriorShaders } from "../../ToothAnteriorShaders";
import { Tooth46CuspShaders } from "../../Tooth46CuspShaders";
import { Tooth46EndoShaders } from "../../Tooth46EndoShaders";
import { Tooth46CariesShaders } from "../../Tooth46CariesShaders";
import { Tooth46CrownShaders } from "../../Tooth46CrownShaders";
import { Tooth46PeriapicalShaders } from "../../Tooth46PeriapicalShaders";
import { Tooth46RestorationShaders } from "../../Tooth46RestorationShaders";
import { Tooth46PathologyShaders } from "../../Tooth46PathologyShaders";
import { TOOTH15_GEOMETRY } from "./tooth15GeometryConstants";

export interface Tooth15ShaderDefsProps {
	readonly toothNumber?: number | undefined;
}

export const Tooth15ShaderDefs: React.FC<Tooth15ShaderDefsProps> = ({ toothNumber }) => {
	const hasGlobalSharedDefs = useOdontogramSharedDefs();
	const tNum = useToothNumber(toothNumber) ?? 15;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<defs>
			<clipPath id={sid(`tooth${tNum}-crown-clip`)}><path d={TOOTH15_GEOMETRY.crownMonolithPath} /></clipPath>
			<clipPath id={sid(`tooth${tNum}-root-clip`)}><path d={TOOTH15_GEOMETRY.combinedRootsSilhouette} /></clipPath>
			<clipPath id={sid(`tooth${tNum}-palatal-clip`)}><path d={TOOTH15_GEOMETRY.palatalRootPath} /></clipPath>
			{!hasGlobalSharedDefs && (
				<>
					<OdontogramBaseToothShaders />
					<ToothAnteriorShaders />
					<Tooth46CuspShaders />
					<Tooth46EndoShaders />
					<Tooth46CariesShaders />
					<Tooth46CrownShaders />
					<Tooth46PeriapicalShaders />
					<Tooth46RestorationShaders />
					<Tooth46PathologyShaders />
				</>
			)}
		</defs>
	);
};
