import type { PlannedImplant3D } from "@dental/shared/radiology";
import type { Point3D } from "./cbctMprMath";
import {
	buildDentalArchCurve,
	type DentalArchAnchor,
	type DentalArchCurve,
} from "./dentalCurveEngine";
import type {
	CtPlanningMarkup,
	StoredImplant,
	WorldPoint3,
} from "../dicom/ctPlanning/types";

export function buildCtPlanningMarkupFromStudioState(params: {
	readonly archCurve: DentalArchCurve;
	readonly nervePoints: readonly Point3D[];
	readonly plannedImplants: readonly PlannedImplant3D[];
	readonly displayMeanHU: number | null;
	readonly displayBoneClass: string;
	readonly displayNerveClearanceMm: number | null;
}): CtPlanningMarkup {
	const planeZ = params.archCurve.planeZMm ?? params.archCurve.centerZMm ?? 0;
	const splinePoints: WorldPoint3[] = params.archCurve.anchors
		.filter((a) => Number.isFinite(a.positionMm.x) && Number.isFinite(a.positionMm.y))
		.map((a) => ({
			x: Number(a.positionMm.x.toFixed(3)),
			y: Number(a.positionMm.y.toFixed(3)),
			z: Number((a.zMm ?? planeZ).toFixed(3)),
		}));

	const nervePoints: WorldPoint3[] = params.nervePoints
		.filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z))
		.map((p) => ({
			x: Number(p.x.toFixed(3)),
			y: Number(p.y.toFixed(3)),
			z: Number(p.z.toFixed(3)),
		}));

	const implants: StoredImplant[] = params.plannedImplants.map((imp) => {
		const [px, py, pz] = imp.platformWorldMm;
		const [ax, ay, az] = imp.axisUnit3D;
		const endWorld: [number, number, number] = [
			Number((px + ax * imp.lengthMm).toFixed(3)),
			Number((py + ay * imp.lengthMm).toFixed(3)),
			Number((pz + az * imp.lengthMm).toFixed(3)),
		];
		return {
			id: imp.id,
			fdiCode: String(imp.toothFdi),
			diameter: imp.diameterMm,
			length: imp.lengthMm,
			startWorld: [Number(px.toFixed(3)), Number(py.toFixed(3)), Number(pz.toFixed(3))],
			endWorld,
			boneDensity: {
				averageHU: params.displayMeanHU ?? 0,
				classification: params.displayBoneClass === "—" ? "" : params.displayBoneClass,
			},
			distanceToNerve: params.displayNerveClearanceMm,
			systemId: imp.specId,
		};
	});

	return { splinePoints, nervePoints, implants };
}

export function restoreDentalArchFromWorldPoints(
	splinePoints: readonly WorldPoint3[],
	jawType: "mandible" | "maxilla",
	fallbackAnchors: readonly DentalArchAnchor[],
): DentalArchCurve | null {
	if (splinePoints.length < 2) return null;
	const restoredAnchors: DentalArchAnchor[] = splinePoints.map((pt, idx) => {
		const template = fallbackAnchors[idx];
		const isRight = pt.x <= 0;
		return {
			id: template?.id ?? `restored-anchor-${idx + 1}`,
			toothFdi: template?.toothFdi ?? String(idx + 1),
			labelRu: template?.labelRu ?? `Точка ${idx + 1}`,
			positionMm: { x: pt.x, y: pt.y },
			isQuadrantRight: template?.isQuadrantRight ?? isRight,
			zMm: pt.z,
		};
	});
	const curve = buildDentalArchCurve(restoredAnchors, jawType);
	const avgZ = splinePoints.reduce((acc, p) => acc + p.z, 0) / splinePoints.length;
	return {
		...curve,
		planeZMm: Number(avgZ.toFixed(3)),
		centerZMm: Number(avgZ.toFixed(3)),
	};
}

export function restorePlannedImplantsFromStored(
	implants: readonly StoredImplant[],
): PlannedImplant3D[] {
	const out: PlannedImplant3D[] = [];
	for (let i = 0; i < implants.length; i += 1) {
		const item = implants[i];
		if (!item) continue;
		const parsedTooth = Number.parseInt(item.fdiCode, 10);
		if (!Number.isInteger(parsedTooth) || parsedTooth < 11 || parsedTooth > 85) continue;
		const toothFdi = parsedTooth;
		const dx = item.endWorld[0] - item.startWorld[0];
		const dy = item.endWorld[1] - item.startWorld[1];
		const dz = item.endWorld[2] - item.startWorld[2];
		const norm = Math.hypot(dx, dy, dz);
		const axisUnit3D: [number, number, number] =
			norm > 1e-4 ? [dx / norm, dy / norm, dz / norm] : [0, 0, -1];
		const diameterMm = item.diameter > 0 ? item.diameter : 4.0;
		const lengthMm = item.length > 0 ? item.length : 10.0;
		out.push({
			id: item.id || `restored-imp-${i + 1}`,
			toothFdi,
			specId: item.systemId || "osstem-ts3-4010",
			label: `#${toothFdi} · Ø${diameterMm.toFixed(1)}×${lengthMm.toFixed(1)}`,
			diameterMm,
			lengthMm,
			platformWorldMm: [item.startWorld[0], item.startWorld[1], item.startWorld[2]],
			axisUnit3D,
			buccoLingualDeg: 0,
			mesioDistalDeg: 0,
			prosthetic: {
				showVirtualCrown: true,
				crownHeightMm: 8.5,
				screwChannelExtensionMm: 16,
				abutmentAngleDeg: 0,
				abutmentAzimuthDeg: 0,
				collarHeightMm: 2.0,
			},
		});
	}
	return out;
}
