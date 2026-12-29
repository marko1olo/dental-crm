#!/usr/bin/env node
/**
 * DENTE CRM — 5-Pass 2D->3D Heightmap -> Sobel Normal-Map -> Blinn-Phong + SSS + Rim Bounce Baker
 * Generates photorealistic 3D WebP sprites (200x436 @2x from 400x872 @4x supersampled heightfield)
 * plus 128x128 occlusal sprites for all 16 adult + 10 pediatric canonical tooth classes.
 *
 * Output: apps/web/public/assets/odontogram/3d-v1/*.webp (<= 480 KB total, 0 external CDN, Alpha Straight).
 * Usage: node scripts/art/bake-odontogram-3d-sprites.mjs [--contact-sheet]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const OUTPUT_DIR = path.join(REPO_ROOT, "apps", "web", "public", "assets", "odontogram", "3d-v1");

const SVG_W = 100;
const SVG_H = 218;
const BAKE_SCALE = 4; // 400 x 872 supersampled
const OUT_SCALE = 2; // 200 x 436 @2x WebP
const BAKE_W = SVG_W * BAKE_SCALE;
const BAKE_H = SVG_H * BAKE_SCALE;
const OUT_W = SVG_W * OUT_SCALE;
const OUT_H = SVG_H * OUT_SCALE;
const OCCL_BAKE = 256;
const OCCL_OUT = 128;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
	const t = clamp((x - e0) / (e1 - e0), 0, 1);
	return t * t * (3 - 2 * t);
};

/**
 * Evaluate cubic Bezier at t in [0,1].
 */
function cubicPt(p0, p1, p2, p3, t) {
	const u = 1 - t;
	const uu = u * u;
	const tt = t * t;
	return {
		x: uu * u * p0.x + 3 * uu * t * p1.x + 3 * u * tt * p2.x + tt * t * p3.x,
		y: uu * u * p0.y + 3 * uu * t * p1.y + 3 * u * tt * p2.y + tt * t * p3.y,
	};
}

/**
 * Sample a root centerline spine into dense polyline segments for fast SDF distance evaluation.
 */
function sampleRootSpine(rootDef, steps = 40) {
	const pts = [];
	const [p0, p1, p2, p3] = rootDef.spine;
	for (let i = 0; i <= steps; i++) {
		const t = i / steps;
		const pt = cubicPt(p0, p1, p2, p3, t);
		// Anatomical root taper: sturdy cervical trunk tapering smoothly to rounded apex
		const taper = Math.pow(1 - t * 0.72, 0.76);
		const apexRound = t > 0.84 ? 1 - 0.34 * smoothstep(0.84, 1.0, t) : 1;
		const r = Math.max(2.2, lerp(rootDef.rBase, rootDef.rApex, t) * (0.45 + 0.55 * taper) * apexRound);
		pts.push({ x: pt.x, y: pt.y, r, t });
	}
	return { ...rootDef, pts };
}

/**
 * Compute distance and longitudinal param t to a sampled root spine.
 */
function evalRootField(x, y, sampledRoot) {
	const pts = sampledRoot.pts;
	let bestNormD = 999;
	let bestPxDist = 999;
	let bestT = 0;
	let bestSignedU = 0;

	for (let i = 0; i < pts.length - 1; i++) {
		const a = pts[i];
		const b = pts[i + 1];
		const vx = b.x - a.x;
		const vy = b.y - a.y;
		const len2 = vx * vx + vy * vy + 1e-6;
		const proj = clamp(((x - a.x) * vx + (y - a.y) * vy) / len2, 0, 1);
		const cx = a.x + vx * proj;
		const cy = a.y + vy * proj;
		const dx = x - cx;
		const dy = y - cy;
		const dist = Math.hypot(dx, dy);
		const r = lerp(a.r, b.r, proj);
		const normD = dist / r;
		if (normD < bestNormD) {
			bestNormD = normD;
			bestPxDist = dist - r;
			bestT = lerp(a.t, b.t, proj);
			// Signed lateral coordinate perpendicular to spine
			const len = Math.sqrt(len2);
			const nx = -vy / len;
			const ny = vx / len;
			bestSignedU = (dx * nx + dy * ny) / r;
		}
	}
	return { normD: bestNormD, sdf: bestPxDist, t: bestT, signedU: bestSignedU };
}

/**
 * Smooth minimum (polynomial smin) for organic root trunk fusion and furcation saddle.
 */
function smin(a, b, k) {
	const h = clamp(0.5 + (0.5 * (b - a)) / k, 0, 1);
	return lerp(b, a, h) - k * h * (1 - h);
}

/**
 * Canonical anatomical tooth class specs in viewBox 0..100 x 0..218.
 * - Upper teeth (11..18, 51..55): badge at top (cy=16), root apices at Y=33..68, CEJ at Y=142..148, incisal/occlusal at Y=201..209.
 * - Lower teeth (41..48, 81..85): incisal/occlusal at Y=13..21, CEJ at Y=66..71, root apices at Y=134..158, badge at bottom (cy=176).
 * Every width fits inside getWheelerToothWidthClass() at zoom=0.76 with seamless contact points and 0 sawtooth jumping!
 */
