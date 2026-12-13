import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	OdontogramBaseToothShaders,
	OdontogramIdPrefixContext,
	OdontogramSharedDefsContext,
} from "../OdontogramSharedDefsContext";
import { ToothAnteriorShaders } from "../ToothAnteriorShaders";
import { Tooth46CuspShaders } from "../Tooth46CuspShaders";
import { Tooth46CrownShaders } from "../Tooth46CrownShaders";
import { TOOTH_NATURAL_PALETTE } from "../toothNaturalPalette";
import { TOOTH11_GEOMETRY, TOOTH11_PULP_GEOMETRY, Tooth11Container } from "../teeth/tooth11";
import { TOOTH12_GEOMETRY, TOOTH12_PULP_GEOMETRY, Tooth12Container } from "../teeth/tooth12";
import { TOOTH13_GEOMETRY, TOOTH13_PULP_GEOMETRY, Tooth13Container } from "../teeth/tooth13";
import { TOOTH14_GEOMETRY, TOOTH14_PULP_GEOMETRY, Tooth14Container } from "../teeth/tooth14";
import { TOOTH15_GEOMETRY, TOOTH15_PULP_GEOMETRY, Tooth15Container } from "../teeth/tooth15";
import { TOOTH16_GEOMETRY, TOOTH16_PULP_GEOMETRY, Tooth16Container } from "../teeth/tooth16";
import { TOOTH17_GEOMETRY, TOOTH17_PULP_GEOMETRY, Tooth17Container } from "../teeth/tooth17";
import { TOOTH18_GEOMETRY, TOOTH18_PULP_GEOMETRY, Tooth18Container } from "../teeth/tooth18";
import { TOOTH41_GEOMETRY, TOOTH41_PULP_GEOMETRY, Tooth41Container } from "../teeth/tooth41";
import { TOOTH42_GEOMETRY, TOOTH42_PULP_GEOMETRY, Tooth42Container } from "../teeth/tooth42";
import { TOOTH43_GEOMETRY, TOOTH43_PULP_GEOMETRY, Tooth43Container } from "../teeth/tooth43";
import { TOOTH44_GEOMETRY, TOOTH44_PULP_GEOMETRY, Tooth44Container } from "../teeth/tooth44";
import { TOOTH45_GEOMETRY, TOOTH45_PULP_GEOMETRY, Tooth45Container } from "../teeth/tooth45";
import { TOOTH46_GEOMETRY, TOOTH46_PULP_GEOMETRY, Tooth46Container } from "../teeth/tooth46";
import { TOOTH47_GEOMETRY, TOOTH47_PULP_GEOMETRY, Tooth47Container } from "../teeth/tooth47";
import { TOOTH48_GEOMETRY, TOOTH48_PULP_GEOMETRY, Tooth48Container } from "../teeth/tooth48";
import { Tooth11CariesOverlay } from "../teeth/tooth11/Tooth11CariesOverlay";
import { Tooth12CariesOverlay } from "../teeth/tooth12/Tooth12CariesOverlay";
import { Tooth13CariesOverlay } from "../teeth/tooth13/Tooth13CariesOverlay";
import { Tooth14CariesOverlay } from "../teeth/tooth14/Tooth14CariesOverlay";
import { Tooth15CariesOverlay } from "../teeth/tooth15/Tooth15CariesOverlay";
import { Tooth16CariesOverlay } from "../teeth/tooth16/Tooth16CariesOverlay";
import { Tooth17CariesOverlay } from "../teeth/tooth17/Tooth17CariesOverlay";
import { Tooth18CariesOverlay } from "../teeth/tooth18/Tooth18CariesOverlay";
import { Tooth41CariesOverlay } from "../teeth/tooth41/Tooth41CariesOverlay";
import { Tooth42CariesOverlay } from "../teeth/tooth42/Tooth42CariesOverlay";
import { Tooth43CariesOverlay } from "../teeth/tooth43/Tooth43CariesOverlay";
import { Tooth44CariesOverlay } from "../teeth/tooth44/Tooth44CariesOverlay";
import { Tooth45CariesOverlay } from "../teeth/tooth45/Tooth45CariesOverlay";
import { Tooth46CariesOverlay } from "../teeth/tooth46/Tooth46CariesOverlay";
import { Tooth47CariesOverlay } from "../teeth/tooth47/Tooth47CariesOverlay";
import { Tooth48CariesOverlay } from "../teeth/tooth48/Tooth48CariesOverlay";
import {
	PEDIATRIC_LOWER_MOLAR_GEOMETRY,
	PEDIATRIC_UPPER_MOLAR_GEOMETRY,
} from "../../anatomicalPediatric/pediatricMolarGeometries";
import {
	LOWER_CANINE_GEOMETRY,
	LOWER_INCISOR_GEOMETRY,
	UPPER_CANINE_GEOMETRY,
	UPPER_INCISOR_GEOMETRY,
} from "../../anatomicalPediatric/resorptionFallbackGeometries";
import { PediatricToothContainer } from "../teeth/pediatric/PediatricToothContainer";

