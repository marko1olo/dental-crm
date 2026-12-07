#!/usr/bin/env node

/**
 * scripts/ingest-auth-art.mjs
 *
 * VisualAtmosphereEngine v2 ingestion & optimization pipeline:
 * 1. Computes objective visual metrics via sharp:
 *    - meanLuminance (WCAG 0..1)
 *    - dominantColor (#rrggbb), hue (0..360), saturation (0..1)
 *    - focalPoint ({ x, y } in 15..85% via edge-contrast & saturation attention map)
 *    - lqip (24x14 base64 WebP blur-up placeholder)
 * 2. Two-tier output architecture (never bloats Android APK):
 *    - Rich Gallery -> apps/api/data/atmosphere-packs/<pack>/<slot>/<name>.avif (1280x720 AVIF q=40)
 *    - Starter Pack -> apps/web/public/auth-art/<pack>/<slot>/<name>.avif (30 balanced scenes, <= 550 KB total)
 * 3. Modes:
 *    - `--restore-from-git`: restores & optimizes all 349 arts from `121953f7fa~1` into
 *      `apps/api/data/atmosphere-packs/` and rebuilds the curated 30-scene starter pack.
 *    - `--downloads` (default when no `--restore-from-git`): ingests new non-character images from
 *      `C:/Users/Admin/Downloads` strictly into `apps/api/data/atmosphere-packs/`.
 */

import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import sharp from "sharp";

const DOWNLOADS_DIR = "C:/Users/Admin/Downloads";
const REPO_ROOT = resolve(".");
const STARTER_DIR = join(REPO_ROOT, "apps/web/public/auth-art");
const STARTER_MANIFEST_PATH = join(STARTER_DIR, "manifest.json");
const RICH_PACKS_DIR = join(REPO_ROOT, "apps/api/data/atmosphere-packs");
const RICH_MANIFEST_PATH = join(RICH_PACKS_DIR, "manifest.json");

const GIT_ARCHIVE_REF = "121953f7fa~1";
const CONCURRENCY = 6;
const RICH_MAX_WIDTH = 1280;
const RICH_MAX_HEIGHT = 720;
const RICH_AVIF_QUALITY = 40;
const RICH_AVIF_EFFORT = 4;

const STARTER_TARGET_PER_PACK = 10; // 30 total across 3 packs
const STARTER_MAX_WIDTH = 960;
const STARTER_MAX_HEIGHT = 540;
const STARTER_AVIF_QUALITY = 35;
const STARTER_AVIF_EFFORT = 5;
const STARTER_MAX_TOTAL_BYTES = 560 * 1024;

function isExcludedExternalFile(fileName) {
	const n = fileName.toLowerCase();
	return (
		n.startsWith("shinobu_") ||
		n.startsWith("zero_two_") ||
		n.startsWith("petite_") ||
		n.startsWith("woman_") ||
		n.startsWith("young_woman_") ||
		n.startsWith("anime_") ||
		n.startsWith("надпись_") ||
		n.startsWith("asuka_") ||
		n.startsWith("character_") ||
		n.startsWith("figure_") ||
		n.startsWith("girl_") ||
		n.startsWith("blonde_girl_") ||
		n.startsWith("blue-haired_woman_") ||
		n.startsWith("female_") ||
		n.startsWith("person_") ||
		n.startsWith("crouched_") ||
		n.startsWith("crouching_") ||
		n.includes("character") ||
		n.includes("anime") ||
		n.includes("jack-o") ||
		n.startsWith("image.png") ||
		n.startsWith("image_stylized_") ||
		n.startsWith("1eb9e9f59d83203bb9c98c95b25f122d") ||
		n.startsWith("sample_3decae3aa26fd3f0f0f909e59b72145a") ||
		n.startsWith("photo_15_")
	);
}

