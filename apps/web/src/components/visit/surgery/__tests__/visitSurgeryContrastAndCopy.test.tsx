import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import React from "react";
import { renderToString } from "react-dom/server";
import { CANONICAL_SURGICAL_OPERATION_NORMS } from "@dental/shared";
import { COMMON_SURGERY_TEETH } from "../../../surgery/surgeryCatalogData";
import { onClinicEvent, type ToastPayload } from "../../../../lib/clinicEventBus";
import {
	collectWcagFailures,
	contrastRatio,
	parseColor,
	parseTokensCss,
	resolveToken,
} from "../../../../tests/helpers/cssTokenContrast";
import { VisitSurgeryExtractionBar } from "../VisitSurgeryExtractionBar";
import { VisitSurgeryImplantBar } from "../VisitSurgeryImplantBar";
import { VisitSurgeryPerioBar } from "../VisitSurgeryPerioBar";
import { VisitSurgerySinusGbrBar } from "../VisitSurgerySinusGbrBar";
import { ExtractionComplexitySelector } from "../barModules/ExtractionComplexitySelector";
import { ImplantSystemSelector } from "../barModules/ImplantSystemSelector";
import { SinusGraftSelector } from "../barModules/SinusGraftSelector";
import { SinusMembraneSelector } from "../barModules/SinusMembraneSelector";
import { VisitSurgeryFooterActions } from "../modules/VisitSurgeryFooterActions";
import { VisitSurgeryHeader } from "../modules/VisitSurgeryHeader";
import { VisitSurgeryNormsGrid } from "../modules/VisitSurgeryNormsGrid";
import { VisitSurgeryToothSelector } from "../modules/VisitSurgeryToothSelector";
import { useVisitSurgeryState } from "../modules/useVisitSurgeryState";

const ALL_THEMES = [
	"light",
	"dark",
	"night",
	"oled",
	"calm_teal",
	"contrast",
	"sakura",
	"ocean",
	"emerald",
	"cyber_xray",
	"warm_sand",
] as const;

const DARK_THEMES = new Set(["dark", "night", "oled", "ocean", "emerald", "cyber_xray"]);
const TOKENS_CSS_PATH = path.resolve(
	path.dirname(fileURLToPath(import.meta.url)),
	"../../../../styles/layers/01-tokens.css",
);
const PARSED_TOKENS = parseTokensCss(readFileSync(TOKENS_CSS_PATH, "utf8"));

function findElementByTestId(node: unknown, testId: string): { props?: Record<string, unknown> } | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const item of node) {
			const found = findElementByTestId(item, testId);
			if (found) return found;
		}
		return null;
	}
	const rec = node as { props?: Record<string, unknown> };
	if (rec.props?.["data-testid"] === testId) return rec;
	return findElementByTestId(rec.props?.children, testId);
}

function assertNoRawPrimaryTextClass(html: string, label: string): void {
	assert.equal(
		html.includes("text-[var(--primary)]"),
		false,
		`${label} must not render raw text-[var(--primary)] (fails WCAG AA in 6 dark themes)`,
	);
	assert.equal(
		html.includes("--primary-rgb"),
		false,
		`${label} must not reference undefined --primary-rgb token`,
	);
	assert.equal(
		/<button[^>]*\sdisabled(?:=""|=|\s|>)/i.test(html),
		false,
		`${label} must keep clinical buttons unlocked (Mandate 8e)`,
	);
}