interface Point2D {
	readonly x: number;
	readonly y: number;
}

interface CanalSampleInput {
	readonly id: string;
	readonly apex: Point2D;
	readonly path: string;
}

interface ToothAnatomyRecord {
	readonly id: string;
	readonly isUpper: boolean;
	readonly isCanine: boolean;
	readonly isPediatric: boolean;
	readonly crownPath: string;
	readonly rootPath: string;
	readonly cejPath: string;
	readonly apices: readonly Point2D[];
	readonly canals: readonly CanalSampleInput[];
	readonly furcation?: Point2D | undefined;
}

function tokenizeSvgPath(d: string): string[] {
	const matches = d.match(/[MLCQZmlcqz]|-?\d*\.?\d+(?:e[-+]?\d+)?/g);
	return matches ?? [];
}

function evalCubic(p0: Point2D, p1: Point2D, p2: Point2D, p3: Point2D, t: number): Point2D {
	const u = 1 - t;
	const uu = u * u;
	const tt = t * t;
	return {
		x: uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
		y: uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
	};
}

function evalQuad(p0: Point2D, p1: Point2D, p2: Point2D, t: number): Point2D {
	const u = 1 - t;
	return {
		x: u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x,
		y: u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y,
	};
}

function sampleSvgPathPoints(d: string, stepsPerCurve = 24): Point2D[] {
	const tokens = tokenizeSvgPath(d);
	const points: Point2D[] = [];
	let i = 0;
	let cmd = "";
	let curr: Point2D = { x: 0, y: 0 };
	let start: Point2D = { x: 0, y: 0 };

	const readNum = (): number => {
		const raw = tokens[i++];
		return raw === undefined ? 0 : Number.parseFloat(raw);
	};

	while (i < tokens.length) {
		const tok = tokens[i];
		if (tok === undefined) break;
		if (/^[MLCQZmlcqz]$/.test(tok)) {
			cmd = tok;
			i++;
			if (cmd === "Z" || cmd === "z") {
				points.push(start);
				curr = start;
				continue;
			}
		}
		if (cmd === "M" || cmd === "L") {
			const next: Point2D = { x: readNum(), y: readNum() };
			if (cmd === "M") {
				start = next;
				points.push(next);
				cmd = "L";
			} else {
				for (let s = 1; s <= 4; s++) {
					const t = s / 4;
					points.push({
						x: curr.x + (next.x - curr.x) * t,
						y: curr.y + (next.y - curr.y) * t,
					});
				}
			}
			curr = next;
		} else if (cmd === "C") {
			const p1: Point2D = { x: readNum(), y: readNum() };
			const p2: Point2D = { x: readNum(), y: readNum() };
			const p3: Point2D = { x: readNum(), y: readNum() };
			for (let s = 1; s <= stepsPerCurve; s++) {
				points.push(evalCubic(curr, p1, p2, p3, s / stepsPerCurve));
			}
			curr = p3;
		} else if (cmd === "Q") {
			const p1: Point2D = { x: readNum(), y: readNum() };
			const p2: Point2D = { x: readNum(), y: readNum() };
			for (let s = 1; s <= stepsPerCurve; s++) {
				points.push(evalQuad(curr, p1, p2, s / stepsPerCurve));
			}
			curr = p2;
		} else {
			i++;
		}
	}
	return points;
}

function getBounds(pts: readonly Point2D[]): { minX: number; maxX: number; minY: number; maxY: number } {
	let minX = Number.POSITIVE_INFINITY;
	let maxX = Number.NEGATIVE_INFINITY;
	let minY = Number.POSITIVE_INFINITY;
	let maxY = Number.NEGATIVE_INFINITY;
	for (const p of pts) {
		if (p.x < minX) minX = p.x;
		if (p.x > maxX) maxX = p.x;
		if (p.y < minY) minY = p.y;
		if (p.y > maxY) maxY = p.y;
	}
	return { minX, maxX, minY, maxY };
}