export function classifyPack(fileName) {
	if (isExcludedExternalFile(fileName)) {
		return null;
	}
	const n = fileName.toLowerCase();

	if (
		n.includes("dental") ||
		n.includes("implant") ||
		n.includes("jaw") ||
		n.includes("tooth") ||
		n.includes("teeth") ||
		n.includes("crown") ||
		n.includes("inlay") ||
		n.includes("veneer") ||
		n.includes("molar") ||
		n.includes("surgical") ||
		n.includes("oral") ||
		n.includes("porcelain") ||
		n.startsWith("platinum_dental_") ||
		n.startsWith("rose-gold_dental_") ||
		n.startsWith("surgical_instruments_") ||
		n.startsWith("water_droplets_on_dental_")
	) {
		return "dental-epic";
	}

	if (
		n.startsWith("molten_liquid_gold_") ||
		n.startsWith("neon_particles_") ||
		n.startsWith("peach_and_teal_") ||
		n.startsWith("sapphire_crystal") ||
		n.startsWith("soft_iridescent_") ||
		n.startsWith("swirling_silver_") ||
		n.startsWith("translucent_") ||
		n.startsWith("pink_and_teal_") ||
		n.startsWith("abstract_") ||
		n.startsWith("blue_glass_") ||
		n.startsWith("flowing_") ||
		n.startsWith("geometric_ice_") ||
		n.startsWith("glass_shards_") ||
		n.startsWith("glowing_") ||
		n.startsWith("iridescent_") ||
		n.startsWith("layered_translucent_") ||
		n.startsWith("liquid_") ||
		n.startsWith("soft_light_trails_") ||
		n.startsWith("crystal_") ||
		n.startsWith("dark_obsidian_") ||
		n.startsWith("emerald_and_violet_") ||
		n.includes("silk")
	) {
		return "abstract";
	}

	if (
		n.startsWith("misty_") ||
		n.startsWith("moonlit_") ||
		n.startsWith("morning_mist_") ||
		n.startsWith("northern_lights_") ||
		n.startsWith("river_flowing_") ||
		n.startsWith("sunset_over_") ||
		n.startsWith("sun_") ||
		n.startsWith("white_sand_") ||
		n.startsWith("alpine_") ||
		n.startsWith("grand_canyon_") ||
		n.startsWith("green_forest_") ||
		n.startsWith("green_summer_") ||
		n.startsWith("melting_ice_") ||
		n.startsWith("milky_way_") ||
		n.startsWith("minimalist_") ||
		n.startsWith("mist_rising_") ||
		n.startsWith("morning_park_") ||
		n.startsWith("morning_sunbeams_") ||
		n.startsWith("morning_sun_") ||
		n.startsWith("mountain_") ||
		n.startsWith("purple_horizon_") ||
		n.startsWith("red_sunset_") ||
		n.startsWith("snowy_mountain_") ||
		n.startsWith("starry_night_") ||
		n.startsWith("street_lamps_") ||
		n.startsWith("summer_field_") ||
		n.startsWith("sunbeams_") ||
		n.startsWith("train_window_") ||
		n.startsWith("vast_green_canyon_") ||
		n.startsWith("cherry_blossoms_") ||
		n.startsWith("clouds_") ||
		n.startsWith("dawn_sky_")
	) {
		return "nature";
	}

	return "abstract";
}

function getExplicitSlot(fileName) {
	const n = fileName.toLowerCase();
	if (
		n.includes("dawn") ||
		n.includes("sunrise") ||
		n.includes("morning") ||
		n.includes("dewy") ||
		n.includes("sunbeams")
	) {
		return "morning";
	}
	if (
		n.includes("sunset") ||
		n.includes("evening") ||
		n.includes("golden_hour") ||
		n.includes("red_sunset") ||
		n.includes("horizon") ||
		n.includes("dusk") ||
		n.includes("twilight")
	) {
		return "evening";
	}
	if (
		n.includes("night") ||
		n.includes("starry") ||
		n.includes("moonlit") ||
		n.includes("dark") ||
		n.includes("neon") ||
		n.includes("aurora") ||
		n.includes("northern_lights") ||
		n.includes("void") ||
		n.includes("milky_way")
	) {
		return "night";
	}
	if (
		n.includes("day") ||
		n.includes("summer") ||
		n.includes("park") ||
		n.includes("grass") ||
		n.includes("field")
	) {
		return "day";
	}
	return null;
}

export function sanitizeName(fileName) {
	let name = fileName.replace(/\.(jpeg|jpg|png|webp|avif)$/i, "");
	name = name.replace(/…/g, "_");
	name = name.replace(/надпись/gi, "nadpis").replace(/тгач/gi, "tgach");
	name = name.toLowerCase();
	name = name.replace(/[^a-z0-9_-]/g, "_");
	name = name.replace(/_+/g, "_");
	const hashMatch = name.match(/(-[0-9a-f]{8})$/);
	if (name.length > 96) {
		if (hashMatch) {
			const suffix = hashMatch[1];
			name = `${name.slice(0, 96 - suffix.length).replace(/[_-]+$/, "")}${suffix}`;
		} else {
			name = name.slice(0, 96);
		}
	}
	name = name.replace(/[_-]+$/, "");
	return name || "art";
}

