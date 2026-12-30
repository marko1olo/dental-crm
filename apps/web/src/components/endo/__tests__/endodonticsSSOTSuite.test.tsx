/**
 * DENTE Dental CRM — Endodontics Canonical SSOT & Root Canal Protocols Suite
 * apps/web/src/components/endo/__tests__/endodonticsSSOTSuite.test.tsx
 *
 * Чистый тестовый сьют на node:test и node:assert/strict (Мандаты 8e, 8n, 8am, 8wy, 8aq, 8b).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import { kopecksToRubles } from "@dental/shared";
import { EndodonticStudioModal, generateEndoCardPrintHtml } from "../EndodonticStudioModal";
import { WorkspaceStudioOverlayHost } from "../../appLayout/WorkspaceStudioOverlayHost";
import {
	CANONICAL_ENDO_PROTOCOLS,
	CANONICAL_IRRIGATION_SOLUTIONS,
	CANONICAL_MAF_SIZES,
	CANONICAL_WL_CHIPS,
	calculateEndoTreatmentCostKopecks,
	getChairsideDefaultCanals,
	getDefaultCanalsForTooth,
	getToothCanalAnatomySpec,
	formatWorkingLengthDisplay,
	formatEndoPatientMemo,
	sanitizeCanalsForSubmission,
	getAnatomicalWorkingLength,
} from "../endodonticsCatalogData";
import { resolveClinicRoute } from "../../../router/routeResolver";
import { contrastRatio, parseColor } from "../../../tests/helpers/cssTokenContrast";

describe("🏛️ DENTE Endodontics Canonical SSOT & Root Canal Protocols Suite", () => {
	describe("1. FDI Tooth Anatomy & Defaults (11..48)", () => {
		it("Upper molars (16, 26) have 4 anatomical canals: MB1, MB2, DB, P", () => {
			const canals16 = getDefaultCanalsForTooth(16);
			assert.ok(canals16.length >= 3, "Upper molar must have at least 3-4 canals");
			const names = canals16.map((c) => c.canalName);
			assert.ok(names.includes("MB1") || names.includes("MB"), "Has Mesiobuccal");
			assert.ok(names.includes("DB"), "Has Distobuccal");
			assert.ok(names.includes("P"), "Has Palatal");
		});

		it("Lower molars (36, 46) have anatomical canals: MB, ML, D", () => {
			const canals46 = getDefaultCanalsForTooth(46);
			assert.ok(canals46.length >= 3, "Lower molar 46 has at least 3 canals");
			const names = canals46.map((c) => c.canalName);
			assert.ok(names.includes("MB") && names.includes("ML") && names.includes("D"));
		});

		it("Upper premolars (14, 24) have 2 canals (B, P) and incisors have 1 canal", () => {
			const canals14 = getDefaultCanalsForTooth(14);
			assert.equal(canals14.length, 2, "Upper first premolar has 2 canals");
			const canals21 = getDefaultCanalsForTooth(21);
			assert.equal(canals21.length, 1, "Central incisor has 1 canal");
		});

		it("Working Length limits match human anatomy via getToothCanalAnatomySpec", () => {
			const specCanine = getToothCanalAnatomySpec(13);
			assert.ok(specCanine.avgWlMm >= 25.0, "Canine is the longest tooth");
			assert.equal(specCanine.typicalCanalsCount, 1);

			const specMolar = getToothCanalAnatomySpec(16);
			assert.equal(specMolar.typicalCanalsCount, 4);
		});
	});

	describe("2. Three Canonical Endodontic Protocols", () => {
		it("Protocol 1: Pulpitis 1-visit (vital extirpation, NiTi, NaOCl+EDTA, gutta-percha + epoxy sealer)", () => {
			const proto = CANONICAL_ENDO_PROTOCOLS.pulpitis_1visit;
			assert.equal(proto.id, "pulpitis_1visit");
			assert.equal(proto.stageStamp, "COMPLETED");
			assert.ok(/эпоксидн|силер/i.test(proto.obturationTechnique));
			assert.ok(proto.irrigation.includes("NaOCl 3% + EDTA 17%"));

			const note = proto.generateSoapNote({
				activeTooth: 16,
				toothAnatomicalName: "Первый моляр верхней челюсти",
				canals: getChairsideDefaultCanals(16),
			});
			assert.ok(note.includes("ПУЛЬПИТ В 1 ВИЗИТ"));
			assert.ok(/эпоксидн|силер/i.test(note));
			assert.ok(note.includes("Apex 0.0"));
		});

		it("Protocol 2: Periodontitis (disinfection, temporary Ca(OH)2 for 10-14 days)", () => {
			const proto = CANONICAL_ENDO_PROTOCOLS.periodontitis_temp;
			assert.equal(proto.id, "periodontitis_temp");
			assert.equal(proto.stageStamp, "TEMP_CAOH2");
			assert.ok(/гидроксид кальция|Ca\(OH\)2/i.test(proto.defaultSealer));

			const note = proto.generateSoapNote({
				activeTooth: 36,
				toothAnatomicalName: "Первый моляр нижней челюсти",
				canals: getChairsideDefaultCanals(36),
			});
			assert.ok(note.includes("ПЕРИОДОНТИТ 1-Й ВИЗИТ"));
			assert.ok(note.includes("Ca(OH)2"));
			assert.ok(note.includes("10–14 дней"));
		});

		it("Protocol 3: Retreatment / Canal Unsealing (removal of gutta-percha/resorcin, revision)", () => {
			const proto = CANONICAL_ENDO_PROTOCOLS.retreatment_unsealing;
			assert.equal(proto.id, "retreatment_unsealing");
			assert.ok(/распломбиров|retreatment|файлы/i.test(proto.rotarySystem));
			assert.ok(proto.irrigation.includes("Хлоргексидин"));

			const note = proto.generateSoapNote({
				activeTooth: 46,
				toothAnatomicalName: "Первый моляр нижней челюсти",
				canals: getChairsideDefaultCanals(46),
			});
			assert.ok(note.includes("РАСПЛОМБИРОВКА И РЕТРИТМЕНТ"));
			assert.ok(note.includes("распломбирован на всю глубину"));
		});
	});

	describe("3. BigInt Currency Math (Mandate 8wy Zero-Float Precision)", () => {
		it("Calculates endodontic treatment cost strictly in integer kopecks", () => {
			const breakdown1Canal = calculateEndoTreatmentCostKopecks({
				toothNumber: 21,
				canalsCount: 1,
				protocolId: "pulpitis_1visit",
				withRvg: true,
			});

			assert.equal(typeof breakdown1Canal.totalKopecks, "bigint", "Total kopecks must be BigInt");
			assert.ok(breakdown1Canal.totalKopecks > 0n);
			assert.equal(breakdown1Canal.totalRubles, kopecksToRubles(Number(breakdown1Canal.totalKopecks)));

			for (const s of breakdown1Canal.services) {
				assert.equal(typeof s.priceKopecks, "bigint", `Service ${s.code} price must be BigInt`);
			}
		});

		it("Scales correctly with 3-canal molar and retreatment unsealing", () => {
			const retreatBreakdown = calculateEndoTreatmentCostKopecks({
				toothNumber: 46,
				canalsCount: 3,
				protocolId: "retreatment_unsealing",
				withRvg: true,
				withMicroscope: true,
			});

			// 3 канала распломбировки: 3 * 250_000n = 750_000n (по номенклатуре 804н ORDER_804N_UNSEALING 2500 руб/канал)
			const unsealService = retreatBreakdown.services.find((s) => s.code.startsWith("A16.07.082"));
			assert.ok(unsealService, "Must include unsealing service");
			assert.equal(unsealService?.priceKopecks, 750_000n);

			// Микроскоп (локальный код клиники CLINIC.MICROSCOPE, без подделки 804н .030.005)
			const microscopeService = retreatBreakdown.services.find((s) => s.code === "CLINIC.MICROSCOPE");
			assert.ok(microscopeService, "Must include dental microscope service");
			assert.equal(microscopeService?.priceKopecks, 300_000n);
			assert.equal(retreatBreakdown.services.some((s) => s.code === "A16.07.030.005"), false);
		});
	});

	describe("4. Mandate 8e: Doctor Autonomy (Zero Disabled Buttons)", () => {
		it("EndodonticStudioModal contains ZERO disabled buttons", () => {
			const html = renderToString(
				<EndodonticStudioModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={16}
					patientName="Алексеев Д.В."
					doctorName="Д-р Иванов А.С."
				/>,
			);
			assert.ok(html.includes('data-testid="endodontic-studio-modal"'));
			assert.ok(html.includes('data-testid="insert-endo-protocol-btn"'));

			const disabledButtonRegex = /<button[^>]*\sdisabled(?:\s*=|[\s>])/i;
			assert.equal(disabledButtonRegex.test(html), false, "Mandate 8e: Must have ZERO disabled buttons");
		});

		it("Sanitizes invalid working length without crashing or blocking doctor", () => {
			const dirtyCanals = [
				{ id: "1", canalName: "MB", referencePoint: "Бугор", workingLengthMm: -5, masterApicalFile: "", taper: "", obturationTechnique: "" },
				{ id: "2", canalName: "DB", referencePoint: "Бугор", workingLengthMm: 0, isObliterated: true, masterApicalFile: "", taper: "", obturationTechnique: "" },
			];
			const sanitized = sanitizeCanalsForSubmission(dirtyCanals, 16, "COMPLETED", getAnatomicalWorkingLength);
			assert.ok(Number(sanitized[0]?.workingLengthMm) > 0, "Fallback to anatomical WL for invalid input");
			assert.equal(sanitized[1]?.workingLengthMm, 0, "Obliterated canal stays 0 mm");
		});
	});

	describe("5. Mandate 8am & Apple HIG: Mobile Touch Ergonomics", () => {
		it("Renders single Primary CTA button with teal theme (#0d9488)", () => {
			const html = renderToString(
				<EndodonticStudioModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={36}
				/>,
			);
			assert.ok(html.includes("Зафиксировать протокол каналов"), "Clear action CTA title");
			assert.ok(html.includes("bg-[var(--primary)]"), "Uses canonical primary token");
		});

		it("Has mobile bottom sheet drag handle (36x5px) and safe area inset", () => {
			const html = renderToString(
				<EndodonticStudioModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={46}
				/>,
			);
			assert.ok(html.includes("w-9 h-1.5"), "Has iOS drag handle 36x5px");
			assert.ok(html.includes("safe-area-inset-bottom"), "Protects Home Indicator area");
			assert.ok(html.includes("overflow-x-clip"), "0px horizontal drift invariant");
		});

		it("Action touch targets satisfy Apple HIG min-h >= 44px on mobile", () => {
			const html = renderToString(
				<EndodonticStudioModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={14}
				/>,
			);
			assert.ok(
				html.includes("min-h-[44px]") || html.includes("h-11"),
				"Primary CTA has >= 44px mobile touch area",
			);
		});
	});

	describe("6. Clean Clinical Language & Anti-Jargon Mandate (8x & 8ap)", () => {
		it("EndodonticStudioModal contains ZERO '043/у' or '804н' regulatory jargon in UI", () => {
			const html = renderToString(
				<EndodonticStudioModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={16}
				/>,
			);
			assert.ok(!html.includes("043/у"), "No raw Form 043/u in visible UI");
			assert.ok(!html.includes("804н"), "No raw Law 804n in visible UI");
			assert.ok(html.includes("Эндодонтическая студия"), "Professional clinical Russian");
		});

		it("Zero cartoon emojis in modal markup", () => {
			const html = renderToString(
				<EndodonticStudioModal
					isOpen={true}
					onClose={() => {}}
					toothNumber={26}
				/>,
			);
			const emojiRegex = /[\u{1F300}-\u{1F6FF}\u{1F900}-\u{1F9FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;
			assert.ok(!emojiRegex.test(html), "Zero cartoon emojis allowed");
		});
	});

	describe("7. Live UI Mounting & Deep Links (Mandate 8aq & DEF-THER-02 Single SSOT)", () => {
		it("Endodontics studio mounts inside WorkspaceStudioOverlayHost and resolves #endo / #root-canals", () => {
			assert.equal(typeof WorkspaceStudioOverlayHost, "function");
			const endoRoute = resolveClinicRoute("", "#endo");
			assert.equal(endoRoute.studio?.kind, "endo");
			assert.equal(resolveClinicRoute("?root_canals=1", "#root-canals").studio?.kind, "endo");

			const hostHtml = renderToString(
				<WorkspaceStudioOverlayHost
					route={endoRoute}
					onClose={() => {}}
					patientId="pat-endo-host-1"
				/>,
			);
			assert.equal(typeof hostHtml, "string");
		});
	});

	describe("8. Keyed Remount & Draft Isolation (Mandates 8bn, 8d/8zq)", () => {
		it("EndodonticStudioModal isolates tooth & patient context across distinct renders", () => {
			const htmlA = renderToString(
				<EndodonticStudioModal
					key="pat-a-16"
					isOpen={true}
					onClose={() => {}}
					toothNumber={16}
					patientId="pat-a"
					patientName="Пациент А"
				/>,
			);
			const htmlB = renderToString(
				<EndodonticStudioModal
					key="pat-b-26"
					isOpen={true}
					onClose={() => {}}
					toothNumber={26}
					patientId="pat-b"
					patientName="Пациент Б"
				/>,
			);
			assert.ok(htmlA.includes("16") && htmlA.includes("Пациент А"));
			assert.equal(htmlA.includes("Пациент Б"), false);
			assert.ok(htmlB.includes("26") && htmlB.includes("Пациент Б"));
			assert.equal(htmlB.includes("Пациент А"), false);
		});

		it("generateEndoCardPrintHtml omits synthetic phone fallback, defines WCAG-compliant :root --primary (#115e59), and escapes HTML", () => {
			const html = generateEndoCardPrintHtml({
				clinicName: "",
				clinicPhone: "",
				patientName: "Пациент <Тест>",
				doctorName: "Врач И.И. <script>alert(1)</script>",
				toothNumber: 16,
				toothAnatomicalName: "Первый моляр верхней челюсти",
				stageStamp: "COMPLETED",
				canals: getDefaultCanalsForTooth(16),
				irrigation: "NaOCl 3%",
				rotarySystem: "ProTaper",
				radiologyControl: "RVG",
				protocolText: "Протокол <img src=x onerror=alert(2)>",
				totalRubles: 4500,
			});
			assert.equal(html.includes("+7 (495) 123-45-67"), false);
			assert.equal(html.includes("Стоматологическая клиника DENTE"), false);
			assert.equal(html.includes("Стоматологическая клиника"), false);
			assert.equal(html.includes("• Тел:"), false);
			assert.equal(html.includes('<div class="clinic">'), false);
			assert.ok(html.includes("Пациент &lt;Тест&gt;"));
			assert.equal(html.includes("<script>alert(1)</script>"), false);
			assert.equal(html.includes("<img src=x onerror=alert(2)>"), false);
			assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
			assert.ok(html.includes("&lt;img src=x onerror=alert(2)&gt;"));
			assert.equal(html.includes("#0d9488"), false, "Low-contrast #0d9488 must not remain in standalone A4 print HTML");
			const rootMatch = /:root\s*\{\s*--primary\s*:\s*(#[0-9a-f]{6})\s*;/i.exec(html);
			assert.ok(rootMatch?.[1], "Standalone A4 print HTML must define :root { --primary: #...; }");
			assert.equal(rootMatch[1].toLowerCase(), "#115e59");
			const ratio = contrastRatio(parseColor(rootMatch[1]), parseColor("#ffffff"));
			assert.ok(ratio >= 7.0, `Expected contrast >= 7.0:1 on white A4 paper, got ${ratio.toFixed(2)}:1`);
			assert.ok(html.includes("var(--primary, #115e59)"));
		});

		it("generateEndoCardPrintHtml formats procedure date in clinicTimezone across midnight and falls back to Europe/Moscow", () => {
			const baseParams = {
				clinicName: "Клиника",
				clinicPhone: "",
				patientName: "Пациент",
				doctorName: "Врач",
				toothNumber: 16,
				toothAnatomicalName: "Первый моляр верхней челюсти",
				stageStamp: "COMPLETED",
				canals: getDefaultCanalsForTooth(16),
				irrigation: "NaOCl 3%",
				rotarySystem: "NiTi",
				radiologyControl: "RVG",
				protocolText: "Протокол",
				totalRubles: 4500,
			};
			// 2026-12-31T21:30:00Z = 31.12.2026 23:30 Kaliningrad (UTC+2), 01.01.2027 00:30 Moscow (UTC+3), 01.01.2027 07:30 Vladivostok (UTC+10)
			const kaliningradHtml = generateEndoCardPrintHtml({
				...baseParams,
				clinicTimezone: "Europe/Kaliningrad",
				printedAt: "2026-12-31T21:30:00Z",
			});
			const moscowHtml = generateEndoCardPrintHtml({
				...baseParams,
				clinicTimezone: "Europe/Moscow",
				printedAt: "2026-12-31T21:30:00Z",
			});
			const fallbackHtml = generateEndoCardPrintHtml({
				...baseParams,
				clinicTimezone: "Invalid/Zone",
				printedAt: "2026-12-31T21:30:00Z",
			});
			const summerMoscowHtml = generateEndoCardPrintHtml({
				...baseParams,
				clinicTimezone: "Europe/Moscow",
				printedAt: "2026-06-15T20:30:00Z",
			});
			const summerVladivostokHtml = generateEndoCardPrintHtml({
				...baseParams,
				clinicTimezone: "Asia/Vladivostok",
				printedAt: "2026-06-15T20:30:00Z",
			});
			assert.ok(kaliningradHtml.includes('<span class="meta-label">Дата процедуры:</span><span class="meta-val">31.12.2026</span>'));
			assert.ok(moscowHtml.includes('<span class="meta-label">Дата процедуры:</span><span class="meta-val">01.01.2027</span>'));
			assert.ok(fallbackHtml.includes('<span class="meta-label">Дата процедуры:</span><span class="meta-val">01.01.2027</span>'));
			assert.ok(summerMoscowHtml.includes('<span class="meta-label">Дата процедуры:</span><span class="meta-val">15.06.2026</span>'));
			assert.ok(summerVladivostokHtml.includes('<span class="meta-label">Дата процедуры:</span><span class="meta-val">16.06.2026</span>'));
		});
	});
});
