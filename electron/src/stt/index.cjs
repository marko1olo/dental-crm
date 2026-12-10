/**
 * @file electron/src/stt/index.cjs
 * @description Unified facade and IPC handler registrar for W05 Offline Voice OS.
 */

const sttCatalog = require("./sttCatalog.cjs");
const sttDownloader = require("./sttDownloader.cjs");
const sttRunner = require("./sttRunner.cjs");

function registerSttIpcHandlers(ipcMain, options = {}) {
	const downloader = options.downloader || new sttDownloader.SttPackageDownloader(options);
	const runner = options.runner || new sttRunner.LocalSttRunner(options);

	const unsubscribeProgress = downloader.onProgress((progress) => {
		if (typeof options.broadcastToRenderer === "function") {
			options.broadcastToRenderer("stt:download-progress", progress);
		}
	});

	ipcMain.handle("stt:list-packages", async () => {
		return downloader.listPackagesStatus();
	});

	ipcMain.handle("stt:download-package", async (_event, payload) => {
		const packId = payload && typeof payload.packId === "string" ? payload.packId : "";
		return downloader.downloadPackage(packId);
	});

	ipcMain.handle("stt:cancel-download", async (_event, payload) => {
		const packId = payload && typeof payload.packId === "string" ? payload.packId : "";
		return { ok: true, cancelled: downloader.cancelDownload(packId) };
	});

	ipcMain.handle("stt:delete-package", async (_event, payload) => {
		const packId = payload && typeof payload.packId === "string" ? payload.packId : "";
		runner.unloadWorker("package_deleted");
		return downloader.deletePackage(packId);
	});

	ipcMain.handle("stt:transcribe-pcm16", async (_event, payload) => {
		const buf =
			payload && typeof payload.pcmBase64 === "string"
				? Buffer.from(payload.pcmBase64, "base64")
				: Buffer.alloc(0);
		return runner.transcribePcm16({
			pcm16LeBuffer: buf,
			packId: payload && payload.packId ? payload.packId : "gigaam-v3-e2e-ctc-int8",
			isOnline: Boolean(payload && payload.isOnline),
			rfOnly: Boolean(payload && payload.rfOnly),
		});
	});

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
