import { evaluateMultiImplantBiomechanics } from "./multiImplantBiomechanicsEngine.js";
import type { Vec3 } from "./scanRegistration/types.js";
import {
	buildBinaryStlFromTriangles,
	type StlTriangleInput,
} from "./stlHeaderScrubber.js";
import { invertRigidMatrix4x4 } from "./stlRegistrationEngine.js";
import type {
	DenteGuideManifestV1,
	MultiImplantFixtureInput,
	MultiImplantSleeveAxisDto,
} from "./v33dContracts.js";

export interface SurgicalGuideBundleResult {
	readonly manifest: DenteGuideManifestV1;
	readonly stlBytes: Uint8Array;
	readonly minSleeveClearanceMm: number;
	readonly sleeveCollisionWarning: boolean;
}

function norm3(v: Vec3): Vec3 {
	const len = Math.hypot(v[0], v[1], v[2]);
	if (!Number.isFinite(len) || len < 1e-9) return [0, 0, 1];
	return [v[0] / len, v[1] / len, v[2] / len];
}

function cross3(a: Vec3, b: Vec3): Vec3 {
	return [
		a[1] * b[2] - a[2] * b[1],
		a[2] * b[0] - a[0] * b[2],
		a[0] * b[1] - a[1] * b[0],
	];
}

function buildOrthonormalFrame(axis: Vec3): { readonly u: Vec3; readonly v: Vec3 } {
	const ref: Vec3 = Math.abs(axis[2]) < 0.85 ? [0, 0, 1] : [1, 0, 0];
	const u = norm3(cross3(ref, axis));
	const v = norm3(cross3(axis, u));
	return { u, v };
}

function addCylinderTris(
	tris: StlTriangleInput[],
	center: Vec3,
	axis: Vec3,
	radius: number,
	height: number,
	segments = 24,
): void {
	const { u, v } = buildOrthonormalFrame(axis);
	const halfH = height * 0.5;
	const botCenter: Vec3 = [
		center[0] - axis[0] * halfH,
		center[1] - axis[1] * halfH,
		center[2] - axis[2] * halfH,
	];
	const topCenter: Vec3 = [
		center[0] + axis[0] * halfH,
		center[1] + axis[1] * halfH,
		center[2] + axis[2] * halfH,
	];

	const ringPoint = (base: Vec3, theta: number): Vec3 => {
		const c = Math.cos(theta) * radius;
		const s = Math.sin(theta) * radius;
		return [
			base[0] + u[0] * c + v[0] * s,
			base[1] + u[1] * c + v[1] * s,
			base[2] + u[2] * c + v[2] * s,
		];
	};

	for (let i = 0; i < segments; i++) {
		const a0 = (i / segments) * Math.PI * 2;
		const a1 = ((i + 1) / segments) * Math.PI * 2;
		const b0 = ringPoint(botCenter, a0);
		const b1 = ringPoint(botCenter, a1);
		const t0 = ringPoint(topCenter, a0);
		const t1 = ringPoint(topCenter, a1);
		const midTheta = (a0 + a1) * 0.5;
		const sideNorm = norm3([
			u[0] * Math.cos(midTheta) + v[0] * Math.sin(midTheta),
			u[1] * Math.cos(midTheta) + v[1] * Math.sin(midTheta),
			u[2] * Math.cos(midTheta) + v[2] * Math.sin(midTheta),
		]);

		tris.push({ normal: sideNorm, v0: b0, v1: b1, v2: t1 });
		tris.push({ normal: sideNorm, v0: b0, v1: t1, v2: t0 });
		tris.push({ normal: axis, v0: topCenter, v1: t0, v2: t1 });
		tris.push({
			normal: [-axis[0], -axis[1], -axis[2]],
			v0: botCenter,
			v1: b1,
			v2: b0,
		});
	}
}

function transformPointColMajor(m: readonly number[], p: Vec3): Vec3 {
	return [
		(m[0] ?? 1) * p[0] + (m[4] ?? 0) * p[1] + (m[8] ?? 0) * p[2] + (m[12] ?? 0),
		(m[1] ?? 0) * p[0] + (m[5] ?? 1) * p[1] + (m[9] ?? 0) * p[2] + (m[13] ?? 0),
		(m[2] ?? 0) * p[0] + (m[6] ?? 0) * p[1] + (m[10] ?? 1) * p[2] + (m[14] ?? 0),
	];
}