describe("Batch53: VisitSurgery 11-theme WCAG AA contrast & pure display copy", () => {
	it("1. verifies rendered --primary-text tokens pass >= 4.5:1 across all 11 themes (while raw --primary fails in 6 dark themes)", () => {
		const barHtml = renderToString(
			<VisitSurgeryExtractionBar effectiveTooth={36} onApplyProtocolText={() => {}} onAddToInvoice={() => {}} />,
		);
		assert.ok(barHtml.includes("bg-[var(--paper-soft)]"));
		assert.ok(barHtml.includes("text-[var(--primary-text)]"));
		assertNoRawPrimaryTextClass(barHtml, "VisitSurgeryExtractionBar");

		const pairs: readonly (readonly [string, string])[] = [
			["--primary-text", "--paper"],
			["--primary-text", "--paper-soft"],
			["--primary-text", "--teal-soft"],
			["--ink", "--paper-soft"],
		];

		for (const theme of ALL_THEMES) {
			const failures = collectWcagFailures(PARSED_TOKENS, theme, pairs, ["--paper", "--paper-soft"]);
			assert.deepEqual(failures, [], `WCAG AA failures in theme ${theme}: ${failures.join("; ")}`);

			if (DARK_THEMES.has(theme)) {
				const primary = parseColor(resolveToken(PARSED_TOKENS, "--primary", theme)!.value);
				const paperSoft = parseColor(resolveToken(PARSED_TOKENS, "--paper-soft", theme)!.value);
				assert.ok(
					contrastRatio(primary, paperSoft) < 4.5,
					`Expected raw --primary to fail AA on --paper-soft in dark theme ${theme}`,
				);
			}
		}
	});

	it("2. renders all 12 visit/surgery components without raw text-[var(--primary)] or undefined --primary-rgb", () => {
		const implantNorm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_implant_standard")!;
		const perioNorm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.category === "perio_surgery")!;
		assert.ok(implantNorm);
		assert.ok(perioNorm);

		const noop = () => {};
		const cases: readonly [string, React.ReactElement][] = [
			[
				"VisitSurgeryExtractionBar",
				<VisitSurgeryExtractionBar effectiveTooth={36} onApplyProtocolText={noop} onAddToInvoice={noop} />,
			],
			[
				"VisitSurgeryImplantBar",
				<VisitSurgeryImplantBar
					implantBrand="Корейская конусная система 11° SLA"
					setImplantBrand={noop}
					implantDiameter={4.0}
					setImplantDiameter={noop}
					implantLength={10}
					setImplantLength={noop}
					implantTorque={35}
					setImplantTorque={noop}
					implantIsq={72}
					setImplantIsq={noop}
					implantCap="fdm"
					setImplantCap={noop}
					implantSuture=""
					setImplantSuture={noop}
					onApplyPreset={noop}
				/>,
			],
			[
				"VisitSurgeryPerioBar",
				<VisitSurgeryPerioBar effectiveTooth={31} norm={perioNorm} onApplyProtocolText={noop} onAddToInvoice={noop} />,
			],
			[
				"VisitSurgerySinusGbrBar",
				<VisitSurgerySinusGbrBar effectiveTooth={16} onApplyProtocolText={noop} onAddToInvoice={noop} />,
			],
			[
				"ExtractionComplexitySelector",
				<ExtractionComplexitySelector complexity="simple" onComplexityChange={noop} onAddServicesToInvoice={noop} />,
			],
			[
				"ImplantSystemSelector",
				<ImplantSystemSelector implantBrand="" setImplantBrand={noop} onApplyPreset={noop} />,
			],
			[
				"SinusGraftSelector",
				<SinusGraftSelector selectedGraft="" onGraftSelect={noop} onAddServicesToInvoice={noop} />,
			],
			[
				"SinusMembraneSelector(hasPins=true)",
				<SinusMembraneSelector selectedMembrane="" hasPins={true} onMembraneSelect={noop} onTogglePins={noop} />,
			],
			[
				"VisitSurgeryHeader",
				<VisitSurgeryHeader effectiveTooth={36} isSterileGloveMode={true} onToggleSterileMode={noop} onOpenImplantModal={noop} />,
			],
			[
				"VisitSurgeryNormsGrid",
				<VisitSurgeryNormsGrid norms={CANONICAL_SURGICAL_OPERATION_NORMS} selectedNormId={implantNorm.id} onSelectNorm={noop} />,
			],
			[
				"VisitSurgeryToothSelector",
				<VisitSurgeryToothSelector effectiveTooth={36} commonTeeth={COMMON_SURGERY_TEETH} onSelectTooth={noop} />,
			],
		];

		for (const [name, element] of cases) {
			const html = renderToString(element);
			assertNoRawPrimaryTextClass(html, name);
			assert.ok(
				html.includes("text-[var(--primary-text)]"),
				`${name} must use text-[var(--primary-text)]`,
			);
		}

		// Footer in deducted state (hits VisitSurgeryFooterActions:149)
		function FooterDeductedProbe() {
			const base = useVisitSurgeryState({ activeTooth: 36 });
			return (
				<VisitSurgeryFooterActions
					s={{ ...base, currentNorm: implantNorm, isMaterialsDeducted: true }}
					patientName="Тест"
					doctorName="Врач"
				/>
			);
		}
		const footerHtml = renderToString(<FooterDeductedProbe />);
		assertNoRawPrimaryTextClass(footerHtml, "VisitSurgeryFooterActions(deducted)");
		assert.ok(footerHtml.includes("text-[var(--primary-text)]"));
		assert.ok(footerHtml.includes("bg-[var(--primary-soft)]"));

		// Primary CTA in ExtractionBar keeps text-white
		const extractionHtml = renderToString(
			<VisitSurgeryExtractionBar effectiveTooth={36} onApplyProtocolText={noop} onAddToInvoice={noop} />,
		);
		const primaryBtn = extractionHtml.match(/<button[^>]*data-testid="btn-uncomplicated-extraction-norm"[^>]*>/);
		assert.ok(primaryBtn?.[0], "Missing btn-uncomplicated-extraction-norm");
		assert.ok(primaryBtn[0].includes("bg-[var(--primary)]") && primaryBtn[0].includes("text-[var(--primary-fg)]"));

		// Display 'ё' in SinusGbrBar and PerioBar
		const sinusHtml = renderToString(
			<VisitSurgerySinusGbrBar effectiveTooth={16} onApplyProtocolText={noop} onAddToInvoice={noop} />,
		);
		assert.ok(sinusHtml.includes("графт внесён"));
		assert.equal(sinusHtml.includes("графт внесен"), false);

		const perioHtml = renderToString(
			<VisitSurgeryPerioBar effectiveTooth={31} norm={perioNorm} onApplyProtocolText={noop} onAddToInvoice={noop} />,
		);
		assert.ok(perioHtml.includes("протокол применён"));
		assert.equal(perioHtml.includes("протокол применен"), false);
	});

	it("3. PerioBar patient memo uses proper 'ё' ('жёсткой щёткой', 'солёное') when copied", async () => {
		const perioNorm = CANONICAL_SURGICAL_OPERATION_NORMS.find((n) => n.category === "perio_surgery")!;
		assert.ok(perioNorm);
		let copiedText = "";
		const origNav = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		Object.defineProperty(globalThis, "navigator", {
			configurable: true,
			value: {
				clipboard: {
					writeText: async (text: string) => {
						copiedText = text;
					},
				},
			},
		});
		const toasts: ToastPayload[] = [];
		const unsub = onClinicEvent("toast:show", (p) => toasts.push(p));
		let tree: React.ReactElement | null = null;
		try {
			function CapturePerio() {
				tree = VisitSurgeryPerioBar({
					effectiveTooth: 31,
					norm: perioNorm,
					onApplyProtocolText: () => {},
				}) as React.ReactElement;
				return tree;
			}
			renderToString(<CapturePerio />);
			const copyBtn = findElementByTestId(tree, "btn-copy-perio-post-op-memo");
			assert.ok(copyBtn && typeof copyBtn.props?.onClick === "function");
			(copyBtn.props.onClick as () => void)();
			await new Promise((r) => setTimeout(r, 15));
			assert.ok(copiedText.includes("жёсткой щёткой"));
			assert.ok(copiedText.includes("солёное"));
			assert.equal(copiedText.includes("жесткой щеткой"), false);
			assert.equal(copiedText.includes("соленое"), false);
			assert.ok(toasts.some((t) => t.type === "success"));
		} finally {
			unsub();
			if (origNav) Object.defineProperty(globalThis, "navigator", origNav);
			else Reflect.deleteProperty(globalThis, "navigator");
		}
	});
});
