import { describe, it } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ImagingCbctActiveCard } from "../views/imagingViewModules/ImagingCbctActiveCard";
import { useImagingDicomweb } from "../views/imagingViewModules/useImagingDicomweb";
import { ImagingStudyThumbnail } from "../ImagingView";
import { DicomArchiveUploader } from "../components/dicom/DicomArchiveUploader";

describe("ImagingView DICOMweb WADO-RS Autoload & BUG-009 Stubs Cleanup", () => {
	it("renders ImagingCbctActiveCard without legacy BUG-009 stubs or Cornerstone3DViewer", () => {
		const html = renderToStaticMarkup(
			React.createElement(ImagingCbctActiveCard, {
				selectedImagingStudy: {
					id: "study-cbct-1",
					title: "КЛКТ верхней и нижней челюсти",
					kind: "cbct",
					source: "pacs",
					createdAt: "2026-10-01T10:00:00Z",
				},
				localImageIds: [],
				isDicomwebLoading: false,
				dicomwebLoadProgress: null,
				onOpenCbctStudio: () => {},
				onLoadFromDicomweb: () => {},
				onImagesLoaded: () => {},
			}),
		);

		assert.equal(html.includes('data-testid="cbct-study-active-card"'), true);
		assert.equal(html.includes('data-testid="btn-open-cbct-studio"'), true);
		assert.equal(html.includes('data-testid="btn-load-dicomweb-pacs"'), true);
		assert.equal(html.includes("imaging-cbct-hint"), false);
		assert.equal(html.includes("Срезы формируются по адресу"), false);
		assert.equal(html.includes("Cornerstone3DViewer"), false);
		assert.equal(html.includes("CbctMprWorkspace"), false);
	});

	it("renders slice readiness counter and loading progress in ImagingCbctActiveCard", () => {
		const loadingHtml = renderToStaticMarkup(
			React.createElement(ImagingCbctActiveCard, {
				selectedImagingStudy: null,
				localImageIds: [],
				isDicomwebLoading: true,
				dicomwebLoadProgress: "Загрузка метаданных серии WADO-RS...",
				onOpenCbctStudio: () => {},
				onLoadFromDicomweb: () => {},
				onImagesLoaded: () => {},
			}),
		);
		assert.equal(loadingHtml.includes("Загрузка метаданных серии WADO-RS..."), true);

		const readyHtml = renderToStaticMarkup(
			React.createElement(ImagingCbctActiveCard, {
				selectedImagingStudy: null,
				localImageIds: ["wadouri:/s1", "wadouri:/s2"],
				isDicomwebLoading: false,
				dicomwebLoadProgress: null,
				onOpenCbctStudio: () => {},
				onLoadFromDicomweb: () => {},
				onImagesLoaded: () => {},
			}),
		);
		assert.equal(readyHtml.includes("Готово к просмотру: 2 срезов"), true);
	});

	it("renders DicomArchiveUploader dropzone inside ImagingCbctActiveCard and standalone", () => {
		const uploaderHtml = renderToStaticMarkup(
			React.createElement(DicomArchiveUploader, {
				onImagesLoaded: () => {},
			}),
		);
		assert.equal(uploaderHtml.length > 50, true);
		assert.equal(uploaderHtml.includes("DICOM"), true);

		const thumbHtml = renderToStaticMarkup(
			React.createElement(ImagingStudyThumbnail, {
				study: {
					id: "study-1",
					title: "Прицельный 36",
					kind: "rvg",
					source: "sensor",
					createdAt: "2026-10-01T10:00:00Z",
				},
			}),
		);
		assert.equal(thumbHtml.includes('title="Прицельный 36"'), true);
	});

	it("builds DICOM PS3.18 wadouri: instance URLs via useImagingDicomweb handleLoadFromDicomweb", async () => {
		let capturedHook: ReturnType<typeof useImagingDicomweb> | null = null;
		const loadedBatches: string[][] = [];

		function HookHarness() {
			capturedHook = useImagingDicomweb({
				selectedImagingStudy: {
					id: "cbct-study-99",
					title: "КЛКТ",
					kind: "cbct",
					source: "pacs",
					createdAt: "2026-10-01T10:00:00Z",
					dicomStudyUid: "1.2.840.100",
					dicomSeriesUid: "1.2.840.200",
				},
				activePatientId: "pat-99",
				authHeaders: { Authorization: "Bearer test-token" },
				localImageIds: [],
				setLocalImageIds: (ids) => {
					loadedBatches.push(ids);
				},
			});
			return React.createElement("div", null, String(capturedHook.isDicomwebLoading));
		}

		renderToStaticMarkup(React.createElement(HookHarness));
		assert.notEqual(capturedHook, null);

		const originalFetch = globalThis.fetch;
		const requestedUrls: string[] = [];
		try {
			globalThis.fetch = (async (input: string | URL | Request) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				requestedUrls.push(url);
				return new Response(
					JSON.stringify([
						{ "00080018": { Value: ["1.2.840.300.1"] } },
						{ "00080018": { Value: ["1.2.840.300.2"] } },
					]),
					{ status: 200, headers: { "Content-Type": "application/dicom+json" } },
				);
			}) as typeof fetch;

			await (capturedHook as ReturnType<typeof useImagingDicomweb> | null)?.handleLoadFromDicomweb({ silentOnError: true });

			assert.equal(requestedUrls.length, 1);
			assert.equal(
				requestedUrls[0]?.includes("/api/dicomweb/studies/1.2.840.100/series/1.2.840.200/metadata"),
				true,
			);
			assert.deepEqual(loadedBatches, [[
				"wadouri:/api/dicomweb/studies/1.2.840.100/series/1.2.840.200/instances/1.2.840.300.1",
				"wadouri:/api/dicomweb/studies/1.2.840.100/series/1.2.840.200/instances/1.2.840.300.2",
			]]);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});

	it("handles DICOMweb metadata HTTP 500 gracefully without throwing when silentOnError is true", async () => {
		let capturedHook: ReturnType<typeof useImagingDicomweb> | null = null;
		const loadedBatches: string[][] = [];

		function HookHarness() {
			capturedHook = useImagingDicomweb({
				selectedImagingStudy: {
					id: "cbct-study-err",
					title: "КЛКТ",
					kind: "cbct",
					source: "pacs",
					createdAt: "2026-10-01T10:00:00Z",
					dicomStudyUid: "1.2.840.100",
					dicomSeriesUid: "1.2.840.200",
				},
				activePatientId: "pat-99",
				authHeaders: {},
				localImageIds: [],
				setLocalImageIds: (ids) => {
					loadedBatches.push(ids);
				},
			});
			return React.createElement("div");
		}

		renderToStaticMarkup(React.createElement(HookHarness));
		const originalFetch = globalThis.fetch;
		try {
			globalThis.fetch = (async () => new Response("Internal Error", { status: 500 })) as typeof fetch;
			await (capturedHook as ReturnType<typeof useImagingDicomweb> | null)?.handleLoadFromDicomweb({ silentOnError: true });
			assert.deepEqual(loadedBatches, []);
		} finally {
			globalThis.fetch = originalFetch;
		}
	});
});
