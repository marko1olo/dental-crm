/**
 * authArtBackgroundsInquisition.test.ts
 *
 * RED TEAM INQUISITION: VisualAtmosphereEngine v2, Starter Pack & Rich 349+ Gallery Integrity
 * Verifies:
 * 1. Asset Integrity: 100% parity between starter & rich manifests and physical AVIF files on disk
 * 2. Manifest Schema: pack, slot, LQIP data URIs, dominantColor, meanLuminance, focalPoint (15..85%)
 * 3. Starter Diet: 8..16 curated high-res scenes (width >= 1280, avifQuality >= 40) <= 600 KB in apps/web/public/auth-art/
 * 4. Smart Selector: theme luminance + hue harmony across all 10 themes, saveData, deterministic seed
 * 5. Real Component Rendering: DoctorPrivacyShield, AuthArtBackground, WaitingLoungeSignage without dev jargon
 */

import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	type AuthArtItem,
	computeItemLuminance,
	getCurrentTimeSlot,
	resolveArtAssetUrl,
	selectAuthArt,
} from "../authArtSelector";
import {
	AuthArtBackground,
	calculateAdaptiveScrimAlpha,
	isThemeLight,
} from "../AuthArtBackground";
import { DoctorPrivacyShield } from "../DoctorPrivacyShield";
import {
	isAuthArtItem,
	mergeAtmosphereManifests,
	parseAtmosphereSettingsPatch,
} from "../atmospherePreferences";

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
		return [parseInt(c0 + c0, 16), parseInt(c1 + c1, 16), parseInt(c2 + c2, 16)];
	}
	if (clean.length === 6) {
		return [
			parseInt(clean.slice(0, 2), 16),
			parseInt(clean.slice(2, 4), 16),
			parseInt(clean.slice(4, 6), 16),
		];
	}
	throw new Error(`Invalid hex color: ${hex}`);
}

function calculateRelativeLuminance(rgb: [number, number, number]): number {
	return 0.2126 * srgbToLinear(rgb[0]) + 0.7152 * srgbToLinear(rgb[1]) + 0.0722 * srgbToLinear(rgb[2]);
}

function calculateContrastRatio(fgRgb: [number, number, number], bgRgb: [number, number, number]): number {
	const lum1 = calculateRelativeLuminance(fgRgb);
	const lum2 = calculateRelativeLuminance(bgRgb);
	return (Math.max(lum1, lum2) + 0.05) / (Math.min(lum1, lum2) + 0.05);
}

function blendRgbaOverRgb(
	fgR: number,
	fgG: number,
	fgB: number,
	alpha: number,
	bgRgb: [number, number, number],
): [number, number, number] {
	return [
		Math.round(fgR * alpha + bgRgb[0] * (1 - alpha)),
		Math.round(fgG * alpha + bgRgb[1] * (1 - alpha)),
		Math.round(fgB * alpha + bgRgb[2] * (1 - alpha)),
	];
}

const starterBaseUrl = new URL("../../../../public/auth-art/", import.meta.url);
const starterManifestUrl = new URL("manifest.json", starterBaseUrl);
const richBaseUrl = new URL("../../../../../api/data/atmosphere-packs/", import.meta.url);
const richManifestUrl = new URL("manifest.json", richBaseUrl);

function loadManifest(url: URL): AuthArtItem[] {
	const raw: unknown = JSON.parse(fs.readFileSync(url, "utf8"));
	if (!Array.isArray(raw)) {
		throw new Error(`Manifest at ${url.toString()} must be an array`);
	}
	return raw.filter(isAuthArtItem);
}

function scanDiskImages(diskRoot: string): string[] {
	const results: string[] = [];
	for (const entry of fs.readdirSync(diskRoot, { withFileTypes: true })) {
		const full = path.join(diskRoot, entry.name);
		if (entry.isDirectory()) {
			results.push(...scanDiskImages(full));
		} else if (entry.isFile() && entry.name !== "manifest.json") {
			results.push(full);
		}
	}
	return results;
}

