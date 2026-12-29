#!/usr/bin/env node
/**
 * DENTE CRM — External 3D Tooth Sprite Calibration & Gingiva-Stripper Utility
 *
 * Allows dropping custom 3D-rendered PNG/WebP tooth sprites (e.g., from Blender) into an input folder,
 * stripping any baked-in pink/red gingival band, auto-calibrating scale-by-height onto the canonical
 * 200x436 @2x Alpha-Straight canvas (aligned to CEJ & occlusal plane), and outputting WebP sprites +
 * anchor calibration JSON.
 *
 * Usage:
 *   node scripts/art/align-odontogram-sprites.mjs --input <dir> [--output apps/web/public/assets/odontogram/3d-v1] [--strip-gingiva]
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..", "..");
const DEFAULT_OUTPUT_DIR = path.join(REPO_ROOT, "apps", "web", "public", "assets", "odontogram", "3d-v1");

const TARGET_W = 200;
const TARGET_H = 436;

/**
 * Detect & strip static baked red/pink gingival line pixels so dynamic SVG ArchGingivalMarginOverlay
 * renders gingiva cleanly and responds to periodontal recession.
 */
function stripBakedGingivaPixels(rgba, width, height) {
	let strippedCount = 0;
	for (let i = 0; i < width * height; i++) {
		const off = i * 4;
		const a = rgba[off + 3];
		if (a < 8) continue;
		const r = rgba[off];
		const g = rgba[off + 1];
		const b = rgba[off + 2];
		// High red dominance over green & blue with pink/coral saturation indicates static painted gum band
		const redDominance = r - Math.max(g, b);
		const isCoralOrPink = r > 150 && redDominance > 34 && g < r * 0.78 && b < r * 0.82;
		if (isCoralOrPink) {
			rgba[off + 3] = 0;
			strippedCount++;
		}
	}
	return strippedCount;
}

/**
 * Measure opaque bounding box of an RGBA buffer.
 */
function measureOpaqueBounds(rgba, width, height) {
	let minX = width;
	let minY = height;
	let maxX = -1;
	let maxY = -1;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			if (rgba[(y * width + x) * 4 + 3] > 12) {
				if (x < minX) minX = x;
				if (y < minY) minY = y;
				if (x > maxX) maxX = x;
				if (y > maxY) maxY = y;
			}
		}
	}
	if (maxX < minX || maxY < minY) return null;
	return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/**
 * Align a single external PNG/WebP tooth sprite strictly by height onto 200x436 @2x canvas.
 */
export async function alignSingleSprite({ inputFile, outputFile, isUpper, stripGingiva = true }) {
	const raw = await sharp(inputFile).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
	const buf = Buffer.from(raw.data);
	const strippedPixels = stripGingiva ? stripBakedGingivaPixels(buf, raw.info.width, raw.info.height) : 0;
	const bounds = measureOpaqueBounds(buf, raw.info.width, raw.info.height);
	if (!bounds) {
		throw new Error(`No opaque pixels found in ${inputFile}`);
	}

	// Target vertical span inside 436px (@2x of 218):
	// Upper teeth: badge at Y=0..64, anatomy Y=68..416 (height ~348px)
	// Lower teeth: anatomy Y=24..316 (height ~292px), badge at Y=324..436
	const targetTop = isUpper ? 72 : 26;
	const targetMaxH = isUpper ? 340 : 292;
	const scale = Math.min(targetMaxH / bounds.h, (TARGET_W - 16) / bounds.w);
	const scaledW = Math.max(1, Math.round(bounds.w * scale));
	const scaledH = Math.max(1, Math.round(bounds.h * scale));
	const offsetX = Math.round((TARGET_W - scaledW) / 2);
	const offsetY = isUpper ? targetTop + (targetMaxH - scaledH) : targetTop;

	const croppedResized = await sharp(buf, {
		raw: { width: raw.info.width, height: raw.info.height, channels: 4 },
	})
		.extract({ left: bounds.minX, top: bounds.minY, width: bounds.w, height: bounds.h })
		.resize(scaledW, scaledH, { kernel: sharp.kernel.lanczos3 })
		.toBuffer();

	await sharp({
		create: { width: TARGET_W, height: TARGET_H, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
	})
		.composite([{ input: croppedResized, left: offsetX, top: offsetY }])
		.webp({ quality: 84, alphaQuality: 96, effort: 6 })
		.toFile(outputFile);

	return {
		outputFile,
		strippedPixels,
		svgBounds: {
			minX: Number((offsetX / 2).toFixed(1)),
			maxX: Number(((offsetX + scaledW) / 2).toFixed(1)),
			minY: Number((offsetY / 2).toFixed(1)),
			maxY: Number(((offsetY + scaledH) / 2).toFixed(1)),
		},
	};
}

function parseCliArgs(argv) {
	const args = { input: "", output: DEFAULT_OUTPUT_DIR, stripGingiva: true };
	for (let i = 2; i < argv.length; i++) {
		const token = argv[i];
		if (token === "--input" && argv[i + 1]) {
			args.input = path.resolve(argv[++i]);
		} else if (token === "--output" && argv[i + 1]) {
			args.output = path.resolve(argv[++i]);
		} else if (token === "--no-strip-gingiva") {
			args.stripGingiva = false;
		}
	}
	return args;
}

async function main() {
	const { input, output, stripGingiva } = parseCliArgs(process.argv);
	if (!input || !fs.existsSync(input)) {
		console.log("Usage: node scripts/art/align-odontogram-sprites.mjs --input <dir> [--output <dir>] [--no-strip-gingiva]");
		return;
	}
	fs.mkdirSync(output, { recursive: true });
	const files = fs.readdirSync(input).filter((f) => /\.(png|webp)$/i.test(f));
	const report = [];
	for (const f of files) {
		const match = f.match(/(\d{2})/);
		if (!match) continue;
		const fdi = Number(match[1]);
		const isUpper = fdi < 30 || (fdi >= 50 && fdi < 70);
		const res = await alignSingleSprite({
			inputFile: path.join(input, f),
			outputFile: path.join(output, `t${fdi}.webp`),
			isUpper,
			stripGingiva,
		});
		report.push({ fdi, ...res });
	}
	console.log(`[align-odontogram-sprites] Aligned ${report.length} sprites into ${output}`);
	console.log(JSON.stringify(report, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
	main().catch((err) => {
		console.error("[align-odontogram-sprites] Fatal error:", err);
		process.exit(1);
	});
}
