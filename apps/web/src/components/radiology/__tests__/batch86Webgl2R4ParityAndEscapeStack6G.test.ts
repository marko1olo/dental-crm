/**
 * batch86Webgl2R4ParityAndEscapeStack6G.test.ts
 *
 * Real 6G Contract, Parity, Boundary & Negative Verification Suite for Batch 86:
 * 1. WebGL2 panoramic shaders (`r16i` & `r16f`) remove `compressMetalHuForOpg` (~2318 HU cap)
 *    and `24.0/255.0` air-toe fog, preserve >3071 HU metal, guard `pow(0.0, y)`, and match
 *    `wrapOpgR4MetalShoulder` (`@dental/shared/radiology/opgR4SynthTone.ts`) mathematically.
 * 2. CBCT studio Escape & hotkey stack: `CBCT_STUDIO_OVERLAY_ID` +
 *    `CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID` + `isCbctStudioOverlayOnTop` +
 *    `handleCbctKeyDown` (`defaultPrevented`, `isComposing`, `shouldHandleEvent`).
 * 3. `reconstructPanoramicView` Z-clamp parity: auto mode (`centerZMm` omitted) clamps
 *    shifted arches inside volume bounds (`[-6..+6]`) with non-zero tissue rows, while
 *    explicit clinician `centerZMm` (`-24.0`, `+24.0`) is honored with pure black vacuum
 *    on out-of-bounds edges (Mandate 8e + WebGL2 parity).
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { wrapOpgR4MetalShoulder } from "@dental/shared/radiology";
import {
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER,
	CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F,
	PANORAMIC_FILM_CEIL,
	PANORAMIC_METAL_SHOULDER_OUT,
	PANORAMIC_METAL_SHOULDER_START,
	applyPanoramicMetalShoulder01,
	buildCbctPanoramicCurvedFragmentShader,
} from "../mpr/webgl/cbctPanoramicMprShaders";
import {
	OVERLAY_PRIORITY,
	clearModalBackStack,
	getModalBackStackDepth,
	initCapacitorHardwareBackStack,
	peekTopOverlayId,
	pushModalBackHandler,
} from "../../../native/mobile/modalBackStack";
import {
	CBCT_ACTIVE_TOOL_OVERLAY_ID,
	CBCT_DRAW_ARCH_OVERLAY_ID,
	CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID,
	CBCT_STUDIO_OVERLAY_ID,
	isCbctStudioOverlayOnTop,
	resolveCbctStudioEscapeAction,
} from "../studioModal/useCbctStudioHotkeys";
import { handleCbctKeyDown } from "../useCbctKeyboardShortcuts";
import { createEmptyCbctVolume } from "../cbctMprMath";
import {
	DEFAULT_MANDIBULAR_ARCH_ANCHORS,
	buildDentalArchCurve,
} from "../dentalCurveEngine";
import { reconstructPanoramicView } from "../cbctPanoramicCpuEngine";

describe("Batch 86: WebGL2 R4 parity, CBCT Escape stack & Z-clamp dual-mode (6G)", () => {
	afterEach(() => {
		clearModalBackStack();
	});

	it("1. Matches wrapOpgR4MetalShoulder mathematically above enamel with C1 continuity, monotonicity & NaN safety", () => {
		const uEnamelHi = PANORAMIC_METAL_SHOULDER_START;
		const yEnamelHi = PANORAMIC_METAL_SHOULDER_OUT;
		const slope = yEnamelHi / uEnamelHi;
		const baseLinear = (u: number) => u * slope;
		const sharedShoulder = wrapOpgR4MetalShoulder(baseLinear, uEnamelHi);

		// C1 seam continuity right at enamel boundary
		const seamVal = applyPanoramicMetalShoulder01(uEnamelHi, uEnamelHi, yEnamelHi, slope);
		assert.equal(seamVal, yEnamelHi);
		assert.ok(Math.abs(seamVal - sharedShoulder.yEnamelHi) < 1e-12);

		// 1:1 parity across enamel -> dense crowns -> titanium implants -> extreme metal spikes
		let prev = yEnamelHi;
		for (let u = uEnamelHi; u <= 10.0; u += 0.15) {
			const glslMirrored = applyPanoramicMetalShoulder01(u, uEnamelHi, yEnamelHi, slope);
			const sharedRef = sharedShoulder.eval01(u);
			assert.ok(Number.isFinite(glslMirrored), `Expected finite output at u=${u}`);
			assert.ok(
				Math.abs(glslMirrored - sharedRef) < 1e-6,
				`Parity drift at u=${u}: shader=${glslMirrored}, shared=${sharedRef}`,
			);
			assert.ok(glslMirrored >= prev, `Shoulder must be monotonic at u=${u}`);
			assert.ok(glslMirrored <= 0.996, `Shoulder must cap <= 0.996 at u=${u}`);
			prev = glslMirrored;
		}

		// High-metal separation (crown u=1.4 vs titanium post u=2.5 vs extreme spike u=50)
		const crown = applyPanoramicMetalShoulder01(1.4);
		const post = applyPanoramicMetalShoulder01(2.5);
		const extreme = applyPanoramicMetalShoulder01(50.0);
		assert.ok(crown > yEnamelHi + 0.05 && crown < post, `Crown (${crown}) must stay distinctly below post (${post})`);
		assert.ok(post < extreme && extreme <= 0.996, `Post (${post}) must stay below extreme (${extreme})`);
		assert.ok(Number.isFinite(applyPanoramicMetalShoulder01(Number.NaN)));
		assert.ok(Number.isFinite(applyPanoramicMetalShoulder01(Number.POSITIVE_INFINITY)));
		assert.equal(applyPanoramicMetalShoulder01(-5.0), yEnamelHi);
		assert.equal(PANORAMIC_FILM_CEIL, 246.0 / 255.0);
	});

	it("2. Emits valid R16I and R16F WebGL2 shaders free of compressMetalHuForOpg, 24/255 air fog & unguarded pow()", () => {
		const builtR16i = buildCbctPanoramicCurvedFragmentShader("r16i");
		const builtR16f = buildCbctPanoramicCurvedFragmentShader("r16f");
		assert.equal(builtR16i, CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER);
		assert.equal(builtR16f, CBCT_PANORAMIC_CURVED_FRAGMENT_SHADER_R16F);

		for (const [label, src] of [
			["r16i", builtR16i],
			["r16f", builtR16f],
		] as const) {
			assert.equal(src.includes("compressMetalHuForOpg"), false, `${label}: legacy compressMetalHuForOpg must be gone`);
			assert.equal(src.includes("24.0 / 255.0"), false, `${label}: legacy 24/255 air fog must be gone`);
			assert.equal(src.includes("log(1.0 + 4.0 * tAir)"), false, `${label}: legacy log air fog must be gone`);
			assert.ok(src.includes("float hu = effRawHu;"), `${label}: slab loop must pass raw HU without 1800 HU cap`);
			assert.ok(src.includes("float applyMetalShoulderRollOff("), `${label}: must define C1 metal shoulder helper`);
			assert.ok(src.includes("exp(-2.0 * tx)"), `${label}: must use clamped exp tanh approximation`);
			assert.ok(src.includes("max(3071.0, finalHU)"), `${label}: must not clip >3071 HU metal in unsharp clamp`);
			assert.ok(src.includes("float bodyFade = smoothstep(softVacHU, u_airCutoffHU + 40.0, finalHU);"), `${label}: must keep smooth black vacuum fade`);
			assert.ok(src.includes("normVal = (normVal > 0.0) ? pow(normVal, u_gamma) : 0.0;"), `${label}: gamma pow must guard >0`);
			assert.ok(src.includes("endoVal = (endoVal > 0.0) ? clamp(pow(endoVal, 1.35) * 1.08, 0.0, 1.0) : 0.0;"), `${label}: endo pow must guard >0`);

			// Ensure zero unguarded pow( call sites remain anywhere in the fragment shader code
			const unguardedPow = src
				.split("\n")
				.filter((line) => {
					const trimmed = line.trim();
					return (
						!trimmed.startsWith("//") &&
						!trimmed.startsWith("*") &&
						line.includes("pow(") &&
						!line.includes("> 0.0) ?")
					);
				});
			assert.deepEqual(unguardedPow, [], `${label}: unexpected unguarded pow() calls: ${unguardedPow.join(" | ")}`);
		}
	});

	it("3. Closes strictly one Escape layer at a time: W/L popover -> problem report -> draw-arch -> active tool -> maximize -> studio", () => {
		const targetWindow = new EventTarget();
		const prevWindow = (globalThis as { window?: unknown }).window;
		(globalThis as { window?: unknown }).window = targetWindow;
		let cleanupBack: (() => void) | null = null;
		try {
			cleanupBack = initCapacitorHardwareBackStack();
			const events: string[] = [];

			// Stack order matching live studio:
			// studio -> maximized viewport -> active tool -> draw arch -> problem report -> W/L popover
			pushModalBackHandler(
				CBCT_STUDIO_OVERLAY_ID,
				() => {
					events.push("close_studio");
					return true;
				},
				OVERLAY_PRIORITY.MODAL,
			);
			pushModalBackHandler(
				CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID,
				() => {
					events.push("restore_grid");
					return true;
				},
				OVERLAY_PRIORITY.MODAL,
			);
			pushModalBackHandler(
				CBCT_ACTIVE_TOOL_OVERLAY_ID,
				() => {
					events.push("reset_tool");
					return true;
				},
				OVERLAY_PRIORITY.MODAL,
			);
			pushModalBackHandler(
				CBCT_DRAW_ARCH_OVERLAY_ID,
				() => {
					events.push("cancel_draw_arch");
					return true;
				},
				OVERLAY_PRIORITY.MODAL + 1,
			);
			pushModalBackHandler(
				"dente-modal-cbct-problem-report",
				() => {
					events.push("close_problem_report");
					return true;
				},
				OVERLAY_PRIORITY.MODAL + 2,
			);
			pushModalBackHandler(
				"cbct-left-dock-wl-flyout",
				() => {
					events.push("close_wl_flyout");
					return true;
				},
				OVERLAY_PRIORITY.POPOVER,
			);

			assert.equal(getModalBackStackDepth(), 6);
			assert.equal(isCbctStudioOverlayOnTop(), false, "Studio must NOT be top while W/L flyout or report modal is open");

			// Studio hotkeys (tool switch, Escape fallback) must be ignored while W/L popover sits on top
			let toolToggled = 0;
			let studioClosedFallback = 0;
			const blockedTool = handleCbctKeyDown(
				{ key: "m", code: "KeyM" },
				{
					activeViewport: "axial",
					shouldHandleEvent: () => isCbctStudioOverlayOnTop(),
					onToggleMode: () => {
						toolToggled++;
					},
					onClose: () => {
						studioClosedFallback++;
					},
				},
			);
			const blockedEsc = handleCbctKeyDown(
				{ key: "Escape", code: "Escape" },
				{
					activeViewport: "axial",
					shouldHandleEvent: () => isCbctStudioOverlayOnTop(),
					onClose: () => {
						studioClosedFallback++;
					},
				},
			);
			assert.equal(blockedTool, false);
			assert.equal(blockedEsc, false);
			assert.equal(toolToggled, 0);
			assert.equal(studioClosedFallback, 0);

			// Escape inside an editable text input/textarea must NEVER close studio layers via handleCbctKeyDown
			const inputEsc = handleCbctKeyDown(
				{ key: "Escape", code: "Escape", target: { tagName: "TEXTAREA" } },
				{
					activeViewport: "axial",
					onClose: () => {
						studioClosedFallback++;
					},
				},
			);
			assert.equal(inputEsc, false);
			assert.equal(studioClosedFallback, 0);

			const fireEsc = () => {
				const ev = Object.assign(new Event("keydown", { bubbles: true, cancelable: true }), {
					key: "Escape",
					code: "Escape",
					isComposing: false,
				});
				targetWindow.dispatchEvent(ev);
				return ev;
			};

			// Escape #1: ONLY W/L flyout closes
			const esc1 = fireEsc();
			assert.deepEqual(events, ["close_wl_flyout"]);
			assert.equal(esc1.defaultPrevented, true);
			assert.equal(peekTopOverlayId(), "dente-modal-cbct-problem-report");
			assert.equal(isCbctStudioOverlayOnTop(), false, "Report modal still sits above studio");

			// Escape #2: ONLY CbctProblemReportModal closes
			fireEsc();
			assert.deepEqual(events, ["close_wl_flyout", "close_problem_report"]);
			assert.equal(peekTopOverlayId(), CBCT_DRAW_ARCH_OVERLAY_ID);
			assert.equal(isCbctStudioOverlayOnTop(), true, "Studio resumes top status after report modal closes");

			// Hotkey works again once report modal & flyout are closed
			const allowedTool = handleCbctKeyDown(
				{ key: "m", code: "KeyM" },
				{
					activeViewport: "axial",
					shouldHandleEvent: () => isCbctStudioOverlayOnTop(),
					onToggleMode: () => {
						toolToggled++;
					},
				},
			);
			assert.equal(allowedTool, true);
			assert.equal(toolToggled, 1);

			// Escape #3: cancels active arch drawing without losing study
			fireEsc();
			assert.deepEqual(events, ["close_wl_flyout", "close_problem_report", "cancel_draw_arch"]);
			assert.equal(peekTopOverlayId(), CBCT_ACTIVE_TOOL_OVERLAY_ID);

			// Escape #4: resets active tool to crosshair
			fireEsc();
			assert.deepEqual(events, ["close_wl_flyout", "close_problem_report", "cancel_draw_arch", "reset_tool"]);
			assert.equal(peekTopOverlayId(), CBCT_MAXIMIZED_VIEWPORT_OVERLAY_ID);

			// Escape #5: restores maximized viewport
			fireEsc();
			assert.deepEqual(events, ["close_wl_flyout", "close_problem_report", "cancel_draw_arch", "reset_tool", "restore_grid"]);
			assert.equal(peekTopOverlayId(), CBCT_STUDIO_OVERLAY_ID);

			// Escape #6: closes studio
			fireEsc();
			assert.deepEqual(events, [
				"close_wl_flyout",
				"close_problem_report",
				"cancel_draw_arch",
				"reset_tool",
				"restore_grid",
				"close_studio",
			]);
			assert.equal(getModalBackStackDepth(), 0);
			assert.equal(isCbctStudioOverlayOnTop(null), true);

			// Pure priority resolver sanity
			assert.equal(
				resolveCbctStudioEscapeAction({ isDrawingArch: true, activeTool: "ruler", isMaximized: true }),
				"cancel_draw_arch",
			);
			assert.equal(
				resolveCbctStudioEscapeAction({ isDrawingArch: false, activeTool: "ruler", isMaximized: true }),
				"reset_tool",
			);
			assert.equal(
				resolveCbctStudioEscapeAction({ isDrawingArch: false, activeTool: "crosshair", isMaximized: true }),
				"restore_maximize",
			);
			assert.equal(
				resolveCbctStudioEscapeAction({ isDrawingArch: false, activeTool: "crosshair", isMaximized: false }),
				"close_studio",
			);

			// Composing or already-prevented events must never invoke handleCbctKeyDown
			let fallbackCalls = 0;
			assert.equal(
				handleCbctKeyDown(
					{ key: "Escape", defaultPrevented: true },
					{ activeViewport: "axial", onClose: () => { fallbackCalls++; } },
				),
				false,
			);
			assert.equal(
				handleCbctKeyDown(
					{ key: "Escape", isComposing: true },
					{ activeViewport: "axial", onClose: () => { fallbackCalls++; } },
				),
				false,
			);
			assert.equal(fallbackCalls, 0);
		} finally {
			cleanupBack?.();
			(globalThis as { window?: unknown }).window = prevWindow;
		}
	});

	it("4. Preserves explicit positive & negative centerZMm overrides while auto mode clamps inside volume Z bounds", () => {
		// Uniform 140 HU volume has zero internal contrast -> falls through R4_SYNTH to legacy manual W/L (no clamping of explicit centerZMm)
		const volume = createEmptyCbctVolume(80, 80, 90, 1.0, 140);
		(volume as { originMm: { x: number; y: number; z: number } }).originMm = { x: -40, y: -60, z: -45 };
		const arch = buildDentalArchCurve(DEFAULT_MANDIBULAR_ARCH_ANCHORS, "mandible", 6.0, -24.0);

		const autoPano = reconstructPanoramicView(volume, arch, {
			heightMm: 78.0,
			widthPx: 100,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -1000,
			opgExtendRetromolarMm: 0,
		});
		assert.ok(autoPano.centerZMm >= -6.5 && autoPano.centerZMm <= 6.5);

		const explicitNeg = reconstructPanoramicView(volume, arch, {
			centerZMm: -24.0,
			heightMm: 78.0,
			widthPx: 100,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -500,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(explicitNeg.centerZMm, -24.0);
		const lastRowStart = (explicitNeg.heightPx - 1) * explicitNeg.widthPx * 4;
		let bottomLit = 0;
		for (let x = 0; x < explicitNeg.widthPx; x++) {
			if ((explicitNeg.pixelData[lastRowStart + x * 4] ?? 0) > 0) bottomLit++;
		}
		assert.equal(bottomLit, 0, "Out-of-bounds bottom row (z=-63mm) must stay pure black");

		const explicitPos = reconstructPanoramicView(volume, arch, {
			centerZMm: 24.0,
			heightMm: 78.0,
			widthPx: 100,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -500,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(explicitPos.centerZMm, 24.0);
		let topLit = 0;
		for (let x = 0; x < explicitPos.widthPx; x++) {
			if ((explicitPos.pixelData[x * 4] ?? 0) > 0) topLit++;
		}
		assert.equal(topLit, 0, "Out-of-bounds top row (z=+63mm) must stay pure black");

		// Edge case: even with airCutoffHU=-1000, legacy no-fog fallback maps -1000 HU vacuum strictly to 0 (not 23!)
		const explicitNegAir1000 = reconstructPanoramicView(volume, arch, {
			centerZMm: -24.0,
			heightMm: 78.0,
			widthPx: 100,
			heightPx: 78,
			projectionMode: "film_opg",
			airCutoffHU: -1000,
			opgExtendRetromolarMm: 0,
		});
		assert.equal(
			explicitNegAir1000.pixelData[lastRowStart],
			0,
			"Legacy fallback with airCutoffHU=-1000 must still map -1000 HU vacuum to 0 (zero softVacHU fog)",
		);
	});
});
