import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { CtDownloadItem } from "../ctSelectorModal/types";
import { CtSelectorDownloadsSection } from "../ctSelectorModal/sections/CtSelectorDownloadsSection";

function makeDownload(id: string, modality: CtDownloadItem["modality"], fileName: string): CtDownloadItem {
	return {
		id,
		fileName,
		filePath: `C:/Downloads/${fileName}`,
		fileSizeBytes: 12 * 1024 * 1024,
		detectedAtIso: "2026-10-12T10:00:00.000Z",
		patientName: "Пациент Тест",
		modality,
		source: "downloads",
		isZip: fileName.endsWith(".zip"),
	};
}

describe("Batch580: CtSelectorDownloadsSection modality badges", () => {
	it("renders honest clinical badges per item.modality instead of hardcoded '3D КТ'", () => {
		const downloads: CtDownloadItem[] = [
			makeDownload("m-opg", "opg", "patient_opg.dcm"),
			makeDownload("m-rvg", "rvg", "patient_rvg_16.dcm"),
			makeDownload("m-unknown", "unknown", "scan.bin"),
			makeDownload("m-archive", "dicom_archive", "export.zip"),
			makeDownload("m-cbct", "cbct", "klkt_10x10.zip"),
			makeDownload("m-ct", "ct", "volume.zip"),
		];
		const html = renderToStaticMarkup(
			React.createElement(CtSelectorDownloadsSection, {
				downloads,
				isScanningDownloads: false,
				refreshDownloads: () => {},
				launchStudy: () => {},
			}),
		);

		const badgeFor = (id: string): string => {
			const match = new RegExp(`data-testid="ct-download-modality-${id}"[^>]*>([^<]+)<`).exec(html);
			return match?.[1] ?? "";
		};

		assert.equal(badgeFor("m-opg"), "ОПТГ");
		assert.equal(badgeFor("m-rvg"), "Прицельный");
		assert.equal(badgeFor("m-unknown"), "Снимок");
		assert.equal(badgeFor("m-archive"), "Архив снимков");
		assert.equal(badgeFor("m-cbct"), "3D КЛКТ");
		assert.equal(badgeFor("m-ct"), "3D КТ");
	});
});