function dist(a: Point2D, b: Point2D): number {
	return Math.hypot(a.x - b.x, a.y - b.y);
}

function minDistToPolyline(pt: Point2D, poly: readonly Point2D[]): number {
	let best = Number.POSITIVE_INFINITY;
	for (const v of poly) {
		const d = dist(pt, v);
		if (d < best) best = d;
	}
	return best;
}

function pointInPolygon(pt: Point2D, poly: readonly Point2D[]): boolean {
	let inside = false;
	for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
		const pi = poly[i];
		const pj = poly[j];
		if (!pi || !pj) continue;
		const intersect =
			pi.y > pt.y !== pj.y > pt.y &&
			pt.x < ((pj.x - pi.x) * (pt.y - pi.y)) / (pj.y - pi.y) + pi.x;
		if (intersect) inside = !inside;
	}
	return inside;
}

function isPointInsideOrOnRoot(pt: Point2D, rootPoly: readonly Point2D[]): boolean {
	return pointInPolygon(pt, rootPoly) || minDistToPolyline(pt, rootPoly) <= 0.8;
}

const PERMANENT_TEETH: readonly ToothAnatomyRecord[] = [
	{
		id: "11", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH11_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH11_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH11_GEOMETRY.cejCurve,
		apices: TOOTH11_GEOMETRY.apices,
		canals: TOOTH11_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "12", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH12_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH12_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH12_GEOMETRY.cejCurve,
		apices: TOOTH12_GEOMETRY.apices,
		canals: TOOTH12_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "13", isUpper: true, isCanine: true, isPediatric: false,
		crownPath: TOOTH13_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH13_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH13_GEOMETRY.cejCurve,
		apices: TOOTH13_GEOMETRY.apices,
		canals: TOOTH13_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "14", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH14_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH14_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH14_GEOMETRY.cejCurve,
		apices: TOOTH14_GEOMETRY.apices,
		canals: TOOTH14_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
		furcation: TOOTH14_GEOMETRY.furcationApex,
	},
	{
		id: "15", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH15_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH15_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH15_GEOMETRY.cejCurve,
		apices: TOOTH15_GEOMETRY.apices,
		canals: TOOTH15_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "16", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH16_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH16_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH16_GEOMETRY.cejCurve,
		apices: TOOTH16_GEOMETRY.apices,
		canals: TOOTH16_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
		furcation: TOOTH16_GEOMETRY.furcationApex,
	},
	{
		id: "17", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH17_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH17_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH17_GEOMETRY.cejCurve,
		apices: TOOTH17_GEOMETRY.apices,
		canals: TOOTH17_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
		furcation: TOOTH17_GEOMETRY.furcationApex,
	},
	{
		id: "18", isUpper: true, isCanine: false, isPediatric: false,
		crownPath: TOOTH18_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH18_GEOMETRY.combinedRootsSilhouette,
		cejPath: TOOTH18_GEOMETRY.cejCurve,
		apices: TOOTH18_GEOMETRY.apices,
		canals: TOOTH18_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
		furcation: TOOTH18_GEOMETRY.furcationApex,
	},
	{
		id: "41", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH41_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH41_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH41_GEOMETRY.cejPath,
		apices: TOOTH41_GEOMETRY.apices,
		canals: TOOTH41_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "42", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH42_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH42_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH42_GEOMETRY.cejPath,
		apices: TOOTH42_GEOMETRY.apices,
		canals: TOOTH42_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "43", isUpper: false, isCanine: true, isPediatric: false,
		crownPath: TOOTH43_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH43_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH43_GEOMETRY.cejPath,
		apices: TOOTH43_GEOMETRY.apices,
		canals: TOOTH43_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "44", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH44_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH44_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH44_GEOMETRY.cejPath,
		apices: TOOTH44_GEOMETRY.apices,
		canals: TOOTH44_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "45", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH45_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH45_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH45_GEOMETRY.cejPath,
		apices: TOOTH45_GEOMETRY.apices,
		canals: TOOTH45_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
	{
		id: "46", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH46_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH46_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH46_GEOMETRY.cejPath,
		apices: [TOOTH46_GEOMETRY.mesialApex, TOOTH46_GEOMETRY.distalApex],
		canals: TOOTH46_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
		furcation: TOOTH46_GEOMETRY.furcationApex,
	},
	{
		id: "47", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH47_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH47_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH47_GEOMETRY.cejPath,
		apices: TOOTH47_GEOMETRY.apices,
		canals: TOOTH47_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
		furcation: TOOTH47_GEOMETRY.furcationApex,
	},
	{
		id: "48", isUpper: false, isCanine: false, isPediatric: false,
		crownPath: TOOTH48_GEOMETRY.crownMonolithPath,
		rootPath: TOOTH48_GEOMETRY.rootMonolithPath,
		cejPath: TOOTH48_GEOMETRY.cejPath,
		apices: TOOTH48_GEOMETRY.apices,
		canals: TOOTH48_PULP_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.centerLine })),
	},
];

