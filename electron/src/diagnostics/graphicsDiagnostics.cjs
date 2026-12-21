"use strict";

/**
 * DENTE Dental CRM — Software WebGL / RDP / VM Graphics Diagnostics (Read-Only).
 *
 * Detects software rendering fallbacks (SwiftShader, llvmpipe, Microsoft Basic Render Driver,
 * GDI Generic, WARP, crash-loop `--disable-gpu`) and remote/virtual sessions (RDP/VM) without
 * blocking startup or leaking host/user PII.
 */

const { createDesktopLogger } = require("../desktopLogger.cjs");
const { scrubSupportText } = require("../supportBundleBuilder.cjs");
const { evaluateGpuCrashPolicy } = require("../windowLifecycleAndUpdater.cjs");

const logger = createDesktopLogger("GraphicsDiagnostics");

const SOFTWARE_RENDERER_RE =
	/(swiftshader|llvmpipe|softpipe|microsoft basic render driver|gdi generic|mesa offscreen|d3d11.*warp|\bwarp\b|subzero)/i;
const VIRTUAL_GPU_RE =
	/(vmware|virtualbox|\bvbox\b|parallels|\bqxl\b|virtio|hyper-v|microsoft remote display|citrix|\bvnc\b|bochs|rdpudd|xrdp)/i;
const SOFTWARE_FEATURE_RE = /software/i;
const DISABLED_WEBGL_RE = /^(?:unavailable|disabled)(?:_off|_software)?$/i;
const RDP_SESSION_RE = /^rdp-/i;

function normalizeText(value, maxLen = 200) {
	if (typeof value !== "string") return null;
	const cleaned = scrubSupportText(value.trim());
	return cleaned ? cleaned.slice(0, maxLen) : null;
}

function extractGpuIdentity(gpuInfo) {
	if (!gpuInfo || typeof gpuInfo !== "object") {
		return { gpuRenderer: null, gpuVendor: null, softwareFlag: false, allText: "" };
	}

	const aux = gpuInfo.auxAttributes && typeof gpuInfo.auxAttributes === "object"
		? gpuInfo.auxAttributes
		: {};
	const devices = Array.isArray(gpuInfo.gpuDevice) ? gpuInfo.gpuDevice : [];
	const activeDevice = devices.find((d) => d && d.active) || devices[0] || null;

	const rendererCandidates = [
		gpuInfo.renderer,
		aux.glRenderer,
		activeDevice?.renderer,
		activeDevice?.description,
		activeDevice?.deviceString,
	];
	const vendorCandidates = [
		gpuInfo.vendor,
		aux.glVendor,
		activeDevice?.vendor,
		activeDevice?.vendorString,
	];

	const gpuRenderer = normalizeText(rendererCandidates.find((v) => typeof v === "string" && v.trim()) || null);
	const gpuVendor = normalizeText(vendorCandidates.find((v) => typeof v === "string" && v.trim()) || null);
	const allParts = [
		gpuRenderer || "",
		gpuVendor || "",
		typeof aux.glImplementationParts === "string" ? aux.glImplementationParts : "",
		...devices.flatMap((d) => [d?.renderer, d?.description, d?.deviceString, d?.vendorString].filter(Boolean)),
	];
	return {
		gpuRenderer,
		gpuVendor,
		softwareFlag: aux.softwareRendering === true,
		allText: allParts.join(" "),
	};
}

function buildWarningMessageRu({ isSoftwareFallback, isRemoteSession, isVirtualGpu, gpuDisabledByGuard }) {
	if (isSoftwareFallback && isRemoteSession) {
		return "Программа работает через удалённый рабочий стол без аппаратного ускорения графики. КЛКТ и 3D-снимки могут открываться медленнее, но все разделы доступны.";
	}
	if (isSoftwareFallback && gpuDisabledByGuard) {
		return "После сбоев графического драйвера включён безопасный режим отрисовки. Программа работает стабильно, но просмотр КЛКТ и 3D может быть медленнее.";
	}
	if (isSoftwareFallback && isVirtualGpu) {
		return "Обнаружена виртуальная видеокарта без аппаратного ускорения. Просмотр КЛКТ и 3D может работать медленнее.";
	}
	if (isSoftwareFallback) {
		return "Видеокарта не использует аппаратное ускорение графики. Программа работает в совместимом режиме — КЛКТ и 3D могут открываться медленнее.";
	}
	if (isRemoteSession) {
		return "Сеанс открыт через удалённый рабочий стол. Если КЛКТ или 3D-снимки открываются медленно, запустите программу на локальном компьютере.";
	}
	return null;
}

