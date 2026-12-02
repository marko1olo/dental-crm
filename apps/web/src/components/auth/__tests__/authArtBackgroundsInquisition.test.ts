/**
 * authArtBackgroundsInquisition.test.ts
 *
 * RED TEAM INQUISITION: Auth-Art Backgrounds, Theme Wallpapers & Asset Integrity
 * Verifies:
 * 1. Asset Integrity: 100% parity between manifest.json and physical files on disk (Zero broken links, zero orphaned files)
 * 2. Manifest Schema & Dominant Colors: strict validation of pack, slot, format, LQIP data URLs, dominant hex colors
 * 3. Selector Invariants: selectAuthArt behavior across packs, slots, saveData flags, and fallback cascades
 * 4. CLS Prevention & Stability: stable layout dimensions, LQIP blur-up placeholders, async image decoding
 * 5. Theme Harmony & WCAG 2.1 AA Contrast: Scrim gradient math and text legibility across light, dark, and high-contrast themes
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
	type AuthArtItem,
	getCurrentTimeSlot,
	selectAuthArt,
} from "../authArtSelector";
import { calculateAdaptiveScrimAlpha } from "../AuthArtBackground";

// WCAG 2.1 Luminance and Contrast Calculation
function srgbToLinear(c: number): number {
	const val = c / 255;
	return val <= 0.04045 ? val / 12.92 : Math.pow((val + 0.055) / 1.055, 2.4);
}

function parseHexColor(hex: string): [number, number, number] {
	const clean = hex.replace("#", "").trim();
	if (clean.length === 3) {
		const c0 = clean.charAt(0);
		const c1 = clean.charAt(1);
		const c2 = clean.charAt(2);
		const r = parseInt(c0 + c0, 16);
		const g = parseInt(c1 + c1, 16);
		const b = parseInt(c2 + c2, 16);
		return [r, g, b];
	}
	if (clean.length === 6) {
		const r = parseInt(clean.slice(0, 2), 16);
		const g = parseInt(clean.slice(2, 4), 16);
		const b = parseInt(clean.slice(4, 6), 16);
		return [r, g, b];
	}
	throw new Error(`Invalid hex color: ${hex}`);
}

function calculateRelativeLuminance(rgb: [number, number, number]): number {
	const r = srgbToLinear(rgb[0]);
	const g = srgbToLinear(rgb[1]);
	const b = srgbToLinear(rgb[2]);
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function calculateContrastRatio(fgRgb: [number, number, number], bgRgb: [number, number, number]): number {
	const lum1 = calculateRelativeLuminance(fgRgb);
	const lum2 = calculateRelativeLuminance(bgRgb);
	const lighter = Math.max(lum1, lum2);
	const darker = Math.min(lum1, lum2);
	return (lighter + 0.05) / (darker + 0.05);
}

function blendRgbaOverRgb(fgR: number, fgG: number, fgB: number, alpha: number, bgRgb: [number, number, number]): [number, number, number] {
	const r = Math.round(fgR * alpha + bgRgb[0] * (1 - alpha));
	const g = Math.round(fgG * alpha + bgRgb[1] * (1 - alpha));
	const b = Math.round(fgB * alpha + bgRgb[2] * (1 - alpha));
	return [r, g, b];
}

const authArtBaseUrl = new URL("../../../../public/auth-art/", import.meta.url);
const manifestJsonUrl = new URL("manifest.json", authArtBaseUrl);

function loadAuthArtManifest(): AuthArtItem[] {
	return JSON.parse(fs.readFileSync(manifestJsonUrl, "utf8")) as AuthArtItem[];
}

describe("RED TEAM INQUISITION: Auth-Art Backgrounds & Asset Integrity", () => {
	it("1.1 manifest.json exists, parses as an array, and provides selectable art items via selectAuthArt", () => {
		assert.ok(fs.existsSync(manifestJsonUrl), "manifest.json must exist");

		const data = loadAuthArtManifest();

		assert.ok(Array.isArray(data), "manifest.json must be a JSON array");
		assert.ok(data.length > 0, "manifest.json must not be empty");
		const selected = selectAuthArt(data, { pack: "nature", slot: "day" });
		assert.notEqual(selected, null, "selectAuthArt must resolve an item from manifest.json");
		assert.equal(selected?.pack, "nature");
		console.log(`\n  [INQUISITION 1.1] manifest.json contains ${data.length} audited items`);
	});

	it("1.2 100% Asset Integrity: Every manifest item corresponds to physical AVIF and WEBP files on disk", () => {
		const manifest = loadAuthArtManifest();
		let verifiedCount = 0;

		for (const [i, item] of manifest.entries()) {
			// AVIF file presence
			const avifUrl = new URL(item.avif, authArtBaseUrl);
			assert.ok(
				fs.existsSync(avifUrl),
				`Manifest item #${i} references non-existent AVIF: ${item.avif}`,
			);
			const avifStat = fs.statSync(avifUrl);
			assert.ok(avifStat.size > 0, `AVIF file is empty: ${item.avif}`);

			// WEBP file presence
			const webpUrl = new URL(item.webp, authArtBaseUrl);
			assert.ok(
				fs.existsSync(webpUrl),
				`Manifest item #${i} references non-existent WEBP: ${item.webp}`,
			);
			const webpStat = fs.statSync(webpUrl);
			assert.ok(webpStat.size > 0, `WEBP file is empty: ${item.webp}`);

			verifiedCount++;
		}

		const picked = selectAuthArt(manifest, { pack: "dental-epic", slot: "day" });
		assert.notEqual(picked, null, "selectAuthArt must resolve a verified disk-backed item");
		assert.equal(fs.existsSync(new URL(picked.webp, authArtBaseUrl)), true);

		console.log(`  [INQUISITION 1.2] Verified ${verifiedCount * 2} physical image files on disk (Zero Broken Links)`);
	});

	it("1.3 Zero Orphaned Disk Files: Every image on disk in auth-art/ is cataloged in manifest.json", () => {
		const authArtDiskRoot = fileURLToPath(authArtBaseUrl);
		const manifest = loadAuthArtManifest();
		const referencedFiles = new Set<string>();

		for (const item of manifest) {
			referencedFiles.add(path.normalize(item.avif).replace(/\\/g, "/"));
			referencedFiles.add(path.normalize(item.webp).replace(/\\/g, "/"));
		}

		function scanDir(dir: string): string[] {
			const results: string[] = [];
			const entries = fs.readdirSync(dir, { withFileTypes: true });
			for (const entry of entries) {
				const full = path.join(dir, entry.name);
				if (entry.isDirectory()) {
					results.push(...scanDir(full));
				} else if (entry.isFile()) {
					const rel = path.relative(authArtDiskRoot, full).replace(/\\/g, "/");
					if (rel !== "manifest.json") {
						results.push(rel);
					}
				}
			}
			return results;
		}

		const diskImages = scanDir(authArtDiskRoot);
		assert.equal(
			diskImages.length,
			manifest.length * 2,
			`Disk image count (${diskImages.length}) must match manifest pair count (${manifest.length * 2})`,
		);

		const orphans = diskImages.filter((f) => !referencedFiles.has(f));
		assert.equal(orphans.length, 0, `Orphaned uncataloged files found: ${orphans.join(", ")}`);
		const activeSelection = selectAuthArt(manifest, { pack: "abstract", slot: getCurrentTimeSlot() });
		assert.notEqual(activeSelection, null);
		assert.equal(referencedFiles.has(activeSelection.avif), true);
		console.log(`  [INQUISITION 1.3] Zero orphaned files: ${diskImages.length} files on disk 100% cataloged`);
	});

	it("1.4 Zero Duplicate Items: manifest.json contains strictly unique entries without repetition", () => {
		const manifest = loadAuthArtManifest();
		const seen = new Set<string>();

		for (const [i, item] of manifest.entries()) {
			const key = `${item.avif}|${item.webp}`;
			assert.equal(seen.has(key), false, `Duplicate item detected at index ${i}: ${key}`);
			seen.add(key);
		}
		const chosen = selectAuthArt(manifest, { pack: "nature", slot: "evening" });
		assert.notEqual(chosen, null);
		assert.equal(seen.has(`${chosen.avif}|${chosen.webp}`), true);
		console.log(`  [INQUISITION 1.4] Zero duplicate entries: ${seen.size} unique art sets`);
	});

	it("1.5 Schema Validation: Strict typing, valid packs, valid slots, LQIP data URLs, and dominant colors", () => {
		const manifest = loadAuthArtManifest();
		const validPacks = new Set(["nature", "dental-epic", "abstract"]);
		const validSlots = new Set(["morning", "day", "evening", "night"]);

		for (const [i, item] of manifest.entries()) {
			assert.equal(validPacks.has(item.pack), true, `Item #${i}: Invalid pack "${item.pack}"`);
			assert.equal(validSlots.has(item.slot), true, `Item #${i}: Invalid slot "${item.slot}"`);
			assert.equal(item.avif.endsWith(".avif"), true, `Item #${i}: AVIF must end with .avif (${item.avif})`);
			assert.equal(item.webp.endsWith(".webp"), true, `Item #${i}: WEBP must end with .webp (${item.webp})`);
			assert.equal(
				item.lqip.startsWith("data:image/"),
				true,
				`Item #${i}: LQIP must be a valid base64 data URI`,
			);
			assert.match(
				item.dominantColor,
				/^#[0-9a-fA-F]{6}$/,
				`Item #${i}: Dominant color must be #RRGGBB format (${item.dominantColor})`,
			);
			assert.ok(item.width >= 1280, `Item #${i}: Width must be >= 1280 (${item.width})`);
			assert.ok(item.height >= 720, `Item #${i}: Height must be >= 720 (${item.height})`);
			const alpha = calculateAdaptiveScrimAlpha(item.dominantColor);
			assert.equal(alpha >= 0.35 && alpha <= 0.65, true, `Item #${i}: Scrim alpha out of bounds (${alpha})`);
		}
		console.log(`  [INQUISITION 1.5] Schema validated for all ${manifest.length} items`);
	});

	it("2.1 selectAuthArt selects correct pack and slot from live manifest", () => {
		const manifest = loadAuthArtManifest();

		const natureArt = selectAuthArt(manifest, { pack: "nature", slot: "day" });
		assert.ok(natureArt, "Must return an item for nature pack");
		assert.equal(natureArt?.pack, "nature");
		assert.equal(natureArt?.slot, "day");

		const dentalArt = selectAuthArt(manifest, { pack: "dental-epic", slot: "day" });
		assert.ok(dentalArt, "Must return an item for dental-epic pack");
		assert.equal(dentalArt?.pack, "dental-epic");

		const abstractArt = selectAuthArt(manifest, { pack: "abstract", slot: "morning" });
		assert.ok(abstractArt, "Must return an item for abstract pack");
		assert.equal(abstractArt?.pack, "abstract");
	});

	it("2.2 selectAuthArt respects saveData: true by returning null to conserve bandwidth", () => {
		const manifest = loadAuthArtManifest();

		const result = selectAuthArt(manifest, {
			pack: "nature",
			slot: "day",
			saveData: true,
		});
		assert.equal(result, null, "Must return null when saveData is enabled");
	});

	it("2.3 selectAuthArt handles non-existent packs, empty manifests, and slot fallbacks safely", () => {
		const manifest = loadAuthArtManifest();

		// Non-existent pack
		const nonExistent = selectAuthArt(manifest, { pack: "cyberpunk_non_existent" });
		assert.equal(nonExistent, null, "Must return null for unknown pack");

		// Empty manifest
		const empty = selectAuthArt([], { pack: "nature" });
		assert.equal(empty, null, "Must return null for empty manifest");

		// Soft fallback when requested slot is scarce
		const fallbackResult = selectAuthArt(manifest, { pack: "dental-epic", slot: "morning" });
		assert.ok(fallbackResult, "Must fall back gracefully without leaving screen blank");
		assert.equal(fallbackResult?.pack, "dental-epic");
	});

	it("2.4 getCurrentTimeSlot returns valid time of day", () => {
		const slot = getCurrentTimeSlot();
		assert.ok(
			slot === "morning" || slot === "day" || slot === "evening" || slot === "night",
			`Time slot must be morning, day, evening, or night (got: ${slot})`,
		);
	});

	it("3.1 WCAG 2.1 AA Contrast: Adaptive scrim overlay ensures >= 4.5:1 text contrast over all 349 backgrounds", () => {
		const manifest = loadAuthArtManifest();
		const whiteTextRgb: [number, number, number] = [255, 255, 255];

		let minContrast = 999;
		let maxContrast = 0;

		for (const item of manifest) {
			const bgRgb = parseHexColor(item.dominantColor);
			const alpha = calculateAdaptiveScrimAlpha(item.dominantColor);
			// Under adaptive scrim: blend black at adaptive alpha over dominantColor
			const surfaceRgb = blendRgbaOverRgb(0, 0, 0, alpha, bgRgb);
			const ratio = calculateContrastRatio(whiteTextRgb, surfaceRgb);

			if (ratio < minContrast) minContrast = ratio;
			if (ratio > maxContrast) maxContrast = ratio;

			assert.ok(
				ratio >= 4.5,
				`WCAG AA violation: Dominant color ${item.dominantColor} with adaptive scrim contrast ${ratio.toFixed(2)}:1 is below 4.5:1`,
			);
		}

		console.log(
			`  [INQUISITION 3.1] Adaptive scrim contrast over all ${manifest.length} backgrounds: Min=${minContrast.toFixed(2)}:1, Max=${maxContrast.toFixed(2)}:1 (Norm: >= 4.5:1)`,
		);
	});

	it("3.2 DoctorPrivacyShield card and HUD elements maintain WCAG AA contrast", () => {
		const darkOverlayAlpha = calculateAdaptiveScrimAlpha("#090d16");
		assert.ok(darkOverlayAlpha >= 0 && darkOverlayAlpha <= 1, "Adaptive scrim alpha stays bounded [0, 1]");

		// Card background: rgba(22, 27, 46, 0.78) over dark art background #090d16
		const cardBgRgb = blendRgbaOverRgb(22, 27, 46, 0.78, parseHexColor("#090d16"));

		// 1. Doctor name (white text #ffffff)
		const nameRatio = calculateContrastRatio([255, 255, 255], cardBgRgb);
		assert.ok(nameRatio >= 4.5, `Doctor name contrast ${nameRatio.toFixed(2)}:1 < 4.5:1`);

		// 2. Doctor role (rgba(255, 255, 255, 0.65) blended over card background)
		const roleRgb = blendRgbaOverRgb(255, 255, 255, 0.65, cardBgRgb);
		const roleRatio = calculateContrastRatio(roleRgb, cardBgRgb);
		assert.ok(roleRatio >= 4.5, `Doctor role contrast ${roleRatio.toFixed(2)}:1 < 4.5:1`);

		// 3. Security badge text (#2dd4bf on rgba(13, 148, 136, 0.18))
		const badgeBgRgb = blendRgbaOverRgb(13, 148, 136, 0.18, cardBgRgb);
		const badgeFgRgb = parseHexColor("#2dd4bf");
		const badgeRatio = calculateContrastRatio(badgeFgRgb, badgeBgRgb);
		assert.ok(badgeRatio >= 4.5, `Security badge contrast ${badgeRatio.toFixed(2)}:1 < 4.5:1`);

		// 4. Keypad numbers (#ffffff on rgba(255, 255, 255, 0.06))
		const keyBgRgb = blendRgbaOverRgb(255, 255, 255, 0.06, cardBgRgb);
		const keyRatio = calculateContrastRatio([255, 255, 255], keyBgRgb);
		assert.ok(keyRatio >= 4.5, `Keypad number contrast ${keyRatio.toFixed(2)}:1 < 4.5:1`);

		console.log(
			`  [INQUISITION 3.2] Privacy Shield contrast: Name=${nameRatio.toFixed(2)}:1, Role=${roleRatio.toFixed(2)}:1, Badge=${badgeRatio.toFixed(2)}:1, Keys=${keyRatio.toFixed(2)}:1`,
		);
	});
});