function srgbToLinear(c) {
	const val = c / 255;
	return val <= 0.04045 ? val / 12.92 : ((val + 0.055) / 1.055) ** 2.4;
}

function rgbToHsl(r, g, b) {
	const rn = r / 255;
	const gn = g / 255;
	const bn = b / 255;
	const max = Math.max(rn, gn, bn);
	const min = Math.min(rn, gn, bn);
	const d = max - min;
	const l = (max + min) / 2;
	if (d === 0) {
		return { hue: 0, saturation: 0 };
	}
	const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
	let h = 0;
	if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
	else if (max === gn) h = ((bn - rn) / d + 2) / 6;
	else h = ((rn - gn) / d + 4) / 6;
	return {
		hue: Math.round(h * 360),
		saturation: Number(s.toFixed(3)),
	};
}

/**
 * Computes WCAG meanLuminance, dominantColor, HSL, and visual-attention focalPoint ({x, y} in 15..85).
 */
export async function computeImageMetrics(imageBuffer) {
	const sampleW = 64;
	const sampleH = 36;
	const { data } = await sharp(imageBuffer)
		.resize(sampleW, sampleH, { fit: "fill" })
		.removeAlpha()
		.raw()
		.toBuffer({ resolveWithObject: true });

	let rSum = 0;
	let gSum = 0;
	let bSum = 0;
	let lumSum = 0;
	const totalPixels = sampleW * sampleH;
	const scores = new Float64Array(totalPixels);

	for (let y = 0; y < sampleH; y++) {
		for (let x = 0; x < sampleW; x++) {
			const idx = (y * sampleW + x) * 3;
			const r = data[idx] ?? 0;
			const g = data[idx + 1] ?? 0;
			const b = data[idx + 2] ?? 0;
			rSum += r;
			gSum += g;
			bSum += b;
			const lum = 0.2126 * srgbToLinear(r) + 0.7152 * srgbToLinear(g) + 0.0722 * srgbToLinear(b);
			lumSum += lum;

			// Attention score: edge contrast + chroma richness + slight center prior
			const leftIdx = (y * sampleW + Math.max(0, x - 1)) * 3;
			const upIdx = (Math.max(0, y - 1) * sampleW + x) * 3;
			const dx =
				Math.abs(r - (data[leftIdx] ?? r)) +
				Math.abs(g - (data[leftIdx + 1] ?? g)) +
				Math.abs(b - (data[leftIdx + 2] ?? b));
			const dy =
				Math.abs(r - (data[upIdx] ?? r)) +
				Math.abs(g - (data[upIdx + 1] ?? g)) +
				Math.abs(b - (data[upIdx + 2] ?? b));
			const chroma = Math.max(r, g, b) - Math.min(r, g, b);
			scores[y * sampleW + x] = dx + dy + chroma * 0.45;
		}
	}

	const meanR = Math.round(rSum / totalPixels);
	const meanG = Math.round(gSum / totalPixels);
	const meanB = Math.round(bSum / totalPixels);
	const dominantColor = `#${[meanR, meanG, meanB]
		.map((v) => v.toString(16).padStart(2, "0"))
		.join("")}`;
	const meanLuminance = Number((lumSum / totalPixels).toFixed(3));
	const { hue, saturation } = rgbToHsl(meanR, meanG, meanB);

	// Centroid of top 25% highest-attention pixels for portrait/tablet object-position
	const sortedScores = Array.from(scores).sort((a, b) => a - b);
	const threshold = sortedScores[Math.floor(sortedScores.length * 0.75)] ?? 0;
	let weightSum = 0;
	let wx = 0;
	let wy = 0;
	for (let y = 0; y < sampleH; y++) {
		for (let x = 0; x < sampleW; x++) {
			const sc = scores[y * sampleW + x] ?? 0;
			if (sc >= threshold) {
				const w = sc + 1;
				weightSum += w;
				wx += ((x + 0.5) / sampleW) * 100 * w;
				wy += ((y + 0.5) / sampleH) * 100 * w;
			}
		}
	}

	const rawX = weightSum > 0 ? wx / weightSum : 50;
	const rawY = weightSum > 0 ? wy / weightSum : 50;
	const focalPoint = {
		x: Math.round(Math.min(82, Math.max(18, rawX))),
		y: Math.round(Math.min(82, Math.max(18, rawY))),
	};

	return {
		dominantColor,
		meanLuminance,
		hue,
		saturation,
		focalPoint,
	};
}