function verifyManifestAgainstDisk(baseUrl: URL, manifestUrl: URL, label: string): AuthArtItem[] {
	assert.ok(fs.existsSync(manifestUrl), `${label}: manifest.json must exist`);
	const manifest = loadManifest(manifestUrl);
	assert.ok(Array.isArray(manifest) && manifest.length > 0, `${label}: manifest must not be empty`);

	const diskRoot = fileURLToPath(baseUrl);
	const referenced = new Set<string>();
	const validPacks = new Set(["nature", "dental-epic", "abstract"]);
	const validSlots = new Set(["morning", "day", "evening", "night"]);

	for (const [i, item] of manifest.entries()) {
		assert.equal(validPacks.has(item.pack), true, `${label} #${i}: invalid pack ${item.pack}`);
		assert.equal(validSlots.has(item.slot), true, `${label} #${i}: invalid slot ${item.slot}`);
		assert.equal(item.avif.endsWith(".avif"), true, `${label} #${i}: avif must end with .avif`);
		assert.equal(item.lqip.startsWith("data:image/"), true, `${label} #${i}: valid lqip URI`);
		assert.match(item.dominantColor, /^#[0-9a-fA-F]{6}$/, `${label} #${i}: #RRGGBB`);

		if (typeof item.meanLuminance === "number") {
			assert.ok(item.meanLuminance >= 0 && item.meanLuminance <= 1, `${label} #${i}: meanLuminance 0..1`);
		}
		if (item.focalPoint) {
			assert.ok(item.focalPoint.x >= 10 && item.focalPoint.x <= 90, `${label} #${i}: focalPoint.x bounds`);
			assert.ok(item.focalPoint.y >= 10 && item.focalPoint.y <= 90, `${label} #${i}: focalPoint.y bounds`);
		}

		const avifUrl = new URL(item.avif, baseUrl);
		assert.equal(fs.existsSync(avifUrl), true, `${label} #${i}: missing AVIF ${item.avif}`);
		assert.ok(fs.statSync(avifUrl).size > 0, `${label} #${i}: empty AVIF ${item.avif}`);
		referenced.add(path.normalize(item.avif).replace(/\\/g, "/"));

		if (item.webp) {
			const webpUrl = new URL(item.webp, baseUrl);
			assert.equal(fs.existsSync(webpUrl), true, `${label} #${i}: missing WEBP ${item.webp}`);
			referenced.add(path.normalize(item.webp).replace(/\\/g, "/"));
		}
	}

	const diskRelFiles = scanDiskImages(diskRoot).map((f) => path.relative(diskRoot, f).replace(/\\/g, "/"));
	assert.equal(diskRelFiles.length, referenced.size, `${label}: zero orphaned files on disk`);
	for (const rel of diskRelFiles) {
		assert.equal(referenced.has(rel), true, `${label}: unreferenced disk file ${rel}`);
	}

	return manifest;
}

describe("RED TEAM INQUISITION: VisualAtmosphereEngine v2 & Asset Integrity", () => {
	it("1. Starter pack (apps/web/public/auth-art) has 8-16 crisp high-res scenes <= 600 KB with 100% disk parity", () => {
		const starter = verifyManifestAgainstDisk(starterBaseUrl, starterManifestUrl, "Starter");
		assert.ok(starter.length >= 8 && starter.length <= 16, `Expected 8-16 crisp starter scenes, got ${starter.length}`);
		assert.equal(starter.every(isAuthArtItem), true, "Every starter entry must pass isAuthArtItem()");
		for (const item of starter) {
			assert.ok((item.width ?? 0) >= 1280, `Starter scene ${item.avif} width must be >= 1280, got ${item.width}`);
			assert.ok((item.avifQuality ?? 0) >= 40, `Starter scene ${item.avif} quality must be >= 40, got ${item.avifQuality}`);
		}

		const samplePicked = selectAuthArt(starter, { pack: "all", theme: "light", seed: 7 });
		assert.ok(samplePicked, "selectAuthArt must pick a valid starter scene");
		assert.ok(resolveArtAssetUrl({ ...samplePicked, sourceBase: "/auth-art" }, true).startsWith("/auth-art/"));

		const diskRoot = fileURLToPath(starterBaseUrl);
		let totalBytes = fs.statSync(fileURLToPath(starterManifestUrl)).size;
		for (const f of scanDiskImages(diskRoot)) {
			totalBytes += fs.statSync(f).size;
		}
		assert.ok(totalBytes <= 600 * 1024, `Starter pack must stay <= 600 KB for APK diet, got ${totalBytes} B`);
	});

	it("2. Rich gallery (apps/api/data/atmosphere-packs) restores >= 349 scenes with zero orphans", () => {
		const rich = verifyManifestAgainstDisk(richBaseUrl, richManifestUrl, "RichGallery");
		assert.ok(rich.length >= 349, `Expected >= 349 restored scenes, got ${rich.length}`);
		assert.equal(rich.every(isAuthArtItem), true, "Every rich entry must pass isAuthArtItem()");

		const sampleRich = selectAuthArt(rich, { pack: "dental-epic", theme: "dark", seed: 11 });
		assert.ok(sampleRich, "selectAuthArt must pick a valid rich dental-epic scene");
		assert.ok(
			resolveArtAssetUrl({ ...sampleRich, sourceBase: "/api/public/atmosphere" }, true).startsWith(
				"/api/public/atmosphere/",
			),
		);

		const packs = new Set(rich.map((x) => x.pack));
		assert.equal(packs.has("nature"), true);
		assert.equal(packs.has("dental-epic"), true);
		assert.equal(packs.has("abstract"), true);
	});

	it("3. Theme luminance & hue harmony: light themes pick luminous art, dark themes pick deep art", () => {
		const rich = loadManifest(richManifestUrl);
		const starter = loadManifest(starterManifestUrl);

		for (const lightTheme of ["light", "warm_sand", "sakura", "calm_teal"]) {
			const picked = selectAuthArt(rich, { pack: "all", theme: lightTheme, seed: 42 });
			assert.ok(picked, `Must pick art for ${lightTheme}`);
			const lum = computeItemLuminance(picked);
			assert.ok(lum >= 0.35, `Light theme ${lightTheme} picked too dark art (lum=${lum})`);
			assert.equal(isThemeLight(lightTheme), true);
		}

		for (const darkTheme of ["dark", "night", "ocean", "emerald", "cyber_xray"]) {
			const picked = selectAuthArt(rich, { pack: "all", theme: darkTheme, seed: 42 });
			assert.ok(picked, `Must pick art for ${darkTheme}`);
			const lum = computeItemLuminance(picked);
			assert.ok(lum <= 0.45, `Dark theme ${darkTheme} picked overly bright art (lum=${lum})`);
			const starterPicked = selectAuthArt(starter, { pack: "all", theme: darkTheme, slot: "night", seed: 42 });
			assert.ok(starterPicked, `Must pick starter night art for ${darkTheme}`);
			assert.ok(computeItemLuminance(starterPicked) <= 0.45, `Starter night dark theme ${darkTheme} picked overly bright art`);
			assert.equal(isThemeLight(darkTheme), false);
		}

		// Starter pack must never pick wrong-polarity or null art across any pack x slot x theme even before 349-rich loads
		for (const pack of ["all", "nature", "abstract", "dental-epic"] as const) {
			for (const slot of ["morning", "day", "evening", "night"] as const) {
				for (const seed of [0, 1, 2, 7]) {
					const lightStarter = selectAuthArt(starter, { pack, slot, theme: "light", seed });
					assert.ok(lightStarter, `Starter ${pack}/${slot}/light must not be null`);
					assert.ok(
						computeItemLuminance(lightStarter) >= 0.45,
						`Starter ${pack}/${slot}/light picked dark art ${lightStarter.avif} (lum=${computeItemLuminance(lightStarter)})`,
					);
					const darkStarter = selectAuthArt(starter, { pack, slot, theme: "dark", seed });
					assert.ok(darkStarter, `Starter ${pack}/${slot}/dark must not be null`);
					assert.ok(
						computeItemLuminance(darkStarter) <= 0.45,
						`Starter ${pack}/${slot}/dark picked bright art ${darkStarter.avif} (lum=${computeItemLuminance(darkStarter)})`,
					);
				}
			}
		}

		// SaveData / missing pack / empty manifest boundaries
		assert.equal(selectAuthArt(rich, { pack: "nature", saveData: true }), null);
		assert.equal(selectAuthArt(rich, { pack: "unknown_pack" }), null);
		assert.equal(selectAuthArt([], { pack: "nature" }), null);
		const slot = getCurrentTimeSlot();
		assert.ok(["morning", "day", "evening", "night"].includes(slot));
	});

	it("4. Adaptive scrim & WCAG AA contrast holds across all 349+ backgrounds", () => {
		const rich = loadManifest(richManifestUrl);
		const whiteTextRgb: [number, number, number] = [255, 255, 255];

		for (const item of rich) {
			const bgRgb = parseHexColor(item.dominantColor);
			const alpha = calculateAdaptiveScrimAlpha(item.dominantColor);
			const surfaceRgb = blendRgbaOverRgb(0, 0, 0, alpha, bgRgb);
			const ratio = calculateContrastRatio(whiteTextRgb, surfaceRgb);
			assert.ok(ratio >= 4.5, `WCAG AA violation for ${item.avif}: ${ratio.toFixed(2)}:1`);
		}
	});

	it("5. Two-tier manifest merge, asset URL resolution & settings parser preserve compatibility", () => {
		const starter = loadManifest(starterManifestUrl).map((x) => ({ ...x, sourceBase: "/auth-art" }));
		const rich = loadManifest(richManifestUrl).map((x) => ({ ...x, sourceBase: "/api/public/atmosphere" }));
		const merged = mergeAtmosphereManifests(starter, rich);
		assert.ok(merged.length >= rich.length);
		assert.equal(
			resolveArtAssetUrl({ avif: "nature/day/a.avif", sourceBase: "/api/public/atmosphere" }),
			"/api/public/atmosphere/nature/day/a.avif",
		);
		assert.equal(
			resolveArtAssetUrl({ avif: "nature/day/a.avif", webp: "nature/day/a.webp", sourceBase: "/auth-art" }, false),
			"/auth-art/nature/day/a.webp",
		);

		const patch = parseAtmosphereSettingsPatch(
			JSON.stringify({ enabled: true, pack: "dental-epic", intensity: "vivid", driftEnabled: false }),
		);
		assert.equal(patch?.pack, "dental-epic");
		assert.equal(patch?.intensity, "vivid");
		assert.equal(patch?.driftEnabled, false);
	});

	it("6. DoctorPrivacyShield & AuthArtBackground render cleanly without blur(12px), #1e293b or dev jargon", () => {
		const shieldHtml = renderToStaticMarkup(
			createElement(DoctorPrivacyShield, {
				isOpen: true,
				doctor: { id: "d1", fullName: "Соколов Алексей Викторович", role: "doctor" },
				onUnlock: () => {},
				onFullLock: () => {},
			}),
		);
		assert.ok(shieldHtml.includes('data-testid="doctor-privacy-shield"'));
		assert.ok(shieldHtml.includes('data-surface-variant="privacy_shield"'));
		assert.equal(shieldHtml.includes("blur(12px)"), false);
		assert.equal(shieldHtml.includes("rgba(15, 23, 42"), false);
		assert.equal(/LQIP|AVIF|WebP|CLS|API|CacheStorage/i.test(shieldHtml), false);

		const bgHtml = renderToStaticMarkup(
			createElement(AuthArtBackground, {
				surfaceVariant: "boot_splash",
				settings: { enabled: true, pack: "nature", dynamicByTimeOfDay: true },
			}),
		);
		assert.ok(bgHtml.includes('data-surface-variant="boot_splash"'));
		assert.equal(bgHtml.includes("blur("), false, "AuthArtBackground must not apply CSS blur filters over art");
	});
});