const PEDIATRIC_TEETH: readonly ToothAnatomyRecord[] = [
	{
		id: "51", isUpper: true, isCanine: false, isPediatric: true,
		crownPath: UPPER_INCISOR_GEOMETRY.crown,
		rootPath: UPPER_INCISOR_GEOMETRY.root,
		cejPath: UPPER_INCISOR_GEOMETRY.cej,
		apices: UPPER_INCISOR_GEOMETRY.apexHalos,
		canals: UPPER_INCISOR_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.path })),
	},
	{
		id: "53", isUpper: true, isCanine: true, isPediatric: true,
		crownPath: UPPER_CANINE_GEOMETRY.crown,
		rootPath: UPPER_CANINE_GEOMETRY.root,
		cejPath: UPPER_CANINE_GEOMETRY.cej,
		apices: UPPER_CANINE_GEOMETRY.apexHalos,
		canals: UPPER_CANINE_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.path })),
	},
	{
		id: "54", isUpper: true, isCanine: false, isPediatric: true,
		crownPath: PEDIATRIC_UPPER_MOLAR_GEOMETRY.crown,
		rootPath: PEDIATRIC_UPPER_MOLAR_GEOMETRY.root,
		cejPath: PEDIATRIC_UPPER_MOLAR_GEOMETRY.cej,
		apices: PEDIATRIC_UPPER_MOLAR_GEOMETRY.apexHalos,
		canals: PEDIATRIC_UPPER_MOLAR_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.path })),
		furcation: PEDIATRIC_UPPER_MOLAR_GEOMETRY.periodontal.furcationSites[0]?.position,
	},
	{
		id: "71", isUpper: false, isCanine: false, isPediatric: true,
		crownPath: LOWER_INCISOR_GEOMETRY.crown,
		rootPath: LOWER_INCISOR_GEOMETRY.root,
		cejPath: LOWER_INCISOR_GEOMETRY.cej,
		apices: LOWER_INCISOR_GEOMETRY.apexHalos,
		canals: LOWER_INCISOR_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.path })),
	},
	{
		id: "73", isUpper: false, isCanine: true, isPediatric: true,
		crownPath: LOWER_CANINE_GEOMETRY.crown,
		rootPath: LOWER_CANINE_GEOMETRY.root,
		cejPath: LOWER_CANINE_GEOMETRY.cej,
		apices: LOWER_CANINE_GEOMETRY.apexHalos,
		canals: LOWER_CANINE_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.path })),
	},
	{
		id: "74", isUpper: false, isCanine: false, isPediatric: true,
		crownPath: PEDIATRIC_LOWER_MOLAR_GEOMETRY.crown,
		rootPath: PEDIATRIC_LOWER_MOLAR_GEOMETRY.root,
		cejPath: PEDIATRIC_LOWER_MOLAR_GEOMETRY.cej,
		apices: PEDIATRIC_LOWER_MOLAR_GEOMETRY.apexHalos,
		canals: PEDIATRIC_LOWER_MOLAR_GEOMETRY.canals.map((c) => ({ id: c.id, apex: c.apex, path: c.path })),
		furcation: PEDIATRIC_LOWER_MOLAR_GEOMETRY.periodontal.furcationSites[0]?.position,
	},
];

const ALL_22_TEETH: readonly ToothAnatomyRecord[] = [...PERMANENT_TEETH, ...PEDIATRIC_TEETH];