export const TOOTH_SPECS = [
	// ================= UPPER PERMANENT (Q1: 11..18; mirrored for Q2: 21..28) =================
	{
		id: "11",
		isUpper: true,
		isPediatric: false,
		kind: "incisor",
		crownHalfW: 28.5,
		cervixHalfW: 21.5,
		cejEdgeY: 148,
		cejArch: 13.5, // parabolic CEJ dip toward apex -> vertex at Y=134.5
		occlusalY: 207,
		mesialCornerSharp: 0.92,
		distalCornerRound: 0.42,
		incisalTilt: -1.4, // distal slightly higher than mesial
		cusps: [
			{ u: -0.52, depth: 0.9, w: 0.38 },
			{ u: 0.0, depth: 1.0, w: 0.42 },
			{ u: 0.52, depth: 0.88, w: 0.38 },
		],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 19.0,
				rApex: 5.0,
				spine: [
					{ x: 50, y: 146 },
					{ x: 50.2, y: 112 },
					{ x: 51.0, y: 78 },
					{ x: 52.0, y: 50 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "12",
		isUpper: true,
		isPediatric: false,
		kind: "incisor",
		crownHalfW: 23.8,
		cervixHalfW: 17.5,
		cejEdgeY: 149,
		cejArch: 12.0,
		occlusalY: 203,
		mesialCornerSharp: 0.78,
		distalCornerRound: 0.62,
		incisalTilt: -2.6,
		cusps: [
			{ u: -0.45, depth: 0.85, w: 0.42 },
			{ u: 0.06, depth: 0.95, w: 0.44 },
			{ u: 0.48, depth: 0.72, w: 0.36 },
		],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 15.5,
				rApex: 4.0,
				spine: [
					{ x: 50, y: 146 },
					{ x: 49.6, y: 112 },
					{ x: 51.2, y: 80 },
					{ x: 55.0, y: 54 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "13",
		isUpper: true,
		isPediatric: false,
		kind: "canine",
		crownHalfW: 25.5,
		cervixHalfW: 19.5,
		cejEdgeY: 148,
		cejArch: 13.5,
		occlusalY: 209,
		mesialCornerSharp: 0.45,
		distalCornerRound: 0.55,
		incisalTilt: -1.8,
		cuspTipU: 0.08,
		cuspTipDrop: 10.5,
		cusps: [{ u: 0.06, depth: 1.0, w: 0.62 }],
		lingualCusps: [],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 17.8,
				rApex: 4.6,
				spine: [
					{ x: 50, y: 145 },
					{ x: 49.8, y: 106 },
					{ x: 50.8, y: 66 },
					{ x: 53.0, y: 34 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "14",
		isUpper: true,
		isPediatric: false,
		kind: "premolar",
		crownHalfW: 29.0,
		cervixHalfW: 21.8,
		cejEdgeY: 148,
		cejArch: 11.0,
		occlusalY: 205,
		cuspTipU: 0.04,
		cuspTipDrop: 7.5,
		cusps: [{ u: 0.04, depth: 1.0, w: 0.66 }],
		lingualCusps: [{ u: -0.18, yOffset: -4.5, w: 0.46, h: 12 }],
		lobes: 1,
		roots: [
			{
				layer: 0, // Palatal root recessed in depth
				rBase: 14.5,
				rApex: 4.2,
				spine: [
					{ x: 53, y: 144 },
					{ x: 56, y: 110 },
					{ x: 58, y: 78 },
					{ x: 59, y: 46 },
				],
			},
			{
				layer: 1, // Buccal root in foreground
				rBase: 15.8,
				rApex: 4.4,
				spine: [
					{ x: 47, y: 145 },
					{ x: 44, y: 112 },
					{ x: 42.5, y: 80 },
					{ x: 43.5, y: 49 },
				],
			},
		],
		trunkBlend: 10,
	},
	{
		id: "15",
		isUpper: true,
		isPediatric: false,
		kind: "premolar",
		crownHalfW: 28.0,
		cervixHalfW: 21.2,
		cejEdgeY: 148,
		cejArch: 10.5,
		occlusalY: 204,
		cuspTipU: 0.02,
		cuspTipDrop: 6.2,
		cusps: [{ u: 0.02, depth: 0.96, w: 0.68 }],
		lingualCusps: [{ u: -0.14, yOffset: -3.5, w: 0.48, h: 11 }],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 17.5,
				rApex: 4.8,
				spine: [
					{ x: 50, y: 145 },
					{ x: 50.2, y: 110 },
					{ x: 51.5, y: 76 },
					{ x: 54.0, y: 47 },
				],
			},
		],
		trunkBlend: 5,
	},
	{
		id: "16",
		isUpper: true,
		isPediatric: false,
		kind: "molar_upper",
		crownHalfW: 38.5,
		cervixHalfW: 31.0,
		cejEdgeY: 149,
		cejArch: 8.5,
		occlusalY: 204,
		cuspValleyDepth: 3.4, // gentle anatomical valley, NO butt-cleft!
		cusps: [
			{ u: -0.44, depth: 1.0, w: 0.48 },
			{ u: 0.42, depth: 0.94, w: 0.46 },
		],
		lingualCusps: [
			{ u: -0.18, yOffset: -3.8, w: 0.36, h: 12 },
			{ u: 0.22, yOffset: -4.2, w: 0.32, h: 11 },
		],
		lobes: 2,
		roots: [
			{
				layer: 0, // Palatal root: longest, recessed z=0.45
				rBase: 17.5,
				rApex: 5.4,
				spine: [
					{ x: 50, y: 142 },
					{ x: 50, y: 108 },
					{ x: 50.5, y: 74 },
					{ x: 51.5, y: 44 },
				],
			},
			{
				layer: 1, // MB root: slender, gentle distal curve
				rBase: 14.5,
				rApex: 4.0,
				spine: [
					{ x: 31, y: 144 },
					{ x: 25, y: 116 },
					{ x: 23.5, y: 84 },
					{ x: 27.5, y: 54 },
				],
			},
			{
				layer: 1, // DB root: slender, straighter
				rBase: 13.8,
				rApex: 3.8,
				spine: [
					{ x: 69, y: 144 },
					{ x: 74.5, y: 116 },
					{ x: 75.5, y: 86 },
					{ x: 74.0, y: 58 },
				],
			},
		],
		trunkBlend: 13,
	},
	{
		id: "17",
		isUpper: true,
		isPediatric: false,
		kind: "molar_upper",
		crownHalfW: 36.0,
		cervixHalfW: 29.0,
		cejEdgeY: 149,
		cejArch: 8.0,
		occlusalY: 203,
		cuspValleyDepth: 3.0,
		cusps: [
			{ u: -0.42, depth: 0.98, w: 0.48 },
			{ u: 0.42, depth: 0.9, w: 0.44 },
		],
		lingualCusps: [{ u: -0.1, yOffset: -3.5, w: 0.36, h: 11 }],
		lobes: 2,
		roots: [
			{
				layer: 0,
				rBase: 16.0,
				rApex: 4.8,
				spine: [
					{ x: 50, y: 142 },
					{ x: 51, y: 110 },
					{ x: 52.5, y: 78 },
					{ x: 54.5, y: 50 },
				],
			},
			{
				layer: 1,
				rBase: 13.8,
				rApex: 3.8,
				spine: [
					{ x: 33, y: 144 },
					{ x: 28.5, y: 116 },
					{ x: 28.0, y: 86 },
					{ x: 32.5, y: 58 },
				],
			},
			{
				layer: 1,
				rBase: 13.0,
				rApex: 3.6,
				spine: [
					{ x: 67, y: 144 },
					{ x: 71.0, y: 118 },
					{ x: 72.0, y: 88 },
					{ x: 71.5, y: 62 },
				],
			},
		],
		trunkBlend: 12,
	},
	{
		id: "18",
		isUpper: true,
		isPediatric: false,
		kind: "molar_upper",
		crownHalfW: 33.0,
		cervixHalfW: 26.5,
		cejEdgeY: 149,
		cejArch: 7.5,
		occlusalY: 202,
		cuspValleyDepth: 2.5,
		cusps: [
			{ u: -0.38, depth: 0.94, w: 0.48 },
			{ u: 0.38, depth: 0.86, w: 0.44 },
		],
		lingualCusps: [],
		lobes: 2,
		roots: [
			{
				layer: 0,
				rBase: 14.5,
				rApex: 4.6,
				spine: [
					{ x: 51, y: 143 },
					{ x: 53, y: 114 },
					{ x: 55.5, y: 88 },
					{ x: 58.0, y: 65 },
				],
			},
			{
				layer: 1,
				rBase: 13.5,
				rApex: 4.0,
				spine: [
					{ x: 37, y: 144 },
					{ x: 35.5, y: 118 },
					{ x: 38.0, y: 92 },
					{ x: 43.0, y: 68 },
				],
			},
			{
				layer: 1,
				rBase: 13.0,
				rApex: 3.8,
				spine: [
					{ x: 63, y: 144 },
					{ x: 65.5, y: 118 },
					{ x: 65.5, y: 92 },
					{ x: 64.0, y: 70 },
				],
			},
		],
		trunkBlend: 14,
	},

	// ================= LOWER PERMANENT (Q4: 41..48; mirrored for Q3: 31..38) =================
	{
		id: "41",
		isUpper: false,
		isPediatric: false,
		kind: "incisor",
		crownHalfW: 19.5,
		cervixHalfW: 14.2,
		cejEdgeY: 66,
		cejArch: 10.5, // parabolic CEJ dip toward apex -> vertex at Y=76.5
		occlusalY: 16,
		mesialCornerSharp: 0.94,
		distalCornerRound: 0.88,
		incisalTilt: 0.0,
		cusps: [
			{ u: -0.45, depth: 0.85, w: 0.42 },
			{ u: 0.0, depth: 0.92, w: 0.44 },
			{ u: 0.45, depth: 0.85, w: 0.42 },
		],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 12.6,
				rApex: 3.4,
				spine: [
					{ x: 50, y: 68 },
					{ x: 50, y: 98 },
					{ x: 50.2, y: 126 },
					{ x: 50.5, y: 150 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "42",
		isUpper: false,
		isPediatric: false,
		kind: "incisor",
		crownHalfW: 20.8,
		cervixHalfW: 15.0,
		cejEdgeY: 66,
		cejArch: 10.5,
		occlusalY: 16,
		mesialCornerSharp: 0.88,
		distalCornerRound: 0.65,
		incisalTilt: 1.0,
		cusps: [
			{ u: -0.45, depth: 0.85, w: 0.42 },
			{ u: 0.0, depth: 0.92, w: 0.44 },
			{ u: 0.45, depth: 0.8, w: 0.4 },
		],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 13.4,
				rApex: 3.6,
				spine: [
					{ x: 50, y: 68 },
					{ x: 50.2, y: 98 },
					{ x: 51.0, y: 126 },
					{ x: 52.5, y: 151 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "43",
		isUpper: false,
		isPediatric: false,
		kind: "canine",
		crownHalfW: 24.0,
		cervixHalfW: 17.8,
		cejEdgeY: 67,
		cejArch: 12.0,
		occlusalY: 13,
		mesialCornerSharp: 0.55,
		distalCornerRound: 0.5,
		incisalTilt: 1.4,
		cuspTipU: 0.08,
		cuspTipDrop: 8.5,
		cusps: [{ u: 0.06, depth: 0.98, w: 0.62 }],
		lingualCusps: [],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 16.0,
				rApex: 4.3,
				spine: [
					{ x: 50, y: 69 },
					{ x: 50.2, y: 100 },
					{ x: 51.0, y: 130 },
					{ x: 52.5, y: 158 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "44",
		isUpper: false,
		isPediatric: false,
		kind: "premolar",
		crownHalfW: 27.2,
		cervixHalfW: 20.0,
		cejEdgeY: 66,
		cejArch: 10.5,
		occlusalY: 15,
		cuspTipU: 0.06,
		cuspTipDrop: 7.2,
		cusps: [{ u: 0.06, depth: 0.98, w: 0.66 }],
		lingualCusps: [{ u: -0.14, yOffset: -3.0, w: 0.42, h: 10 }],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 16.5,
				rApex: 4.2,
				spine: [
					{ x: 50, y: 68 },
					{ x: 50.2, y: 98 },
					{ x: 51.2, y: 126 },
					{ x: 53.5, y: 153 },
				],
			},
		],
		trunkBlend: 5,
	},
	{
		id: "45",
		isUpper: false,
		isPediatric: false,
		kind: "premolar",
		crownHalfW: 28.2,
		cervixHalfW: 21.0,
		cejEdgeY: 66,
		cejArch: 10.0,
		occlusalY: 16,
		cuspTipU: 0.02,
		cuspTipDrop: 5.8,
		cusps: [{ u: 0.02, depth: 0.96, w: 0.68 }],
		lingualCusps: [{ u: -0.18, yOffset: -3.5, w: 0.46, h: 10 }],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 17.2,
				rApex: 4.5,
				spine: [
					{ x: 50, y: 68 },
					{ x: 50.5, y: 98 },
					{ x: 51.8, y: 126 },
					{ x: 54.0, y: 153 },
				],
			},
		],
		trunkBlend: 5,
	},
	{
		id: "46",
		isUpper: false,
		isPediatric: false,
		kind: "molar_lower",
		crownHalfW: 38.8,
		cervixHalfW: 31.2,
		cejEdgeY: 67,
		cejArch: 8.5,
		occlusalY: 17,
		cuspValleyDepth: 2.8,
		cusps: [
			{ u: -0.54, depth: 0.98, w: 0.36 },
			{ u: 0.04, depth: 1.0, w: 0.38 },
			{ u: 0.62, depth: 0.84, w: 0.32 },
		],
		lingualCusps: [
			{ u: -0.34, yOffset: -4.2, w: 0.34, h: 12 },
			{ u: 0.3, yOffset: -3.6, w: 0.34, h: 11 },
		],
		lobes: 3,
		roots: [
			{
				layer: 1, // Mesial root: slightly broader, smooth distal curve (NOT horseshoe!)
				rBase: 16.0,
				rApex: 4.4,
				spine: [
					{ x: 32, y: 69 },
					{ x: 26.5, y: 96 },
					{ x: 26.0, y: 126 },
					{ x: 31.0, y: 155 },
				],
			},
			{
				layer: 1, // Distal root: slender and straighter
				rBase: 14.5,
				rApex: 4.1,
				spine: [
					{ x: 68, y: 69 },
					{ x: 72.5, y: 96 },
					{ x: 73.5, y: 124 },
					{ x: 74.5, y: 151 },
				],
			},
		],
		trunkBlend: 11,
	},
	{
		id: "47",
		isUpper: false,
		isPediatric: false,
		kind: "molar_lower",
		crownHalfW: 36.2,
		cervixHalfW: 29.2,
		cejEdgeY: 67,
		cejArch: 8.0,
		occlusalY: 18,
		cuspValleyDepth: 2.8,
		cusps: [
			{ u: -0.44, depth: 0.98, w: 0.46 },
			{ u: 0.44, depth: 0.92, w: 0.44 },
		],
		lingualCusps: [
			{ u: -0.26, yOffset: -3.6, w: 0.34, h: 11 },
			{ u: 0.28, yOffset: -3.4, w: 0.32, h: 10 },
		],
		lobes: 2,
		roots: [
			{
				layer: 1,
				rBase: 15.0,
				rApex: 4.2,
				spine: [
					{ x: 34, y: 69 },
					{ x: 30.5, y: 96 },
					{ x: 31.5, y: 124 },
					{ x: 36.5, y: 150 },
				],
			},
			{
				layer: 1,
				rBase: 14.0,
				rApex: 4.0,
				spine: [
					{ x: 66, y: 69 },
					{ x: 69.0, y: 96 },
					{ x: 70.5, y: 122 },
					{ x: 72.5, y: 148 },
				],
			},
		],
		trunkBlend: 11,
	},
	{
		id: "48",
		isUpper: false,
		isPediatric: false,
		kind: "molar_lower",
		crownHalfW: 33.0,
		cervixHalfW: 26.8,
		cejEdgeY: 68,
		cejArch: 7.5,
		occlusalY: 20,
		cuspValleyDepth: 2.4,
		cusps: [
			{ u: -0.4, depth: 0.92, w: 0.46 },
			{ u: 0.4, depth: 0.86, w: 0.44 },
		],
		lingualCusps: [],
		lobes: 2,
		roots: [
			{
				layer: 1,
				rBase: 14.2,
				rApex: 4.2,
				spine: [
					{ x: 38, y: 70 },
					{ x: 37.0, y: 96 },
					{ x: 40.0, y: 120 },
					{ x: 46.5, y: 142 },
				],
			},
			{
				layer: 1,
				rBase: 13.5,
				rApex: 4.0,
				spine: [
					{ x: 62, y: 70 },
					{ x: 64.0, y: 96 },
					{ x: 64.5, y: 119 },
					{ x: 64.0, y: 140 },
				],
			},
		],
		trunkBlend: 13,
	},

	// ================= PEDIATRIC UPPER (Q5: 51..55; mirrored for Q6: 61..65) =================
	{
		id: "51",
		isUpper: true,
		isPediatric: true,
		kind: "incisor",
		crownHalfW: 26.5,
		cervixHalfW: 20.0,
		cejEdgeY: 156,
		cejArch: 10.5,
		occlusalY: 205,
		mesialCornerSharp: 0.82,
		distalCornerRound: 0.56,
		incisalTilt: -0.8,
		cusps: [{ u: 0, depth: 0.95, w: 0.72 }],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 16.5,
				rApex: 4.2,
				spine: [
					{ x: 50, y: 152 },
					{ x: 50, y: 122 },
					{ x: 50.5, y: 96 },
					{ x: 51.0, y: 72 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "52",
		isUpper: true,
		isPediatric: true,
		kind: "incisor",
		crownHalfW: 22.5,
		cervixHalfW: 16.8,
		cejEdgeY: 157,
		cejArch: 9.5,
		occlusalY: 202,
		mesialCornerSharp: 0.72,
		distalCornerRound: 0.68,
		incisalTilt: -1.8,
		cusps: [{ u: 0, depth: 0.92, w: 0.7 }],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 14.0,
				rApex: 3.6,
				spine: [
					{ x: 50, y: 153 },
					{ x: 50.2, y: 124 },
					{ x: 51.0, y: 98 },
					{ x: 53.0, y: 76 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "53",
		isUpper: true,
		isPediatric: true,
		kind: "canine",
		crownHalfW: 25.0,
		cervixHalfW: 18.8,
		cejEdgeY: 156,
		cejArch: 11.0,
		occlusalY: 207,
		cuspTipU: 0.04,
		cuspTipDrop: 8.5,
		cusps: [{ u: 0.04, depth: 0.98, w: 0.62 }],
		lingualCusps: [],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 15.8,
				rApex: 4.0,
				spine: [
					{ x: 50, y: 152 },
					{ x: 50.2, y: 118 },
					{ x: 51.0, y: 86 },
					{ x: 52.5, y: 58 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "54",
		isUpper: true,
		isPediatric: true,
		kind: "molar_upper",
		crownHalfW: 32.0,
		cervixHalfW: 24.5,
		cejEdgeY: 156,
		cejArch: 7.5,
		occlusalY: 203,
		cuspValleyDepth: 2.6,
		cusps: [
			{ u: -0.4, depth: 0.96, w: 0.48 },
			{ u: 0.4, depth: 0.9, w: 0.46 },
		],
		lingualCusps: [{ u: -0.1, yOffset: -3.0, w: 0.36, h: 10 }],
		lobes: 2,
		roots: [
			{
				layer: 0,
				rBase: 13.0,
				rApex: 3.8,
				spine: [
					{ x: 50, y: 150 },
					{ x: 50, y: 122 },
					{ x: 50.5, y: 94 },
					{ x: 51.0, y: 66 },
				],
			},
			{
				layer: 1, // Widely flaring pediatric molar roots for permanent tooth germ!
				rBase: 11.8,
				rApex: 3.2,
				spine: [
					{ x: 32, y: 152 },
					{ x: 20, y: 126 },
					{ x: 16, y: 98 },
					{ x: 20, y: 72 },
				],
			},
			{
				layer: 1,
				rBase: 11.4,
				rApex: 3.2,
				spine: [
					{ x: 68, y: 152 },
					{ x: 80, y: 126 },
					{ x: 84, y: 98 },
					{ x: 80, y: 74 },
				],
			},
		],
		trunkBlend: 8,
	},
	{
		id: "55",
		isUpper: true,
		isPediatric: true,
		kind: "molar_upper",
		crownHalfW: 35.0,
		cervixHalfW: 27.0,
		cejEdgeY: 156,
		cejArch: 7.5,
		occlusalY: 203,
		cuspValleyDepth: 2.8,
		cusps: [
			{ u: -0.42, depth: 0.98, w: 0.48 },
			{ u: 0.42, depth: 0.92, w: 0.46 },
		],
		lingualCusps: [{ u: -0.14, yOffset: -3.2, w: 0.36, h: 10 }],
		lobes: 2,
		roots: [
			{
				layer: 0,
				rBase: 13.8,
				rApex: 4.0,
				spine: [
					{ x: 50, y: 150 },
					{ x: 50, y: 120 },
					{ x: 50.5, y: 92 },
					{ x: 51.0, y: 64 },
				],
			},
			{
				layer: 1,
				rBase: 12.2,
				rApex: 3.4,
				spine: [
					{ x: 30, y: 152 },
					{ x: 18, y: 124 },
					{ x: 14, y: 96 },
					{ x: 19, y: 70 },
				],
			},
			{
				layer: 1,
				rBase: 11.8,
				rApex: 3.4,
				spine: [
					{ x: 70, y: 152 },
					{ x: 82, y: 124 },
					{ x: 86, y: 96 },
					{ x: 81, y: 72 },
				],
			},
		],
		trunkBlend: 8,
	},

	// ================= PEDIATRIC LOWER (Q8: 81..85; mirrored for Q7: 71..75) =================
	{
		id: "81",
		isUpper: false,
		isPediatric: true,
		kind: "incisor",
		crownHalfW: 19.0,
		cervixHalfW: 14.0,
		cejEdgeY: 59,
		cejArch: 8.5,
		occlusalY: 17,
		mesialCornerSharp: 0.85,
		distalCornerRound: 0.82,
		incisalTilt: 0.0,
		cusps: [{ u: 0, depth: 0.9, w: 0.72 }],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 12.0,
				rApex: 3.2,
				spine: [
					{ x: 50, y: 61 },
					{ x: 50, y: 88 },
					{ x: 50.2, y: 114 },
					{ x: 50.4, y: 134 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "82",
		isUpper: false,
		isPediatric: true,
		kind: "incisor",
		crownHalfW: 20.0,
		cervixHalfW: 14.6,
		cejEdgeY: 59,
		cejArch: 8.5,
		occlusalY: 17,
		mesialCornerSharp: 0.82,
		distalCornerRound: 0.68,
		incisalTilt: 0.8,
		cusps: [{ u: 0, depth: 0.9, w: 0.7 }],
		lingualCusps: [],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 12.6,
				rApex: 3.4,
				spine: [
					{ x: 50, y: 61 },
					{ x: 50.2, y: 88 },
					{ x: 50.8, y: 114 },
					{ x: 52.0, y: 135 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "83",
		isUpper: false,
		isPediatric: true,
		kind: "canine",
		crownHalfW: 23.0,
		cervixHalfW: 17.2,
		cejEdgeY: 60,
		cejArch: 10.0,
		occlusalY: 15,
		cuspTipU: 0.04,
		cuspTipDrop: 7.2,
		cusps: [{ u: 0.04, depth: 0.96, w: 0.62 }],
		lingualCusps: [],
		lobes: 1,
		roots: [
			{
				layer: 1,
				rBase: 14.5,
				rApex: 3.8,
				spine: [
					{ x: 50, y: 62 },
					{ x: 50.2, y: 92 },
					{ x: 50.8, y: 120 },
					{ x: 52.0, y: 144 },
				],
			},
		],
		trunkBlend: 4,
	},
	{
		id: "84",
		isUpper: false,
		isPediatric: true,
		kind: "molar_lower",
		crownHalfW: 32.0,
		cervixHalfW: 24.5,
		cejEdgeY: 60,
		cejArch: 7.5,
		occlusalY: 18,
		cuspValleyDepth: 2.4,
		cusps: [
			{ u: -0.42, depth: 0.95, w: 0.46 },
			{ u: 0.42, depth: 0.88, w: 0.44 },
		],
		lingualCusps: [{ u: -0.2, yOffset: -3.0, w: 0.34, h: 10 }],
		lobes: 2,
		roots: [
			{
				layer: 1,
				rBase: 12.5,
				rApex: 3.4,
				spine: [
					{ x: 32, y: 62 },
					{ x: 20, y: 88 },
					{ x: 17, y: 114 },
					{ x: 22, y: 138 },
				],
			},
			{
				layer: 1,
				rBase: 12.0,
				rApex: 3.3,
				spine: [
					{ x: 68, y: 62 },
					{ x: 80, y: 88 },
					{ x: 83, y: 114 },
					{ x: 78, y: 136 },
				],
			},
		],
		trunkBlend: 8,
	},
	{
		id: "85",
		isUpper: false,
		isPediatric: true,
		kind: "molar_lower",
		crownHalfW: 35.5,
		cervixHalfW: 27.5,
		cejEdgeY: 60,
		cejArch: 7.5,
		occlusalY: 18,
		cuspValleyDepth: 2.6,
		cusps: [
			{ u: -0.5, depth: 0.96, w: 0.36 },
			{ u: 0.04, depth: 0.98, w: 0.38 },
			{ u: 0.56, depth: 0.84, w: 0.32 },
		],
		lingualCusps: [
			{ u: -0.28, yOffset: -3.4, w: 0.34, h: 10 },
			{ u: 0.28, yOffset: -3.0, w: 0.32, h: 9 },
		],
		lobes: 3,
		roots: [
			{
				layer: 1,
				rBase: 13.0,
				rApex: 3.6,
				spine: [
					{ x: 30, y: 62 },
					{ x: 18, y: 90 },
					{ x: 15, y: 116 },
					{ x: 21, y: 140 },
				],
			},
			{
				layer: 1,
				rBase: 12.4,
				rApex: 3.5,
				spine: [
					{ x: 70, y: 62 },
					{ x: 82, y: 90 },
					{ x: 85, y: 116 },
					{ x: 79, y: 138 },
				],
			},
		],
		trunkBlend: 8,
	},
];

/**
 * Evaluate the crown's CEJ Y coordinate for lateral coordinate u in [-1.2, 1.2].
 */
function evalCejY(spec, u) {
	const arch = Math.max(0, 1 - u * u);
	const sign = spec.isUpper ? -1 : 1; // upper arches upward toward apex; lower arches downward toward apex
	return spec.cejEdgeY + sign * spec.cejArch * Math.pow(arch, 0.85);
}

/**
 * Evaluate the crown's occlusal / incisal boundary Y coordinate for lateral coordinate u in [-1, 1].
 */
function evalOcclusalY(spec, u) {
	const dir = spec.isUpper ? 1 : -1; // +1 = occlusal is downward (larger Y); -1 = occlusal is upward (smaller Y)
	const cu = clamp(u, -1, 1);

	if (spec.kind === "incisor") {
		const tilt = (spec.incisalTilt ?? 0) * cu;
		// Subtle anatomical corner rounding (mesial sharper, distal softer)
		const mesialCorner = cu < -0.58 ? Math.pow((-cu - 0.58) / 0.42, 2.2) * (1 - (spec.mesialCornerSharp ?? 0.85)) * 12 : 0;
		const distalCorner = cu > 0.48 ? Math.pow((cu - 0.48) / 0.52, 2.0) * (spec.distalCornerRound ?? 0.45) * 14 : 0;
		// Delicate mamelon wave (barely perceptible organic edge, not cartoon teeth)
		const mamelon = Math.cos(cu * Math.PI * 3) * 0.55;
		return spec.occlusalY + tilt - dir * (mesialCorner + distalCorner - mamelon);
	}

	if (spec.kind === "canine" || spec.kind === "premolar") {
		const tipU = spec.cuspTipU ?? 0.04;
		const drop = spec.cuspTipDrop ?? 7.5;
		const d = Math.abs(cu - tipU);
		// Smooth cusp slopes (mesial slope slightly shorter, distal slightly longer)
		const slopePower = cu < tipU ? 1.55 : 1.45;
		const offset = drop * Math.pow(clamp(d / 1.05, 0, 1), slopePower);
		const shoulderRound = Math.pow(Math.abs(cu), 3.6) * 4.5;
		return spec.occlusalY - dir * (offset + shoulderRound);
	}

	// Molars: smooth multi-cusp domes with shallow anatomical valleys (zero sharp V-notches!)
	let cuspMax = 0;
	for (const c of spec.cusps) {
		const d = (cu - c.u) / c.w;
		const lobe = c.depth * Math.exp(-d * d * 1.45);
		if (lobe > cuspMax) cuspMax = lobe;
	}
	const valley = (1 - cuspMax) * (spec.cuspValleyDepth ?? 3.0);
	const cornerDrop = Math.pow(Math.abs(cu), 4.2) * 8.5;
	return spec.occlusalY - dir * (valley + cornerDrop);
}

/**
 * Evaluate half-width of the crown at normalized crown height s in [0, 1] (0 = CEJ, 1 = occlusal).
 * Creates realistic bulbous equator (widest at 55-72% from CEJ) tapering cleanly into the cervix — NO bricks!
 */
function evalCrownHalfW(spec, s) {
	const sc = clamp(s, 0, 1);
	const wCervix = spec.cervixHalfW;
	const wMax = spec.crownHalfW;
	// Cervical flare from CEJ to equator, then subtle occlusal convergence
	const equatorPos = spec.kind === "incisor" ? 0.72 : spec.kind === "canine" ? 0.52 : 0.58;
	const bulge =
		sc <= equatorPos
			? smoothstep(0, equatorPos, sc)
			: 1 - (spec.kind === "incisor" ? 0.04 : 0.14) * Math.pow((sc - equatorPos) / (1 - equatorPos), 1.6);
	return lerp(wCervix, wMax, Math.pow(bulge, 0.72));
}

/**
 * Bake one vestibular 200x436 WebP sprite from 400x872 @4x heightfield.
 */
async function bakeVestibularTooth(spec) {
	const sampledRoots = spec.roots.map((r) => sampleRootSpine(r, 42));

	// Float buffers at 4x resolution
	const nPx = BAKE_W * BAKE_H;
	const heightBuf = new Float32Array(nPx);
	const alphaBuf = new Float32Array(nPx);
	const enamelMask = new Float32Array(nPx); // 1 = enamel, 0 = root cement
	const depthLayer = new Float32Array(nPx); // 1 = foreground, 0.45 = palatal/lingual background
	const aoBuf = new Float32Array(nPx);
	const incisalMask = new Float32Array(nPx);
	const cejProximity = new Float32Array(nPx);
	const fissureMask = new Float32Array(nPx);

	const dir = spec.isUpper ? 1 : -1;

	for (let py = 0; py < BAKE_H; py++) {
		const y = (py + 0.5) / BAKE_SCALE;
		for (let px = 0; px < BAKE_W; px++) {
			const x = (px + 0.5) / BAKE_SCALE;
			const idx = py * BAKE_W + px;

			// 1. Evaluate Foreground & Background Roots
			let fgRootSdf = 999;
			let fgRootZ = 0;
			let fgRootT = 0;
			let fgRootSignedU = 0;
			let fgRootCount = 0;
			let minSecondFgSdf = 999;

			let bgRootSdf = 999;
			let bgRootZ = 0;
			let bgRootT = 0;

			for (const r of sampledRoots) {
				const ev = evalRootField(x, y, r);
				const localZ = ev.normD < 1.15 ? Math.pow(Math.max(0, 1 - Math.min(1, ev.normD) ** 2), 0.52) : 0;
				// Subtle longitudinal developmental root depression (sulcus longitudinalis)
				const sulcus =
					ev.normD < 0.95
						? 0.055 * Math.exp(-Math.pow((ev.signedU - 0.05) / 0.28, 2)) * Math.sin(clamp(ev.t, 0, 1) * Math.PI)
						: 0;
				const zVal = Math.max(0, localZ - sulcus);

				if (r.layer === 1) {
					if (ev.sdf < fgRootSdf) {
						minSecondFgSdf = fgRootSdf;
						fgRootSdf = ev.sdf;
						fgRootT = ev.t;
						fgRootSignedU = ev.signedU;
					} else if (ev.sdf < minSecondFgSdf) {
						minSecondFgSdf = ev.sdf;
					}
					fgRootZ = Math.max(fgRootZ, zVal);
					fgRootCount++;
				} else {
					if (ev.sdf < bgRootSdf) {
						bgRootSdf = ev.sdf;
						bgRootT = ev.t;
					}
					bgRootZ = Math.max(bgRootZ, zVal);
				}
			}

			// Smooth-min root trunk fusion for multi-root foreground
			if (fgRootCount >= 2 && minSecondFgSdf < 24 && fgRootSdf < 24) {
				const fused = smin(fgRootSdf, minSecondFgSdf, spec.trunkBlend);
				if (fused < fgRootSdf) {
					fgRootSdf = fused;
					fgRootZ = Math.max(fgRootZ, smoothstep(2.0, -7.0, fused) * 0.72);
				}
			}

			// Furcation ambient occlusion when near the saddle between roots
			let furcationAo = 1.0;
			if (fgRootCount >= 2 && minSecondFgSdf < 12 && fgRootSdf < 6) {
				const crotchProx = Math.exp(-Math.pow(Math.abs(fgRootSdf - minSecondFgSdf) / 5.5, 2));
				furcationAo *= 1 - 0.34 * crotchProx * smoothstep(10, -2, minSecondFgSdf);
			}
			// Cast shadow from foreground roots onto recessed palatal root
			let palatalShadow = 1.0;
			if (bgRootSdf < 2 && fgRootSdf > -0.5) {
				palatalShadow = 1 - 0.38 * Math.exp(-Math.pow(Math.max(0, fgRootSdf) / 6.5, 1.4));
			}

			// 2. Evaluate Crown (foreground) & Recessed Lingual/Palatal Cusp silhouettes (background)
			const cejCenterY = evalCejY(spec, 0);
			const approxSpan = Math.abs(spec.occlusalY - cejCenterY) + 1e-4;
			const rawS = ((y - cejCenterY) * dir) / approxSpan;

			// Compute lateral u relative to crown half-width at this vertical level
			const halfW = evalCrownHalfW(spec, clamp(rawS, 0, 1));
			const u = (x - 50) / (halfW + 1e-4);
			const cejYHere = evalCejY(spec, clamp(u, -1.05, 1.05));
			const occYHere = evalOcclusalY(spec, clamp(u, -1.05, 1.05));

			const dCej = (cejYHere - y) * dir; // <= 0 inside crown (past CEJ toward occlusal)
			const dOcc = (y - occYHere) * dir; // <= 0 inside crown (before occlusal edge)
			const dSide = (Math.abs(x - 50) - halfW); // <= 0 inside crown width

			// Smooth rounded rectangle/capsule SDF for crown
			const outX = Math.max(0, dSide);
			const outY = Math.max(0, Math.max(dCej, dOcc));
			const inDist = Math.min(0, Math.max(dSide, Math.max(dCej, dOcc)));
			// Soft corner rounding only near occlusal/cervical corners
			const crownSdf = Math.hypot(outX, outY) + inDist;

			// Evaluate recessed lingual/palatal cusps peeking behind occlusal contour
			let bgCuspSdf = 999;
			let bgCuspZ = 0;
			for (const lc of spec.lingualCusps) {
				const lcx = 50 + lc.u * spec.crownHalfW;
				const lcy = spec.occlusalY + dir * (lc.yOffset ?? -3.5) - dir * 5.0;
				const rx = lc.w * spec.crownHalfW;
				const ry = lc.h;
				const nx = (x - lcx) / rx;
				const ny = (y - lcy) / ry;
				const d = Math.hypot(nx, ny);
				const sdf = (d - 1.0) * Math.min(rx, ry);
				if (sdf < bgCuspSdf) {
					bgCuspSdf = sdf;
					bgCuspZ = d < 1 ? Math.pow(Math.max(0, 1 - d * d), 0.55) * 0.65 : 0;
				}
			}

			// 3. Crown 3D heightfield sculpture (cylindrical dome + developmental lobes + cusps + soft fissures)
			let crownZ = 0;
			let crownFissure = 0;
			let incisalFactor = 0;
			if (crownSdf < 2.2) {
				const sNorm = clamp(((y - cejYHere) * dir) / Math.max(10, (occYHere - cejYHere) * dir), 0, 1);
				const uClamped = clamp(u, -1, 1);
				// Cylindrical labial/buccal dome
				const radialDome = Math.pow(Math.max(0, 1 - uClamped * uClamped * 0.96), 0.52);
				// Longitudinal arch: prominent cervical/middle convexity tapering gently toward incisal edge
				const longArch =
					0.58 +
					0.42 * Math.sin(Math.pow(sNorm, 0.72) * Math.PI * 0.88 + 0.12) +
					0.12 * Math.exp(-Math.pow((sNorm - 0.24) / 0.22, 2)); // buccal cervical ridge!

				let relief = 0;
				if (spec.kind === "incisor") {
					// 3 gentle vertical labial developmental lobes + subtle horizontal perikymata
					const lobeWave = 0.042 * Math.cos(uClamped * Math.PI * 2.6) * smoothstep(0.08, 0.65, sNorm);
					const perikymata = 0.007 * Math.sin(sNorm * 28.0) * smoothstep(0.15, 0.85, sNorm);
					relief = lobeWave + perikymata;
					incisalFactor = smoothstep(0.76, 0.99, sNorm);
				} else if (spec.kind === "canine" || spec.kind === "premolar") {
					// Prominent central labial/buccal ridge
					const tipU = spec.cuspTipU ?? 0.04;
					const ridge = 0.14 * Math.exp(-Math.pow((uClamped - tipU) / 0.34, 2)) * smoothstep(0.05, 0.75, sNorm);
					const mesialFossa = -0.03 * Math.exp(-Math.pow((uClamped + 0.52) / 0.24, 2)) * smoothstep(0.25, 0.85, sNorm);
					const distalFossa = -0.03 * Math.exp(-Math.pow((uClamped - 0.56) / 0.24, 2)) * smoothstep(0.25, 0.85, sNorm);
					relief = ridge + mesialFossa + distalFossa;
					incisalFactor = smoothstep(0.8, 0.99, sNorm);
				} else {
					// Molars: sculpted buccal cusp domes + gentle developmental buccal grooves (NO dark lines!)
					let cuspBump = 0;
					for (const c of spec.cusps) {
						const du = (uClamped - c.u) / (c.w * 0.88);
						const ds = (sNorm - 0.68) / 0.42;
						cuspBump = Math.max(cuspBump, c.depth * 0.16 * Math.exp(-(du * du + ds * ds * 0.75)));
					}
					// Soft vertical buccal developmental groove between cusps
					let groove = 0;
					if (spec.cusps.length === 2) {
						groove = 0.085 * Math.exp(-Math.pow(uClamped / 0.14, 2)) * smoothstep(0.32, 0.95, sNorm);
					} else if (spec.cusps.length === 3) {
						const g1 = Math.exp(-Math.pow((uClamped + 0.24) / 0.12, 2));
						const g2 = Math.exp(-Math.pow((uClamped - 0.34) / 0.12, 2));
						groove = 0.075 * (g1 + 0.75 * g2) * smoothstep(0.34, 0.95, sNorm);
					}
					relief = cuspBump - groove;
					crownFissure = clamp(groove * 6.5, 0, 1);
					incisalFactor = smoothstep(0.84, 0.99, sNorm) * 0.65;
				}

				// Soft edge bevel at crown perimeter for organic 3D thickness
				const edgeBevel = smoothstep(0.6, -5.5, crownSdf);
				crownZ = clamp((radialDome * longArch + relief) * (0.45 + 0.55 * edgeBevel), 0, 1.35);
			}

			// 4. Composite all layers with smooth AA alpha (Alpha Straight, zero harsh edges)
			const crownAlpha = smoothstep(0.55, -0.55, crownSdf);
			const fgRootAlpha = smoothstep(0.55, -0.55, fgRootSdf);
			const bgRootAlpha = smoothstep(0.55, -0.55, bgRootSdf);
			const bgCuspAlpha = smoothstep(0.55, -0.55, bgCuspSdf);

			// Total outer silhouette alpha
			const totalAlpha = 1 - (1 - crownAlpha) * (1 - fgRootAlpha) * (1 - bgRootAlpha) * (1 - bgCuspAlpha);
			alphaBuf[idx] = totalAlpha;

			if (totalAlpha > 0.001) {
				// CEJ feather transition band (smooth 4.5-unit enamel-over-root dissolve)
				const cejDist = (y - cejYHere) * dir;
				const cejFeather = smoothstep(-2.4, 3.6, cejDist);
				const isEnamel = clamp(crownAlpha * (fgRootAlpha > 0.1 ? cejFeather : 1.0), 0, 1);

				// Foreground vs background depth layer
				let zComposite = 0;
				let layerComposite = 1.0;
				let aoComposite = 1.0;

				// Start with background layers (palatal root & recessed lingual cusps)
				if (bgRootAlpha > 0.01) {
					zComposite = bgRootZ * 0.62;
					layerComposite = 0.45;
					aoComposite = palatalShadow;
				}
				if (bgCuspAlpha > 0.01) {
					zComposite = Math.max(zComposite, bgCuspZ * 0.72);
					layerComposite = lerp(layerComposite, 0.54, bgCuspAlpha);
					aoComposite = lerp(aoComposite, 0.86, bgCuspAlpha);
				}

				// Overlay foreground roots
				if (fgRootAlpha > 0.01) {
					const rootH = fgRootZ * 0.86;
					zComposite = lerp(zComposite, rootH, fgRootAlpha);
					layerComposite = lerp(layerComposite, 1.0, fgRootAlpha);
					aoComposite = lerp(aoComposite, furcationAo, fgRootAlpha);
				}

				// Overlay foreground enamel crown (slight anatomical step above root cementum)
				if (crownAlpha > 0.01) {
					const enamelH = crownZ * 1.08 + 0.06;
					zComposite = lerp(zComposite, enamelH, isEnamel);
					layerComposite = lerp(layerComposite, 1.0, isEnamel);
					// Subtle warm ambient shadow right at the cervical margin transition
					const cejCreaseAo = 1 - 0.09 * Math.exp(-Math.pow((cejDist - 0.8) / 2.6, 2));
					aoComposite = lerp(aoComposite, cejCreaseAo * (1 - 0.16 * crownFissure), isEnamel);
				}

				heightBuf[idx] = zComposite;
				enamelMask[idx] = isEnamel;
				depthLayer[idx] = layerComposite;
				aoBuf[idx] = aoComposite;
				incisalMask[idx] = incisalFactor * isEnamel;
				cejProximity[idx] = Math.exp(-Math.pow(cejDist / 16.0, 2));
				fissureMask[idx] = crownFissure * isEnamel;
			}
		}
	}

	// 5. Pass 1..5 Optical Shading -> Straight RGBA buffer at 4x
	const rgba = Buffer.alloc(nPx * 4);
	// Studio light setup: upper-left-front clinical softbox + warm bounce fill from opposite adjacent tooth
	const L1 = normalize3(-0.32, -0.42, 0.85);
	const L2 = normalize3(0.68, 0.16, 0.56); // bounce rim from adjacent tooth
	const V = { x: 0, y: 0, z: 1 };
	const H1 = normalize3(L1.x + V.x, L1.y + V.y, L1.z + V.z);
	const HSoft = normalize3(-0.14 + V.x, -0.24 + V.y, 0.96 + V.z);

	const enamelTop = spec.isPediatric ? [253, 251, 247] : [251, 247, 239];
	const enamelMid = spec.isPediatric ? [247, 243, 235] : [244, 236, 220];
	const enamelCej = spec.isPediatric ? [236, 224, 204] : [229, 207, 174];

	const rootCej = spec.isPediatric ? [232, 214, 188] : [232, 210, 175];
	const rootApex = spec.isPediatric ? [204, 178, 144] : [196, 162, 118];

	const cejCenterY = evalCejY(spec, 0);

	for (let py = 0; py < BAKE_H; py++) {
		const y = (py + 0.5) / BAKE_SCALE;
		for (let px = 0; px < BAKE_W; px++) {
			const idx = py * BAKE_W + px;
			const a = alphaBuf[idx];
			const outOff = idx * 4;
			if (a <= 0.001) {
				rgba[outOff] = 0;
				rgba[outOff + 1] = 0;
				rgba[outOff + 2] = 0;
				rgba[outOff + 3] = 0;
				continue;
			}

			// Sobel 3x3 normal from heightBuf (clamped at boundaries)
			const x0 = px > 0 ? px - 1 : px;
			const x2 = px < BAKE_W - 1 ? px + 1 : px;
			const y0 = py > 0 ? py - 1 : py;
			const y2 = py < BAKE_H - 1 ? py + 1 : py;

			const hTL = heightBuf[y0 * BAKE_W + x0];
			const hTC = heightBuf[y0 * BAKE_W + px];
			const hTR = heightBuf[y0 * BAKE_W + x2];
			const hML = heightBuf[py * BAKE_W + x0];
			const hMR = heightBuf[py * BAKE_W + x2];
			const hBL = heightBuf[y2 * BAKE_W + x0];
			const hBC = heightBuf[y2 * BAKE_W + px];
			const hBR = heightBuf[y2 * BAKE_W + x2];

			const dX = (hTR + 2 * hMR + hBR) - (hTL + 2 * hML + hBL);
			const dY = (hBL + 2 * hBC + hBR) - (hTL + 2 * hTC + hTR);

			const isEnamel = enamelMask[idx];
			const bumpStrength = lerp(7.5, 9.2, isEnamel);
			const N = normalize3(-dX * bumpStrength, -dY * bumpStrength, 1.0);

			// Pass 1: Cylindrical wrapped diffuse + warm rim bounce light (90-98% edge reflex)
			const ndl1 = N.x * L1.x + N.y * L1.y + N.z * L1.z;
			const wrapDiff = clamp((ndl1 + 0.42) / 1.42, 0, 1);
			const coreCurve = 0.54 + 0.46 * Math.pow(wrapDiff, 0.88);

			const ndl2 = Math.max(0, N.x * L2.x + N.y * L2.y + N.z * L2.z);
			const fresnel = Math.pow(1 - clamp(N.z, 0, 1), 2.35);
			const rimBounce = fresnel * (0.28 + 0.52 * ndl2);

			// Pass 2: Base Albedo + Subsurface Scattering + Incisal Opalescence Halo
			const cejProx = cejProximity[idx];
			const incisal = incisalMask[idx];

			// Enamel gradient: warm dentin glow at cervix -> ivory body -> pearlescent incisal halo
			let er = lerp(enamelMid[0], enamelCej[0], cejProx * 0.78);
			let eg = lerp(enamelMid[1], enamelCej[1], cejProx * 0.78);
			let eb = lerp(enamelMid[2], enamelCej[2], cejProx * 0.78);

			// Incisal opalescence halo: subtle translucent pearl tint just inside incisal edge
			const haloBand = Math.sin(clamp(incisal, 0, 1) * Math.PI);
			er = lerp(er, enamelTop[0], incisal * 0.65) - haloBand * 8;
			eg = lerp(eg, enamelTop[1], incisal * 0.65) - haloBand * 3;
			eb = lerp(eb, enamelTop[2], incisal * 0.65) + haloBand * 7;

			// Root cementum gradient (matte warm ivory-ochre + subtle longitudinal organic fiber variation)
			const rootDepth = clamp(((cejCenterY - y) * dir) / 96.0, 0, 1);
			const xSvg = (px + 0.5) / BAKE_SCALE;
			const cementMicro = 0.97 + 0.03 * Math.sin(xSvg * 1.9 + y * 0.14);
			const rr = lerp(rootCej[0], rootApex[0], rootDepth) * cementMicro;
			const rg = lerp(rootCej[1], rootApex[1], rootDepth) * cementMicro;
			const rb = lerp(rootCej[2], rootApex[2], rootDepth) * cementMicro;

			let baseR = lerp(rr, er, isEnamel);
			let baseG = lerp(rg, eg, isEnamel);
			let baseB = lerp(rb, eb, isEnamel);

			// Recessed palatal root / lingual cusp depth darkening (warm umber, never cold slate)
			const depthMul = lerp(0.74, 1.0, smoothstep(0.45, 1.0, depthLayer[idx]));
			const ao = aoBuf[idx];

			// Warm umber shadow tinting in core shadows & fissures
			const shadowWarmth = 1 - coreCurve;
			let litR = baseR * (coreCurve + shadowWarmth * 0.08) * depthMul * ao;
			let litG = baseG * (coreCurve + shadowWarmth * 0.03) * depthMul * ao;
			let litB = baseB * (coreCurve - shadowWarmth * 0.05) * depthMul * ao;

			// Warm fissure ambient occlusion (amber-umber, never gray/black)
			const fiss = fissureMask[idx];
			if (fiss > 0.01) {
				litR = lerp(litR, litR * 0.86, fiss * 0.55);
				litG = lerp(litG, litG * 0.80, fiss * 0.55);
				litB = lerp(litB, litB * 0.72, fiss * 0.55);
			}

			// Subsurface scattering warm scatter glow
			const sss = isEnamel * (0.06 + 0.08 * cejProx) * (0.5 + 0.5 * wrapDiff);
			litR += 255 * sss * 0.45;
			litG += 228 * sss * 0.36;
			litB += 186 * sss * 0.22;

			// Rim bounce light from adjacent tooth
			litR += 255 * rimBounce * (isEnamel ? 0.26 : 0.14) * depthMul;
			litG += 242 * rimBounce * (isEnamel ? 0.23 : 0.12) * depthMul;
			litB += 218 * rimBounce * (isEnamel ? 0.19 : 0.09) * depthMul;

			// Pass 3: Wet Enamel Softbox Specular Highlight vs Matte Root (0 specular on root!)
			if (isEnamel > 0.02 && depthLayer[idx] > 0.85) {
				const ndh1 = Math.max(0, N.x * H1.x + N.y * H1.y + N.z * H1.z);
				const ndhSoft = Math.max(0, N.x * HSoft.x + N.y * HSoft.y + N.z * HSoft.z);
				const specBroad = Math.pow(ndhSoft, 22) * 0.16;
				const specCrisp = Math.pow(ndh1, 86) * 0.34;
				const spec = (specBroad + specCrisp) * isEnamel * ao;
				litR += 255 * spec;
				litG += 253 * spec;
				litB += 248 * spec;
			}

			rgba[outOff] = clamp(Math.round(litR), 0, 255);
			rgba[outOff + 1] = clamp(Math.round(litG), 0, 255);
			rgba[outOff + 2] = clamp(Math.round(litB), 0, 255);
			rgba[outOff + 3] = clamp(Math.round(a * 255), 0, 255);
		}
	}

	// Pass 5: Straight-alpha edge color dilation (prevents white/black halo on dark/light themes after Lanczos downscale!)
	dilateTransparentRgb(rgba, BAKE_W, BAKE_H, 4);

	const outFile = path.join(OUTPUT_DIR, `t${spec.id}.webp`);
	await sharp(rgba, { raw: { width: BAKE_W, height: BAKE_H, channels: 4 } })
		.resize(OUT_W, OUT_H, { kernel: sharp.kernel.lanczos3 })
		.webp({ quality: 84, alphaQuality: 96, effort: 6 })
		.toFile(outFile);

	return outFile;
}

/**
 * Bake 128x128 occlusal WebP sprite (from 256x256 supersampled heightfield) for adult classes.
 */
async function bakeOcclusalTooth(spec) {
	const W = OCCL_BAKE;
	const H = OCCL_BAKE;
	const nPx = W * H;
	const heightBuf = new Float32Array(nPx);
	const alphaBuf = new Float32Array(nPx);
	const fissureBuf = new Float32Array(nPx);

	const rx = spec.kind.startsWith("molar") ? 0.42 : spec.kind === "premolar" ? 0.36 : 0.34;
	const ry = spec.kind.startsWith("molar") ? 0.38 : spec.kind === "premolar" ? 0.32 : 0.24;

	for (let py = 0; py < H; py++) {
		const ny = (py + 0.5) / H - 0.5;
		for (let px = 0; px < W; px++) {
			const nx = (px + 0.5) / W - 0.5;
			const idx = py * W + px;
			const u = nx / rx;
			const v = ny / ry;
			// Superellipse occlusal silhouette (rounded rhomboid/ovoid)
			const p = spec.kind.startsWith("molar") ? 2.6 : 2.1;
			const d = Math.pow(Math.pow(Math.abs(u), p) + Math.pow(Math.abs(v), p), 1 / p);
			const sdf = (d - 1.0) * W * Math.min(rx, ry);
			const a = smoothstep(1.2, -1.2, sdf);
			alphaBuf[idx] = a;
			if (a <= 0.001) continue;

			const baseDome = Math.pow(Math.max(0, 1 - d * d * 0.92), 0.45);
			let relief = 0;
			let fiss = 0;
			if (spec.kind.startsWith("molar")) {
				// 4-5 cusp mounds around central occlusal fossa
				const c1 = Math.exp(-((u + 0.42) ** 2 + (v + 0.4) ** 2) * 3.8);
				const c2 = Math.exp(-((u - 0.42) ** 2 + (v + 0.4) ** 2) * 3.8);
				const c3 = Math.exp(-((u + 0.4) ** 2 + (v - 0.42) ** 2) * 3.8);
				const c4 = Math.exp(-((u - 0.4) ** 2 + (v - 0.42) ** 2) * 3.8);
				const centralFossa = 0.22 * Math.exp(-(v * v * 16 + u * u * 2.2)) + 0.14 * Math.exp(-(u * u * 18 + v * v * 2.4));
				relief = 0.24 * (c1 + c2 + c3 + c4) - centralFossa;
				fiss = clamp(centralFossa * 3.8, 0, 1);
			} else if (spec.kind === "premolar") {
				const cB = Math.exp(-((v + 0.42) ** 2 * 4.2 + u * u * 2.4));
				const cL = Math.exp(-((v - 0.42) ** 2 * 4.6 + u * u * 2.6));
				const centralGroove = 0.18 * Math.exp(-(v * v * 22 + u * u * 3.0));
				relief = 0.22 * (cB + cL) - centralGroove;
				fiss = clamp(centralGroove * 4.2, 0, 1);
			} else {
				// Incisal/canine cingulum + marginal ridges
				const incisalRidge = 0.16 * Math.exp(-((v + 0.45) ** 2) * 5.0);
				const cingulum = 0.14 * Math.exp(-((v - 0.46) ** 2 * 4.5 + u * u * 2.8));
				const lingualFossa = 0.12 * Math.exp(-(v * v * 9.0 + u * u * 3.2));
				relief = incisalRidge + cingulum - lingualFossa;
				fiss = clamp(lingualFossa * 3.0, 0, 1);
			}
			heightBuf[idx] = clamp(baseDome * 0.78 + relief, 0, 1.3);
			fissureBuf[idx] = fiss;
		}
	}

	const rgba = Buffer.alloc(nPx * 4);
	const L1 = normalize3(-0.34, -0.44, 0.83);
	const H1 = normalize3(L1.x, L1.y, L1.z + 1);

	for (let py = 0; py < H; py++) {
		for (let px = 0; px < W; px++) {
			const idx = py * W + px;
			const a = alphaBuf[idx];
			const off = idx * 4;
			if (a <= 0.001) continue;
			const x0 = px > 0 ? px - 1 : px;
			const x2 = px < W - 1 ? px + 1 : px;
			const y0 = py > 0 ? py - 1 : py;
			const y2 = py < H - 1 ? py + 1 : py;
			const dX = heightBuf[py * W + x2] - heightBuf[py * W + x0];
			const dY = heightBuf[y2 * W + px] - heightBuf[y0 * W + px];
			const N = normalize3(-dX * 9.5, -dY * 9.5, 1.0);

			const diff = clamp((N.x * L1.x + N.y * L1.y + N.z * L1.z + 0.4) / 1.4, 0, 1);
			const ndh = Math.max(0, N.x * H1.x + N.y * H1.y + N.z * H1.z);
			const specVal = Math.pow(ndh, 52) * 0.28;
			const fiss = fissureBuf[idx];
			const ao = 1 - fiss * 0.26;
			const shade = (0.56 + 0.44 * diff) * ao;

			rgba[off] = clamp(Math.round((246 * shade + 255 * specVal) * (1 - fiss * 0.06)), 0, 255);
			rgba[off + 1] = clamp(Math.round((238 * shade + 252 * specVal) * (1 - fiss * 0.10)), 0, 255);
			rgba[off + 2] = clamp(Math.round((222 * shade + 245 * specVal) * (1 - fiss * 0.16)), 0, 255);
			rgba[off + 3] = clamp(Math.round(a * 255), 0, 255);
		}
	}

	dilateTransparentRgb(rgba, W, H, 3);
	const outFile = path.join(OUTPUT_DIR, `o${spec.id}.webp`);
	await sharp(rgba, { raw: { width: W, height: H, channels: 4 } })
		.resize(OCCL_OUT, OCCL_OUT, { kernel: sharp.kernel.lanczos3 })
		.webp({ quality: 82, alphaQuality: 95, effort: 6 })
		.toFile(outFile);
	return outFile;
}

function normalize3(x, y, z) {
	const len = Math.hypot(x, y, z) || 1;
	return { x: x / len, y: y / len, z: z / len };
}

/**
 * Dilate RGB from opaque boundary pixels into adjacent transparent pixels (alpha stays 0)
 * so Lanczos3 downscaling never blends with black or white background halos.
 */
function dilateTransparentRgb(rgba, w, h, passes = 3) {
	const mask = new Uint8Array(w * h);
	for (let i = 0; i < w * h; i++) {
		if (rgba[i * 4 + 3] > 2) mask[i] = 1;
	}
	const nextMask = new Uint8Array(mask);
	for (let pass = 0; pass < passes; pass++) {
		for (let y = 1; y < h - 1; y++) {
			for (let x = 1; x < w - 1; x++) {
				const idx = y * w + x;
				if (mask[idx]) continue;
				let sr = 0;
				let sg = 0;
				let sb = 0;
				let cnt = 0;
				const neighbors = [idx - 1, idx + 1, idx - w, idx + w];
				for (const nb of neighbors) {
					if (mask[nb]) {
						const o = nb * 4;
						sr += rgba[o];
						sg += rgba[o + 1];
						sb += rgba[o + 2];
						cnt++;
					}
				}
				if (cnt > 0) {
					const o = idx * 4;
					rgba[o] = Math.round(sr / cnt);
					rgba[o + 1] = Math.round(sg / cnt);
					rgba[o + 2] = Math.round(sb / cnt);
					nextMask[idx] = 1;
				}
			}
		}
		mask.set(nextMask);
	}
}

async function main() {
	fs.mkdirSync(OUTPUT_DIR, { recursive: true });
	const forceAdult = process.argv.includes("--force-adult");
	const startMs = Date.now();
	const generated = [];

	for (const spec of TOOTH_SPECS) {
		const targetFile = path.join(OUTPUT_DIR, `t${spec.id}.webp`);
		if (!spec.isPediatric && !forceAdult && fs.existsSync(targetFile)) {
			// Preserve licensed 32-tooth adult 3D WebP atlas unless --force-adult is explicitly passed
			continue;
		}
		const vestFile = await bakeVestibularTooth(spec);
		generated.push(vestFile);
		if (!spec.isPediatric && forceAdult) {
			const occlFile = await bakeOcclusalTooth(spec);
			generated.push(occlFile);
		}
	}

	let totalBytes = 0;
	for (const file of generated) {
		totalBytes += fs.statSync(file).size;
	}

	const totalKb = (totalBytes / 1024).toFixed(1);
	const elapsedSec = ((Date.now() - startMs) / 1000).toFixed(2);
	console.log(
		`[bake-odontogram-3d] Baked ${generated.length} WebP sprites into ${path.relative(REPO_ROOT, OUTPUT_DIR)} in ${elapsedSec}s — Total: ${totalKb} KB (budget <= 480 KB)`,
	);

	if (totalBytes > 480 * 1024) {
		console.error(`[bake-odontogram-3d] BUDGET EXCEEDED: ${totalKb} KB > 480 KB`);
		process.exitCode = 1;
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error("[bake-odontogram-3d] Fatal error:", err);
		process.exit(1);
	});
}
