/**
 * @file electron/src/stt/index.cjs
 * @description Unified facade and IPC handler registrar for W05 Offline Voice OS.
 *
 * STATUS: V3 / PENDING RELEASE (intentionally NOT wired into electron/main.cjs or electron/preload.cjs yet).
 * - All 8 catalog entries in sttCatalog.cjs carry PENDING_RELEASE_SHA256 ("0".repeat(64));
 *   SttPackageDownloader.downloadPackage() rejects them with STT_SHA256_PENDING_RELEASE.
 * - LocalSttRunner requires DENTE_SHERPA_ONNX_BIN (not bundled in the installer yet).
 * - OfflineVoiceSettingsCard.tsx checks window.denteDesktop.stt instead of the preload
 *   namespace window.denteDesktopNative; server-side /api/speech/on-device/* routes and
 *   apps/web/src/services/voice/onDeviceSttService.ts were removed in favor of server-driven voice.
 * Wire registerSttIpcHandlers + contextBridge stt namespace once signed weights, bundled
 * sherpa-onnx binary, and the OfflineVoiceSettingsCard bridge name land together.
 */

const sttCatalog = require("./sttCatalog.cjs");
const sttDownloader = require("./sttDownloader.cjs");
const sttRunner = require("./sttRunner.cjs");
const {
	assertTrustedIpcSender,
	collectHttpOrigins,
	createValidatedHandle,
} = require("../ipcValidation.cjs");
const { getLoopbackBaseUrl } = require("../embeddedServerSupervisor.cjs");
const { ipcSchemas } = require("../ipcSchemas.cjs");

function registerSttIpcHandlers(ipcMain, options = {}) {
	const senderGuard =
		typeof options.senderGuard === "function"
			? options.senderGuard
			: typeof options.getMainWindow === "function"
				? (event, channel) =>
						assertTrustedIpcSender(event, {
							getMainWindow: options.getMainWindow,
							getAllowedOrigins:
								typeof options.getAllowedOrigins === "function"
									? () => collectHttpOrigins(options.getAllowedOrigins())
									: () => collectHttpOrigins([getLoopbackBaseUrl(), process.env.DENTE_WEB_URL]),
							channel,
						})
				: undefined;
	const { validatedHandle } = createValidatedHandle({ ipcMain, senderGuard });
	const downloader = options.downloader || new sttDownloader.SttPackageDownloader(options);
	const runner = options.runner || new sttRunner.LocalSttRunner(options);

	const unsubscribeProgress = downloader.onProgress((progress) => {
		if (typeof options.broadcastToRenderer === "function") {
			options.broadcastToRenderer("stt:download-progress", progress);
		}
	});

	validatedHandle(
		"stt:list-packages",
		ipcSchemas["stt:list-packages"],
		async () => {
			return downloader.listPackagesStatus();
		},
		{ requireTrustedSender: true },
	);

	validatedHandle(
		"stt:download-package",
		ipcSchemas["stt:download-package"],
		async (payload) => {
			const packId = payload.packId;
			return downloader.downloadPackage(packId);
		},
		{ requireTrustedSender: true },
	);

	validatedHandle(
		"stt:cancel-download",
		ipcSchemas["stt:cancel-download"],
		async (payload) => {
			return { ok: true, cancelled: downloader.cancelDownload(payload.packId) };
		},
		{ requireTrustedSender: true },
	);

	validatedHandle(
		"stt:delete-package",
		ipcSchemas["stt:delete-package"],
		async (payload) => {
			runner.unloadWorker("package_deleted");
			return downloader.deletePackage(payload.packId);
		},
		{ requireTrustedSender: true },
	);

	validatedHandle(
		"stt:transcribe-pcm16",
		ipcSchemas["stt:transcribe-pcm16"],
		async (payload) => {
			const buf = payload.pcmBase64
				? Buffer.from(payload.pcmBase64, "base64")
				: Buffer.alloc(0);
			return runner.transcribePcm16({
				pcm16LeBuffer: buf,
				packId: payload.packId || "gigaam-v3-e2e-ctc-int8",
				isOnline: Boolean(payload.isOnline),
				rfOnly: Boolean(payload.rfOnly),
			});
		},
		{ requireTrustedSender: true },
	);

	return {
		downloader,
		runner,
		dispose: () => {
			unsubscribeProgress();
			runner.dispose();
		},
	};
}

module.exports = {
	...sttCatalog,
	...sttDownloader,
	...sttRunner,
	registerSttIpcHandlers,
};
