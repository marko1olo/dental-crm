import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { get16BitLut } from "../cbctLutMath";
import {
	disposeCbctViewportSession,
	setDicomImageLoaderPurgeHook,
} from "../cbctMemoryPurge";
import {
	commitCrmWindowStudyLaunch,
	createCtFallbackUrlLease,
	resolveDownloadModality,
} from "../ctSelectorModal/useCtSelector";
import {
	ensureDicomPurgeHooksRegistered,
	purgeDicomImageLoader as purgeStowLoaderAndCbctCaches,
} from "../../dicom/archiveUploader/dicomStowUploader";
import { webGlContextLeaseManager } from "../../imaging/webgl/WebGlContextLeaseManager";

describe("Batch564 — Audit44 DICOM purge SSOT & CtSelector ownership/modality (6G)", () => {
	it("1. dicomStowUploader.purgeDicomImageLoader returns void and clears CBCT LUT/scratch caches", () => {
		const lutBefore = get16BitLut(2600, 720, false, 1.0);
		assert.equal(purgeStowLoaderAndCbctCaches(), undefined);
		const lutAfter = get16BitLut(2600, 720, false, 1.0);
		assert.notEqual(lutAfter, lutBefore, "Unified purge must clear CBCT LUT cache");
	});

	it("2. ensureDicomPurgeHooksRegistered wires webGlContextLeaseManager & cbctMemoryPurge without recursion", () => {
		let leaseHookCount = 0;
		const origRegister = webGlContextLeaseManager.registerPurgeHook.bind(webGlContextLeaseManager);
		let registeredFn: (() => void) | null = null;
		Reflect.set(webGlContextLeaseManager, "registerPurgeHook", (fn: () => void) => {
			leaseHookCount += 1;
			registeredFn = fn;
			return origRegister(fn);
		});
		try {
			ensureDicomPurgeHooksRegistered();
			// Calling twice must be idempotent
			ensureDicomPurgeHooksRegistered();
			assert.equal(leaseHookCount, 1);
			assert.equal(registeredFn, purgeStowLoaderAndCbctCaches);

			// Calling disposeCbctViewportSession must execute without recursion and clear LUTs
			const lutBefore = get16BitLut(2400, 600, false, 1.0);
			const report = disposeCbctViewportSession();
			assert.ok(report.workerVolumesCleared >= 0);
			const lutAfter = get16BitLut(2400, 600, false, 1.0);
			assert.notEqual(lutAfter, lutBefore);

			// Custom hook still works via setDicomImageLoaderPurgeHook
			let customHookCalls = 0;
			setDicomImageLoaderPurgeHook(() => {
				customHookCalls += 1;
			});
			purgeStowLoaderAndCbctCaches();
			assert.equal(customHookCalls, 1, "dicomStowUploader purge must trigger cbctMemoryPurge hook");
		} finally {
			Reflect.set(webGlContextLeaseManager, "registerPurgeHook", origRegister);
			setDicomImageLoaderPurgeHook(null);
		}
	});

	it("3. resolveDownloadModality honestly distinguishes OPG/RVG/CBCT/CT/archive/unknown without forcing cbct", () => {
		assert.equal(resolveDownloadModality("DICOM_ARCHIVE", "Иванов_ОПТГ_2026.zip"), "opg");
		assert.equal(resolveDownloadModality("CT", "panoramic_patient.dcm"), "opg");
		assert.equal(resolveDownloadModality("CT", "patient_OPG_1.dcm"), "opg");
		assert.equal(resolveDownloadModality("CT", "Иванов_RVG_36.dcm"), "rvg");
		assert.equal(resolveDownloadModality("DICOM_ARCHIVE", "визиограф_16.zip"), "rvg");
		assert.equal(resolveDownloadModality("CBCT", "study_01.zip"), "cbct");
		assert.equal(resolveDownloadModality("CT", "Иванов_КЛКТ_10x10.zip"), "cbct");
		assert.equal(resolveDownloadModality("DICOM_ARCHIVE", "export_2026.zip"), "dicom_archive");
		assert.equal(resolveDownloadModality("CT", "Иванов_КТ_2026.zip"), "ct");
		assert.equal(resolveDownloadModality("CT", "picasso_volume.zip"), "ct");
		assert.equal(resolveDownloadModality("DICOM_FOLDER", "study_dir"), "ct");
		// Cyrillic word boundary must NOT treat 'пакет' / 'акт' as 'кт'
		assert.equal(resolveDownloadModality("CT", "пакет_документов.dcm"), "unknown");
		assert.equal(resolveDownloadModality("CT", "архив_акт.dcm"), "unknown");
		assert.equal(resolveDownloadModality("UNKNOWN", "scan.bin"), "unknown");
		assert.equal(resolveDownloadModality(undefined, "random.zip"), "dicom_archive");
	});

	it("4. commitCrmWindowStudyLaunch keeps ownership refs false on throw so fallback Blob URLs get revoked", () => {
		const revoked: string[] = [];
		const urls = ["blob:http://127.0.0.1:5173/b564-1", "blob:http://127.0.0.1:5173/b564-2"];
		const releaseUrls = createCtFallbackUrlLease(urls, (url) => {
			revoked.push(url);
		});

		// Case A: onSelectStudy throws -> neither ref flipped, caller finally can revoke
		const refsA = { launched: { current: false }, handedOff: { current: false } };
		assert.throws(
			() =>
				commitCrmWindowStudyLaunch({
					study: { id: "s1" },
					imageIds: urls,
					releaseUrls,
					onSelectStudy: () => {
						throw new Error("boom select");
					},
					onImagesLoaded: () => {},
					onClose: () => {},
					launchedInCrmRef: refsA.launched,
					handedOffUrlsRef: refsA.handedOff,
				}),
			/boom select/,
		);
		assert.equal(refsA.launched.current, false);
		assert.equal(refsA.handedOff.current, false);
		if (!refsA.handedOff.current) {
			releaseUrls?.();
		}
		assert.deepEqual(revoked, urls);

		// Case B: onImagesLoaded throws -> handedOff remains false so finally revokes URLs
		const revokedB: string[] = [];
		const releaseUrlsB = createCtFallbackUrlLease(urls, (u) => revokedB.push(u));
		const refsB = { launched: { current: false }, handedOff: { current: false } };
		assert.throws(
			() =>
				commitCrmWindowStudyLaunch({
					study: { id: "s2" },
					imageIds: urls,
					releaseUrls: releaseUrlsB,
					onImagesLoaded: () => {
						throw new Error("viewer crashed");
					},
					onClose: () => {},
					launchedInCrmRef: refsB.launched,
					handedOffUrlsRef: refsB.handedOff,
				}),
			/viewer crashed/,
		);
		assert.equal(refsB.launched.current, false);
		assert.equal(refsB.handedOff.current, false);
		if (!refsB.handedOff.current) {
			releaseUrlsB?.();
		}
		assert.deepEqual(revokedB, urls);

		// Case C: onOpenCbctStudio throws (no onImagesLoaded) -> handedOff remains false
		const revokedC: string[] = [];
		const releaseUrlsC = createCtFallbackUrlLease(urls, (u) => revokedC.push(u));
		const refsC = { launched: { current: false }, handedOff: { current: false } };
		assert.throws(
			() =>
				commitCrmWindowStudyLaunch({
					study: { id: "s3" },
					imageIds: urls,
					releaseUrls: releaseUrlsC,
					onOpenCbctStudio: () => {
						throw new Error("studio init failed");
					},
					onClose: () => {},
					launchedInCrmRef: refsC.launched,
					handedOffUrlsRef: refsC.handedOff,
				}),
			/studio init failed/,
		);
		assert.equal(refsC.launched.current, false);
		assert.equal(refsC.handedOff.current, false);
		if (!refsC.handedOff.current) {
			releaseUrlsC?.();
		}
		assert.deepEqual(revokedC, urls);

		// Case D: happy path hands off ownership and calls onClose
		const refsD = { launched: { current: false }, handedOff: { current: false } };
		let closed = false;
		const resD = commitCrmWindowStudyLaunch({
			study: { id: "s4" },
			imageIds: urls,
			releaseUrls: createCtFallbackUrlLease(urls, () => {}),
			onImagesLoaded: () => {},
			onClose: () => {
				closed = true;
			},
			launchedInCrmRef: refsD.launched,
			handedOffUrlsRef: refsD.handedOff,
		});
		assert.deepEqual(resD, { committed: true, handedOff: true });
		assert.equal(refsD.launched.current, true);
		assert.equal(refsD.handedOff.current, true);
		assert.equal(closed, true);

		// Case E: onImagesLoaded succeeds and onOpenCbctStudio throws -> handedOff stays true (don't yank live URLs)
		const refsE = { launched: { current: false }, handedOff: { current: false } };
		assert.throws(
			() =>
				commitCrmWindowStudyLaunch({
					study: { id: "s5" },
					imageIds: urls,
					releaseUrls: createCtFallbackUrlLease(urls, () => {}),
					onImagesLoaded: () => {},
					onOpenCbctStudio: () => {
						throw new Error("secondary panel failed");
					},
					onClose: () => {},
					launchedInCrmRef: refsE.launched,
					handedOffUrlsRef: refsE.handedOff,
				}),
			/secondary panel failed/,
		);
		assert.equal(refsE.handedOff.current, true);
		assert.equal(refsE.launched.current, false);
	});
});