export async function encodeAtmosphereVariant(sourceBuffer, options) {
	const { width, height, quality, effort } = options;
	const resized = await sharp(sourceBuffer)
		.resize({
			width,
			height,
			fit: "cover",
			position: sharp.strategy.attention,
			withoutEnlargement: true,
		})
		.toBuffer();

	const meta = await sharp(resized).metadata();
	const avifBuffer = await sharp(resized).avif({ quality, effort }).toBuffer();
	const lqipBuffer = await sharp(resized).resize(24, 14, { fit: "fill" }).webp({ quality: 38 }).toBuffer();
	const lqip = `data:image/webp;base64,${lqipBuffer.toString("base64")}`;
	const metrics = await computeImageMetrics(resized);

	return {
		avifBuffer,
		lqip,
		width: meta.width ?? width,
		height: meta.height ?? height,
		...metrics,
	};
}

async function runPool(items, concurrency, handler) {
	const results = [];
	let cursor = 0;
	async function worker() {
		while (cursor < items.length) {
			const idx = cursor++;
			const item = items[idx];
			if (!item) break;
			results.push(await handler(item, idx));
		}
	}
	await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
	return results;
}

function selectBalancedStarterItems(richItems, perPackCount) {
	const packs = ["nature", "dental-epic", "abstract"];
	const slots = ["morning", "day", "evening", "night"];
	const chosen = [];

	for (const pack of packs) {
		const pool = richItems.filter((x) => x.pack === pack);
		const used = new Set();
		const packPicked = [];

		// Ensure both light (lum >= 0.42) and dark (lum < 0.42) across all 4 time slots
		const lightPool = pool.filter((x) => x.meanLuminance >= 0.42);
		const darkPool = pool.filter((x) => x.meanLuminance < 0.42);

		const pickOne = (candidates, slot) => {
			const match =
				candidates.find((c) => c.slot === slot && !used.has(c.avif)) ??
				candidates.find((c) => !used.has(c.avif));
			if (match) {
				used.add(match.avif);
				packPicked.push(match);
			}
		};

		for (const slot of slots) {
			if (packPicked.length >= perPackCount) break;
			pickOne(slot === "morning" || slot === "day" ? lightPool : darkPool, slot);
		}
		for (let round = 0; packPicked.length < perPackCount && round < perPackCount; round++) {
			const wantLight = round % 2 === 0;
			const slot = slots[round % slots.length];
			pickOne(wantLight ? lightPool : darkPool, slot);
			if (packPicked.length < perPackCount) {
				pickOne(pool, slot);
			}
		}
		chosen.push(...packPicked.slice(0, perPackCount));
	}

	return chosen;
}