describe("Wheeler 2.0 Mathematical 6G Alignment & Warm VITA Palette Validator (16 Permanent + 6 Pediatric)", () => {
	it("validates exact canal-apex alignment (<= 1.5px) across all 22 tooth classes", () => {
		assert.equal(PERMANENT_TEETH.length, 16);
		assert.equal(PEDIATRIC_TEETH.length, 6);

		for (const tooth of ALL_22_TEETH) {
			assert.ok(tooth.apices.length >= 1, `Tooth ${tooth.id} must have >= 1 apex`);
			assert.ok(tooth.canals.length >= 1, `Tooth ${tooth.id} must have >= 1 canal`);

			for (const canal of tooth.canals) {
				const nearestApexDist = Math.min(...tooth.apices.map((a) => dist(canal.apex, a)));
				assert.ok(
					nearestApexDist <= 1.5,
					`Tooth ${tooth.id} canal ${canal.id} apex (${canal.apex.x},${canal.apex.y}) drifted ${nearestApexDist.toFixed(2)}px from nearest root apex (max 1.5px)`,
				);
			}
		}
	});

	it("validates point-in-polygon radicular containment for every canal across all 22 tooth classes", () => {
		for (const tooth of ALL_22_TEETH) {
			const rootPoly = sampleSvgPathPoints(tooth.rootPath, 32);
			const cejPts = sampleSvgPathPoints(tooth.cejPath, 16);
			const cejBounds = getBounds(cejPts);

			for (const canal of tooth.canals) {
				const canalPts = sampleSvgPathPoints(canal.path, 24);
				assert.ok(canalPts.length >= 8, `Tooth ${tooth.id} canal ${canal.id} must sample >= 8 points`);

				// Check radicular portion (from CEJ vertex toward 94% of apex)
				const radicularPts = canalPts.filter((pt, idx) => {
					if (idx === canalPts.length - 1) return false;
					return tooth.isUpper ? pt.y <= cejBounds.minY - 2 : pt.y >= cejBounds.maxY + 2;
				});
				assert.ok(
					radicularPts.length >= 4,
					`Tooth ${tooth.id} canal ${canal.id} must have >= 4 radicular sample points`,
				);

				for (const pt of radicularPts) {
					assert.ok(
						isPointInsideOrOnRoot(pt, rootPoly),
						`Tooth ${tooth.id} canal ${canal.id} escaped root silhouette at (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`,
					);
				}
			}
		}
	});

	it("validates seamless CEJ crown-root junction (<= 0.8px) and parabolic CEJ sag (>= 8.0px)", () => {
		for (const tooth of ALL_22_TEETH) {
			const cejPts = sampleSvgPathPoints(tooth.cejPath, 24);
			const crownPoly = sampleSvgPathPoints(tooth.crownPath, 24);
			const rootPoly = sampleSvgPathPoints(tooth.rootPath, 24);

			const cejStart = cejPts[0];
			const cejEnd = cejPts[cejPts.length - 1];
			const cejMid = cejPts[Math.floor(cejPts.length / 2)];
			if (!cejStart || !cejEnd || !cejMid) {
				assert.fail(`Tooth ${tooth.id} CEJ path has insufficient sample points`);
			}

			const startCrownDist = minDistToPolyline(cejStart, crownPoly);
			const endCrownDist = minDistToPolyline(cejEnd, crownPoly);
			const startRootDist = minDistToPolyline(cejStart, rootPoly);
			const endRootDist = minDistToPolyline(cejEnd, rootPoly);

			assert.ok(
				startCrownDist <= 0.8 && endCrownDist <= 0.8,
				`Tooth ${tooth.id} CEJ endpoints must meet crown within 0.8px (got ${startCrownDist.toFixed(2)}, ${endCrownDist.toFixed(2)})`,
			);
			assert.ok(
				startRootDist <= 0.8 && endRootDist <= 0.8,
				`Tooth ${tooth.id} CEJ endpoints must meet root within 0.8px (got ${startRootDist.toFixed(2)}, ${endRootDist.toFixed(2)})`,
			);

			const avgCornerY = (cejStart.y + cejEnd.y) / 2;
			const sag = Math.abs(cejMid.y - avgCornerY);
			assert.ok(
				sag >= 8.0,
				`Tooth ${tooth.id} parabolic CEJ sag must be >= 8.0px (got ${sag.toFixed(2)}px)`,
			);
		}
	});

	it("validates true Wheeler 2.0 root-to-crown proportions (>= 1.30x permanent, >= 1.60x canines, >= 1.35x pediatric)", () => {
		for (const tooth of ALL_22_TEETH) {
			const crownBounds = getBounds(sampleSvgPathPoints(tooth.crownPath, 24));
			const rootBounds = getBounds(sampleSvgPathPoints(tooth.rootPath, 24));

			const crownHeight = crownBounds.maxY - crownBounds.minY;
			const rootHeight = rootBounds.maxY - rootBounds.minY;
			const ratio = rootHeight / crownHeight;

			const minRatio = tooth.isCanine ? 1.6 : tooth.isPediatric ? 1.35 : 1.3;
			assert.ok(
				ratio >= minRatio,
				`Tooth ${tooth.id} root:crown ratio ${ratio.toFixed(2)}x must be >= ${minRatio.toFixed(2)}x (root=${rootHeight.toFixed(1)}, crown=${crownHeight.toFixed(1)})`,
			);
		}
	});

	it("validates multi-root furcation positions (horizontally between apices, vertically 22%-45% of root length)", () => {
		const multiRooted = ALL_22_TEETH.filter((t) => t.furcation !== undefined);
		assert.ok(multiRooted.length >= 8, "Expected >= 8 multi-rooted tooth classes");

		for (const tooth of multiRooted) {
			const furc = tooth.furcation;
			if (!furc) {
				assert.fail(`Tooth ${tooth.id} missing furcation`);
			}
			const rootBounds = getBounds(sampleSvgPathPoints(tooth.rootPath, 24));
			const apexXs = tooth.apices.map((a) => a.x);
			const minApexX = Math.min(...apexXs);
			const maxApexX = Math.max(...apexXs);

			assert.ok(
				furc.x >= minApexX && furc.x <= maxApexX,
				`Tooth ${tooth.id} furcation X=${furc.x} must lie between apices [${minApexX}, ${maxApexX}]`,
			);

			const rootHeight = rootBounds.maxY - rootBounds.minY;
			const distFromCej = tooth.isUpper
				? rootBounds.maxY - furc.y
				: furc.y - rootBounds.minY;
			const fraction = distFromCej / rootHeight;
			assert.ok(
				fraction >= 0.22 && fraction <= 0.45,
				`Tooth ${tooth.id} furcation depth ${(fraction * 100).toFixed(1)}% must be within 22%-45% of root length`,
			);
		}
	});

	it("enforces Warm VITA A1/A2 palette purity with ZERO cold plastic blue/slate in base shaders & intact teeth", () => {
		const forbiddenColors = ["#dbeafe", "#475569", "#334155", "#64748b", "#94a3b8"];

		const paletteDump = JSON.stringify([
			TOOTH_NATURAL_PALETTE.enamelLight,
			TOOTH_NATURAL_PALETTE.enamelDark,
			TOOTH_NATURAL_PALETTE.rootDentinLight,
			TOOTH_NATURAL_PALETTE.rootDentinDark,
		]).toLowerCase();
		for (const hex of forbiddenColors) {
			assert.ok(!paletteDump.includes(hex), `toothNaturalPalette must not contain ${hex}`);
		}

		const sharedShadersHtml = renderToStaticMarkup(
			React.createElement(
				"svg",
				null,
				React.createElement(
					"defs",
					null,
					React.createElement(OdontogramBaseToothShaders),
					React.createElement(ToothAnteriorShaders),
					React.createElement(Tooth46CuspShaders),
				),
			),
		).toLowerCase();

		for (const hex of forbiddenColors) {
			assert.ok(
				!sharedShadersHtml.includes(hex),
				`Shared healthy tooth shaders must not contain forbidden cold hex ${hex}`,
			);
		}

		// Render intact teeth inside shared defs provider (Light + Dark) and check rendered markup
		const containers = [
			{ id: "11", Cmp: Tooth11Container },
			{ id: "12", Cmp: Tooth12Container },
			{ id: "13", Cmp: Tooth13Container },
			{ id: "14", Cmp: Tooth14Container },
			{ id: "15", Cmp: Tooth15Container },
			{ id: "16", Cmp: Tooth16Container },
			{ id: "17", Cmp: Tooth17Container },
			{ id: "18", Cmp: Tooth18Container },
			{ id: "41", Cmp: Tooth41Container },
			{ id: "42", Cmp: Tooth42Container },
			{ id: "43", Cmp: Tooth43Container },
			{ id: "44", Cmp: Tooth44Container },
			{ id: "45", Cmp: Tooth45Container },
			{ id: "46", Cmp: Tooth46Container },
			{ id: "47", Cmp: Tooth47Container },
			{ id: "48", Cmp: Tooth48Container },
		] as const;

		for (const isDark of [false, true]) {
			for (const { id, Cmp } of containers) {
				const html = renderToStaticMarkup(
					React.createElement(
						OdontogramSharedDefsContext.Provider,
						{ value: true },
						React.createElement(
							OdontogramIdPrefixContext.Provider,
							{ value: `t${id}` },
							React.createElement(Cmp, { isDark, showBadge: false }),
						),
					),
				).toLowerCase();

				for (const hex of forbiddenColors) {
					assert.ok(
						!html.includes(hex),
						`Intact Tooth ${id} (isDark=${String(isDark)}) rendered forbidden cold hex ${hex}`,
					);
				}
			}

			for (const pedNum of [51, 53, 54, 71, 73, 74] as const) {
				const html = renderToStaticMarkup(
					React.createElement(
						OdontogramSharedDefsContext.Provider,
						{ value: true },
						React.createElement(
							OdontogramIdPrefixContext.Provider,
							{ value: `p${pedNum}` },
							React.createElement(PediatricToothContainer, {
								toothNumber: pedNum,
								isDark,
								showBadge: false,
							}),
						),
					),
				).toLowerCase();
				for (const hex of forbiddenColors) {
					assert.ok(
						!html.includes(hex),
						`Intact Pediatric Tooth ${pedNum} (isDark=${String(isDark)}) rendered forbidden cold hex ${hex}`,
					);
				}
			}
		}
	});

	it("verifies pediatric 54/74 canal-to-pulp continuity (<= 1.5px) and mid-root wall clearance (>= 2.0px)", () => {
		const pedMolars = [
			{ id: "54", geom: PEDIATRIC_UPPER_MOLAR_GEOMETRY },
			{ id: "74", geom: PEDIATRIC_LOWER_MOLAR_GEOMETRY },
		] as const;

		for (const { id, geom } of pedMolars) {
			if (!geom.pulpChamber) {
				assert.fail(`Pediatric ${id} must define pulpChamber`);
			}
			const pulpPoly = sampleSvgPathPoints(geom.pulpChamber, 24);
			const rootPoly = sampleSvgPathPoints(geom.root, 32);

			for (const canal of geom.canals) {
				const canalPts = sampleSvgPathPoints(canal.path, 24);
				const orifice = canalPts[0];
				if (!orifice) {
					assert.fail(`Pediatric ${id} canal ${canal.id} must have start orifice`);
				}
				const orificeInOrNearPulp =
					pointInPolygon(orifice, pulpPoly) || minDistToPolyline(orifice, pulpPoly) <= 1.5;
				assert.ok(
					orificeInOrNearPulp,
					`Pediatric ${id} canal ${canal.id} orifice (${orifice.x},${orifice.y}) disconnected from pulpChamber`,
				);

				// Mid-radicular samples (40%..75% along canal) must stay centered inside root walls
				const startIdx = Math.floor(canalPts.length * 0.4);
				const endIdx = Math.floor(canalPts.length * 0.75);
				for (let k = startIdx; k <= endIdx; k++) {
					const pt = canalPts[k];
					if (!pt) continue;
					assert.ok(
						pointInPolygon(pt, rootPoly),
						`Pediatric ${id} canal ${canal.id} escaped root at (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`,
					);
					const clearance = minDistToPolyline(pt, rootPoly);
					assert.ok(
						clearance >= 2.0,
						`Pediatric ${id} canal ${canal.id} hugging root edge (${clearance.toFixed(2)}px < 2.0px) at (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`,
					);
				}
			}
		}
	});

	it("verifies centered canal wall clearance (>= 2.5px) for Tooth 46/36 & Tooth 16/26", () => {
		const multiRootedChecks = [
			{ id: "46/36", rootPath: TOOTH46_GEOMETRY.rootMonolithPath, canals: TOOTH46_PULP_GEOMETRY.canals },
			{ id: "16/26", rootPath: TOOTH16_GEOMETRY.combinedRootsSilhouette, canals: TOOTH16_PULP_GEOMETRY.canals },
		] as const;

		for (const { id, rootPath, canals } of multiRootedChecks) {
			const rootPoly = sampleSvgPathPoints(rootPath, 32);
			for (const canal of canals) {
				const pts = sampleSvgPathPoints(canal.centerLine, 24);
				const startIdx = Math.floor(pts.length * 0.35);
				const endIdx = Math.floor(pts.length * 0.75);
				for (let k = startIdx; k <= endIdx; k++) {
					const pt = pts[k];
					if (!pt) continue;
					assert.ok(
						pointInPolygon(pt, rootPoly),
						`Tooth ${id} canal ${canal.id} outside root at (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`,
					);
					const clearance = minDistToPolyline(pt, rootPoly);
					assert.ok(
						clearance >= 2.5,
						`Tooth ${id} canal ${canal.id} too close to outer wall (${clearance.toFixed(2)}px < 2.5px) at (${pt.x.toFixed(1)}, ${pt.y.toFixed(1)})`,
					);
				}
			}
		}
	});

	it("enforces crown-clip wrapping on ALL 16 Tooth*CariesOverlay components", () => {
		const rendered: ReadonlyArray<{ id: string; html: string }> = [
			{ id: "11", html: renderToStaticMarkup(React.createElement(Tooth11CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "12", html: renderToStaticMarkup(React.createElement(Tooth12CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "13", html: renderToStaticMarkup(React.createElement(Tooth13CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "14", html: renderToStaticMarkup(React.createElement(Tooth14CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "15", html: renderToStaticMarkup(React.createElement(Tooth15CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "16", html: renderToStaticMarkup(React.createElement(Tooth16CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "17", html: renderToStaticMarkup(React.createElement(Tooth17CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "18", html: renderToStaticMarkup(React.createElement(Tooth18CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "41", html: renderToStaticMarkup(React.createElement(Tooth41CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "42", html: renderToStaticMarkup(React.createElement(Tooth42CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "43", html: renderToStaticMarkup(React.createElement(Tooth43CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "44", html: renderToStaticMarkup(React.createElement(Tooth44CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "45", html: renderToStaticMarkup(React.createElement(Tooth45CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "46", html: renderToStaticMarkup(React.createElement(Tooth46CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "47", html: renderToStaticMarkup(React.createElement(Tooth47CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
			{ id: "48", html: renderToStaticMarkup(React.createElement(Tooth48CariesOverlay, { cariesType: "class2_mod", cariesDepth: "media" })) },
		];

		for (const { id, html } of rendered) {
			assert.ok(
				html.includes("-crown-clip"),
				`Tooth${id}CariesOverlay must clip caries strictly within crown-clip`,
			);
		}
	});

	it("caps Dark Mode enamel & crown luminance (<= 0.78) to prevent #FFFFFF blowout", () => {
		const hexLuminance = (hex: string): number => {
			const clean = hex.replace("#", "");
			const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
			const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
			const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		};

		for (const stop of [...TOOTH_NATURAL_PALETTE.enamelDark, ...TOOTH_NATURAL_PALETTE.enamelPediatricDark]) {
			const lum = hexLuminance(stop.color);
			assert.ok(
				lum <= 0.78,
				`Dark Mode stop ${stop.color} luminance ${lum.toFixed(3)} exceeds 0.78 cap`,
			);
		}

		const crownShadersHtml = renderToStaticMarkup(
			React.createElement("svg", null, React.createElement("defs", null, React.createElement(Tooth46CrownShaders))),
		);
		const darkZirconiaMatch = crownShadersHtml.match(/id="dente-zirconia-crown-dark"[\s\S]*?<\/linearGradient>/);
		if (!darkZirconiaMatch) {
			assert.fail("dente-zirconia-crown-dark gradient must exist");
		}
		const stopColors = [...darkZirconiaMatch[0].matchAll(/stop-color="(#[0-9a-fA-F]{6})"/g)]
			.map((m) => m[1])
			.filter((c): c is string => typeof c === "string");
		assert.ok(stopColors.length >= 2);
		for (const color of stopColors) {
			const lum = hexLuminance(color);
			assert.ok(lum <= 0.78, `Dark zirconia crown stop ${color} luminance ${lum.toFixed(3)} exceeds 0.78`);
		}
	});
});