function transformVecColMajor(m: readonly number[], v: Vec3): Vec3 {
	return norm3([
		(m[0] ?? 1) * v[0] + (m[4] ?? 0) * v[1] + (m[8] ?? 0) * v[2],
		(m[1] ?? 0) * v[0] + (m[5] ?? 1) * v[1] + (m[9] ?? 0) * v[2],
		(m[2] ?? 0) * v[0] + (m[6] ?? 0) * v[1] + (m[10] ?? 1) * v[2],
	]);
}

/**
 * Generates an anonymized DENTE-GUIDE-v1 bundle (`guide_manifest_v1.json` + binary `guide_sleeves_and_axes.stl`)
 * mapped from CBCT space to STL space via `T_cbct_to_stl = [R^T | -R^T t]`,
 * checking sleeve wall collisions (MINE-25 >= 0.5mm).
 */
export function buildSurgicalGuideLabBundle(params: {
	readonly studyId: string;
	readonly sleeveSystem: string;
	readonly implants: readonly MultiImplantFixtureInput[];
	readonly registrationMatrixStlToCbct4x4?: readonly number[] | undefined;
	readonly jaw?: "maxilla" | "mandible" | undefined;
}): SurgicalGuideBundleResult {
	const jaw = params.jaw ?? "mandible";
	const bio = evaluateMultiImplantBiomechanics({
		protocolType:
			params.implants.length >= 6
				? "all_on_6"
				: params.implants.length >= 4
					? "all_on_4"
					: "single_implant",
		jaw,
		implants: params.implants,
	});

	const tCbctToStl = params.registrationMatrixStlToCbct4x4
		? invertRigidMatrix4x4(params.registrationMatrixStlToCbct4x4)
		: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

	const tris: StlTriangleInput[] = [];
	const sleeves: MultiImplantSleeveAxisDto[] = [];

	for (let i = 0; i < params.implants.length; i++) {
		const imp = params.implants[i];
		const assessed = bio.implants[i];
		if (!imp || !assessed) continue;

		const sleeveCenterStl = transformPointColMajor(
			tCbctToStl,
			assessed.sleeveCenterMm,
		);
		const axisStl = transformVecColMajor(tCbctToStl, assessed.axisUnit);
		const platformStl = transformPointColMajor(
			tCbctToStl,
			[imp.platformMm[0], imp.platformMm[1], imp.platformMm[2]],
		);
		const apexStl = transformPointColMajor(
			tCbctToStl,
			[imp.apexMm[0], imp.apexMm[1], imp.apexMm[2]],
		);

		// Outer sleeve geometry + center pilot axis pin for CAD boolean subtraction
		addCylinderTris(
			tris,
			sleeveCenterStl,
			axisStl,
			imp.sleeveOuterDiameterMm * 0.5,
			imp.sleeveHeightMm,
			24,
		);
		addCylinderTris(
			tris,
			platformStl,
			axisStl,
			Math.max(1.0, imp.diameterMm * 0.3),
			imp.lengthMm,
			16,
		);

		sleeves.push({
			implantId: imp.id,
			toothFdi: imp.toothFdi,
			platformMm: platformStl,
			apexMm: apexStl,
			axisUnitVec: axisStl,
			sleeveCenterMm: sleeveCenterStl,
			sleeveOuterDiameterMm: imp.sleeveOuterDiameterMm,
			sleeveInnerDiameterMm: Number(
				Math.max(2.0, imp.sleeveOuterDiameterMm - 1.2).toFixed(2),
			),
			sleeveHeightMm: imp.sleeveHeightMm,
			sleeveOffsetMm: imp.sleeveOffsetMm,
			recommendedDrillLengthMm: assessed.recommendedDrillLengthMm,
			muaAngleDeg: assessed.recommendedMuaAngleDeg,
			muaCollarMm: assessed.recommendedMuaCollarMm,
		});
	}

	const stlBytes = buildBinaryStlFromTriangles(
		tris,
		"DENTE-GUIDE-V1-ANONYMIZED",
	);
	const sleeveCollisionWarning = bio.minSleeveClearanceMm < 0.5;
	const manifest: DenteGuideManifestV1 = {
		format: "DENTE-GUIDE-v1",
		createdAtIso: new Date().toISOString(),
		studyId: params.studyId,
		sleeveSystem: params.sleeveSystem,
		toothFdiList: Array.from(new Set(params.implants.map((i) => i.toothFdi))),
		registrationMatrixCbctToStl4x4: tCbctToStl,
		minSleeveClearanceMm: bio.minSleeveClearanceMm,
		sleeveCollisionWarning,
		piiScrubbed: true,
		sleeves,
	};

	return {
		manifest,
		stlBytes,
		minSleeveClearanceMm: bio.minSleeveClearanceMm,
		sleeveCollisionWarning,
	};
}