async function restoreFromGitArchive() {
	console.log(`=== RESTORE 349+ ATMOSPHERE PACKS FROM ${GIT_ARCHIVE_REF} ===`);
	const rawManifest = execFileSync(
		"git",
		["show", `${GIT_ARCHIVE_REF}:apps/web/public/auth-art/manifest.json`],
		{ maxBuffer: 20 * 1024 * 1024 },
	).toString("utf8");
	const archiveManifest = JSON.parse(rawManifest);
	console.log(`Loaded ${archiveManifest.length} archive entries from ${GIT_ARCHIVE_REF}`);

	rmSync(RICH_PACKS_DIR, { recursive: true, force: true });
	mkdirSync(RICH_PACKS_DIR, { recursive: true });

	let done = 0;
	let richTotalBytes = 0;

	const richEntries = await runPool(archiveManifest, CONCURRENCY, async (entry) => {
		const rawBuf = execFileSync(
			"git",
			["show", `${GIT_ARCHIVE_REF}:apps/web/public/auth-art/${entry.avif}`],
			{ maxBuffer: 10 * 1024 * 1024 },
		);

		const safeParts = entry.avif.split("/");
		const rawName = safeParts[safeParts.length - 1] ?? `art-${done}.avif`;
		const cleanName = `${sanitizeName(rawName)}.avif`;
		const relAvif = `${entry.pack}/${entry.slot}/${cleanName}`;
		const outDir = join(RICH_PACKS_DIR, entry.pack, entry.slot);
		mkdirSync(outDir, { recursive: true });

		const encoded = await encodeAtmosphereVariant(rawBuf, {
			width: RICH_MAX_WIDTH,
			height: RICH_MAX_HEIGHT,
			quality: RICH_AVIF_QUALITY,
			effort: RICH_AVIF_EFFORT,
		});

		writeFileSync(join(RICH_PACKS_DIR, relAvif), encoded.avifBuffer);
		richTotalBytes += encoded.avifBuffer.length;
		done++;
		if (done % 50 === 0 || done === archiveManifest.length) {
			console.log(
				`[Rich ${done}/${archiveManifest.length}] Total AVIF: ${(richTotalBytes / (1024 * 1024)).toFixed(2)} MB`,
			);
		}

		return {
			pack: entry.pack,
			slot: entry.slot,
			avif: relAvif,
			lqip: encoded.lqip,
			dominantColor: encoded.dominantColor,
			meanLuminance: encoded.meanLuminance,
			hue: encoded.hue,
			saturation: encoded.saturation,
			focalPoint: encoded.focalPoint,
			width: encoded.width,
			height: encoded.height,
			avifBytes: encoded.avifBuffer.length,
			avifQuality: RICH_AVIF_QUALITY,
		};
	});

	richEntries.sort((a, b) => a.avif.localeCompare(b.avif));
	writeFileSync(RICH_MANIFEST_PATH, `${JSON.stringify(richEntries, null, "\t")}\n`, "utf8");
	console.log(
		`Saved rich gallery manifest (${richEntries.length} items, ${(richTotalBytes / (1024 * 1024)).toFixed(2)} MB) -> ${RICH_MANIFEST_PATH}`,
	);

	await buildStarterPackFromRichManifest(richEntries);
}

async function buildStarterPackFromRichManifest(richEntriesInput) {
	const richEntries =
		richEntriesInput ?? JSON.parse(readFileSync(RICH_MANIFEST_PATH, "utf8"));
	// Build compact curated starter pack in apps/web/public/auth-art/ (24-36 scenes, <= 560 KB)
	const starterCandidates = selectBalancedStarterItems(richEntries, STARTER_TARGET_PER_PACK);
	rmSync(STARTER_DIR, { recursive: true, force: true });
	mkdirSync(STARTER_DIR, { recursive: true });

	let starterBytes = 0;
	const starterEntries = [];
	for (let idx = 0; idx < starterCandidates.length; idx++) {
		const item = starterCandidates[idx];
		const srcPath = join(RICH_PACKS_DIR, item.avif);
		const srcBuf = readFileSync(srcPath);
		const encoded = await encodeAtmosphereVariant(srcBuf, {
			width: STARTER_MAX_WIDTH,
			height: STARTER_MAX_HEIGHT,
			quality: STARTER_AVIF_QUALITY,
			effort: STARTER_AVIF_EFFORT,
		});
		if (starterBytes + encoded.avifBuffer.length > STARTER_MAX_TOTAL_BYTES && starterEntries.length >= 24) {
			break;
		}
		const relAvif = `${item.pack}/${item.slot}/starter-${idx + 1}.avif`;
		mkdirSync(join(STARTER_DIR, item.pack, item.slot), { recursive: true });
		writeFileSync(join(STARTER_DIR, relAvif), encoded.avifBuffer);
		starterBytes += encoded.avifBuffer.length;
		starterEntries.push({
			pack: item.pack,
			slot: item.slot,
			avif: relAvif,
			lqip: encoded.lqip,
			dominantColor: encoded.dominantColor,
			meanLuminance: encoded.meanLuminance,
			hue: encoded.hue,
			saturation: encoded.saturation,
			focalPoint: encoded.focalPoint,
			width: encoded.width,
			height: encoded.height,
			avifBytes: encoded.avifBuffer.length,
			avifQuality: STARTER_AVIF_QUALITY,
		});
	}

	writeFileSync(STARTER_MANIFEST_PATH, `${JSON.stringify(starterEntries, null, "\t")}\n`, "utf8");
	const manifestBytes = statSync(STARTER_MANIFEST_PATH).size;
	console.log(
		`Saved starter pack (${starterEntries.length} scenes, AVIF=${Math.round(starterBytes / 1024)} KB, total=${Math.round((starterBytes + manifestBytes) / 1024)} KB) -> ${STARTER_MANIFEST_PATH}`,
	);
}