function classifyGraphicsDiagnostics({
	gpuFeatureStatus = null,
	gpuInfo = null,
	env = {},
	gpuCrashState = null,
} = {}) {
	const features = gpuFeatureStatus && typeof gpuFeatureStatus === "object" ? gpuFeatureStatus : {};
	const webglStatus = normalizeText(features.webgl, 64) || "unknown";
	const webgl2Status = normalizeText(features.webgl2, 64) || "unknown";
	const compositingStatus = normalizeText(features.gpu_compositing, 64) || "unknown";

	const { gpuRenderer, gpuVendor, softwareFlag, allText } = extractGpuIdentity(gpuInfo);
	const reasons = [];

	const gpuDisabledByGuard = Boolean(gpuCrashState?.gpuDisabled === true);
	if (gpuDisabledByGuard) {
		reasons.push("gpu_crash_loop_disabled");
	}
	if (softwareFlag) {
		reasons.push("software_rendering_flag");
	}
	if (allText && SOFTWARE_RENDERER_RE.test(allText)) {
		reasons.push("software_renderer");
	}
	if (
		SOFTWARE_FEATURE_RE.test(webglStatus) ||
		SOFTWARE_FEATURE_RE.test(webgl2Status) ||
		SOFTWARE_FEATURE_RE.test(compositingStatus)
	) {
		reasons.push("webgl_software");
	}
	if (
		(DISABLED_WEBGL_RE.test(webglStatus) && webglStatus !== "unknown") &&
		(DISABLED_WEBGL_RE.test(webgl2Status) || webgl2Status === "unknown")
	) {
		if (!reasons.includes("webgl_software")) {
			reasons.push("webgl_disabled");
		}
	}

	const sessionName = typeof env?.SESSIONNAME === "string" ? env.SESSIONNAME.trim() : "";
	const isRemoteSession = Boolean(RDP_SESSION_RE.test(sessionName));
	if (isRemoteSession) {
		reasons.push("rdp_session");
	}

	const isVirtualGpu = Boolean(allText && VIRTUAL_GPU_RE.test(allText));
	if (isVirtualGpu) {
		reasons.push("virtual_gpu");
	}

	const isSoftwareFallback = reasons.some((code) =>
		code === "gpu_crash_loop_disabled" ||
		code === "software_rendering_flag" ||
		code === "software_renderer" ||
		code === "webgl_software" ||
		code === "webgl_disabled" ||
		(code === "virtual_gpu" && isRemoteSession),
	);

	const warningMessageRu = buildWarningMessageRu({
		isSoftwareFallback,
		isRemoteSession,
		isVirtualGpu,
		gpuDisabledByGuard,
	});

	return {
		isSoftwareFallback,
		isRemoteSession,
		isVirtualGpu,
		webglStatus,
		webgl2Status,
		compositingStatus,
		gpuRenderer,
		gpuVendor,
		gpuDisabledByGuard,
		reasons,
		warningMessageRu,
		checkedAtIso: new Date().toISOString(),
	};
}

async function collectRuntimeGraphicsDiagnostics({
	app = null,
	userDataDir = null,
	env = process.env,
	journal = null,
	recordToJournal = true,
} = {}) {
	let gpuFeatureStatus = null;
	let gpuInfo = null;
	let gpuCrashState = null;

	try {
		if (typeof app?.getGPUFeatureStatus === "function") {
			gpuFeatureStatus = app.getGPUFeatureStatus();
		}
	} catch (err) {
		logger.warn("Failed to read Electron GPU feature status", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	try {
		if (typeof app?.getGPUInfo === "function") {
			gpuInfo = await app.getGPUInfo("basic");
		}
	} catch (err) {
		logger.warn("Failed to read Electron GPU basic info", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	try {
		if (userDataDir) {
			gpuCrashState = evaluateGpuCrashPolicy(userDataDir).state;
		}
	} catch (err) {
		logger.warn("Failed to evaluate GPU crash policy", {
			error: err instanceof Error ? err.message : String(err),
		});
	}

	const diagnostics = classifyGraphicsDiagnostics({
		gpuFeatureStatus,
		gpuInfo,
		env,
		gpuCrashState,
	});

	if (recordToJournal && journal && typeof journal.push === "function") {
		journal.push(
			"gpu",
			diagnostics.isSoftwareFallback
				? "Включён программный режим отрисовки графики"
				: diagnostics.isRemoteSession
					? "Обнаружен сеанс удалённого рабочего стола"
					: "Проверен статус аппаратного ускорения графики",
			{
				isSoftwareFallback: diagnostics.isSoftwareFallback,
				isRemoteSession: diagnostics.isRemoteSession,
				isVirtualGpu: diagnostics.isVirtualGpu,
				webglStatus: diagnostics.webglStatus,
				webgl2Status: diagnostics.webgl2Status,
				gpuRenderer: diagnostics.gpuRenderer,
				gpuVendor: diagnostics.gpuVendor,
				reasons: diagnostics.reasons,
			},
		);
	}

	if (diagnostics.isSoftwareFallback || diagnostics.isRemoteSession) {
		logger.warn("Runtime graphics diagnostics detected fallback or remote session", {
			isSoftwareFallback: diagnostics.isSoftwareFallback,
			isRemoteSession: diagnostics.isRemoteSession,
			isVirtualGpu: diagnostics.isVirtualGpu,
			reasons: diagnostics.reasons,
			gpuRenderer: diagnostics.gpuRenderer,
		});
	}

	return diagnostics;
}

module.exports = {
	classifyGraphicsDiagnostics,
	collectRuntimeGraphicsDiagnostics,
};
