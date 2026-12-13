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
import { TOOTH12_GEOMETRY } from "./tooth12GeometryConstants";

export interface Tooth12ShaderDefsProps {
	readonly toothNumber?: number | undefined;
}

export const Tooth12ShaderDefs: React.FC<Tooth12ShaderDefsProps> = ({ toothNumber }) => {
	const hasGlobalSharedDefs = useOdontogramSharedDefs();
	const tNum = useToothNumber(toothNumber) ?? 12;
	const prefix = useOdontogramIdPrefix();
	const sid = (id: string) => scopeOdontogramId(prefix, id);
	return (
		<defs>
			<clipPath id={sid(`tooth${tNum}-crown-clip`)}><path d={TOOTH12_GEOMETRY.crownMonolithPath} /></clipPath>
			<clipPath id={sid(`tooth${tNum}-root-clip`)}><path d={TOOTH12_GEOMETRY.combinedRootsSilhouette} /></clipPath>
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