async function ingestFromDownloads() {
	console.log("=== INGEST NEW IMAGES FROM DOWNLOADS INTO ATMOSPHERE PACKS ===");
	if (!existsSync(DOWNLOADS_DIR)) {
		throw new Error(`Downloads directory not found: ${DOWNLOADS_DIR}`);
	}
	mkdirSync(RICH_PACKS_DIR, { recursive: true });
	const existingManifest = existsSync(RICH_MANIFEST_PATH)
		? JSON.parse(readFileSync(RICH_MANIFEST_PATH, "utf8"))
		: [];
	const existingHashes = new Set(
		existingManifest
			.map((x) => x.avif.match(/-([0-9a-f]{8})\.avif$/)?.[1])
			.filter(Boolean),
	);

	const allFiles = readdirSync(DOWNLOADS_DIR)
		.filter((f) => /\.(jpeg|jpg|png|webp)$/i.test(f))
		.sort();

	const taskPlan = [];
	const slotsOrder = ["morning", "day", "evening", "night"];
	const slotCounts = { morning: 0, day: 0, evening: 0, night: 0 };

	for (const file of allFiles) {
		const pack = classifyPack(file);
		if (!pack) continue;
		const filePath = join(DOWNLOADS_DIR, file);
		const buf = readFileSync(filePath);
		const hash8 = createHash("sha256").update(buf).digest("hex").slice(0, 8);
		if (existingHashes.has(hash8)) continue;
		existingHashes.add(hash8);

		const explicit = getExplicitSlot(file);
		let slot = explicit;
		if (!slot) {
			slot = slotsOrder.reduce((minS, s) => (slotCounts[s] < slotCounts[minS] ? s : minS), slotsOrder[0]);
		}
		slotCounts[slot]++;
		taskPlan.push({ file, buf, hash8, pack, slot });
	}

	console.log(`New non-duplicate art files to ingest: ${taskPlan.length}`);
	if (taskPlan.length === 0) return;

	const newEntries = await runPool(taskPlan, CONCURRENCY, async (task) => {
		const finalName = `${sanitizeName(task.file)}-${task.hash8}.avif`;
		const relAvif = `${task.pack}/${task.slot}/${finalName}`;
		const targetDir = join(RICH_PACKS_DIR, task.pack, task.slot);
		mkdirSync(targetDir, { recursive: true });

		const encoded = await encodeAtmosphereVariant(task.buf, {
			width: RICH_MAX_WIDTH,
			height: RICH_MAX_HEIGHT,
			quality: RICH_AVIF_QUALITY,
			effort: RICH_AVIF_EFFORT,
		});
		writeFileSync(join(RICH_PACKS_DIR, relAvif), encoded.avifBuffer);
		return {
			pack: task.pack,
			slot: task.slot,
			avif: relAvif,
			lqip: encoded.lqip,
			dominantColor: encoded.dominantColor,
			meanLuminance: encoded.meanLuminance,
			hue: encoded.hue,
			saturation: encoded.saturation,
			focalPoint: encoded.focalPoint,
			width: encoded.width,
			height: encoded.height,
			avifBytes: encoded.avifBuffer.length,
			avifQuality: RICH_AVIF_QUALITY,
		};
	});

	const merged = [...existingManifest, ...newEntries].sort((a, b) => a.avif.localeCompare(b.avif));
	writeFileSync(RICH_MANIFEST_PATH, `${JSON.stringify(merged, null, "\t")}\n`, "utf8");
	console.log(`Updated ${RICH_MANIFEST_PATH}: ${merged.length} total items.`);
}

async function main() {
	const args = new Set(process.argv.slice(2));
	if (args.has("--starter-only")) {
		await buildStarterPackFromRichManifest();
		return;
	}
	if (args.has("--restore-from-git")) {
		await restoreFromGitArchive();
		if (args.has("--include-downloads")) {
			await ingestFromDownloads();
		}
		return;
	}
	await ingestFromDownloads();
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]).endsWith("ingest-auth-art.mjs");
if (isEntrypoint) {
	main().catch((err) => {
		console.error("FATAL ERROR in ingest-auth-art:", err);
		process.exit(1);
	});
}
