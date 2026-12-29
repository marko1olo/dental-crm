import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../../store/appStore.js";
import { renderClinicalExportBlob } from "../dentalViewerCanvasDraw.js";
import { useDirectRvgEmrActions } from "../directRvgCapture/useDirectRvgEmrActions.js";
import { exportDirectRvgImageOrDicom } from "../directRvgFileValidation.js";
import { useHotFolderEmrDispatcher } from "../hotFolderIntake/useHotFolderEmrDispatcher.js";
import type { HotFolderItem } from "../hotFolderTypes.js";
import { buildConsiliumNoteItem } from "../radiologyConsultationSplitModules/useRadiologyExportConsultationController.js";
import { createDicomSecondaryCaptureFile } from "../radiologyDicomExporter.js";
import { renderDoctorStampBadge } from "../radiologyLegalWatermark.js";
import type { RadiologyStudy } from "../types.js";

const initialActiveDoctorName = useAppStore.getState().activeDoctorName;

afterEach(() => {
	useAppStore.setState({ activeDoctorName: initialActiveDoctorName });
});

function hasDicomTag(bytes: Uint8Array, group: number, element: number): boolean {
	const gLo = group & 0xff;
	const gHi = (group >> 8) & 0xff;
	const eLo = element & 0xff;
	const eHi = (element >> 8) & 0xff;
	for (let i = 132; i + 3 < bytes.length; i++) {
		if (bytes[i] === gLo && bytes[i + 1] === gHi && bytes[i + 2] === eLo && bytes[i + 3] === eHi) {
			return true;
		}
	}
	return false;
}

function assertValidExplicitVrLittleEndianTags(bytes: Uint8Array): void {
	const extendedVrs = new Set(["OB", "OW", "OF", "SQ", "UT", "UN"]);
	let offset = 132;
	while (offset + 8 <= bytes.length) {
		const view = new DataView(bytes.buffer, bytes.byteOffset + offset, bytes.byteLength - offset);
		const group = view.getUint16(0, true);
		const element = view.getUint16(2, true);
		const vr = String.fromCharCode(bytes[offset + 4] ?? 0, bytes[offset + 5] ?? 0);
		if (extendedVrs.has(vr)) {
			assert.ok(offset + 12 <= bytes.length, `Truncated extended VR header at ${offset}`);
			const length = view.getUint32(8, true);
			assert.equal(length % 2, 0, `Odd VR length for (${group.toString(16)},${element.toString(16)})`);
			offset += 12 + length;
		} else {
			const length = view.getUint16(6, true);
			assert.equal(length % 2, 0, `Odd VR length for (${group.toString(16)},${element.toString(16)})`);
			offset += 8 + length;
		}
	}
	assert.equal(offset, bytes.length, "DICOM byte stream must end on an exact tag boundary");
}

function makeFakeCanvas(width: number, height: number): HTMLCanvasElement {
	const canvasObj: Record<string, unknown> = {
		width,
		height,
		getContext: () => ({
			getImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
		}),
	};
	return canvasObj as HTMLCanvasElement;
}

function makeTextCaptureCtx(sink: string[]): CanvasRenderingContext2D {
	const ctxObj: Record<string, unknown> = {
		save: () => undefined,
		restore: () => undefined,
		drawImage: () => undefined,
		beginPath: () => undefined,
		rect: () => undefined,
		arc: () => undefined,
		moveTo: () => undefined,
		lineTo: () => undefined,
		stroke: () => undefined,
		fill: () => undefined,
		setLineDash: () => undefined,
		fillText: (text: string) => {
			sink.push(text);
		},
		strokeStyle: "",
		fillStyle: "",
		lineWidth: 1,
		font: "",
		textAlign: "left",
		textBaseline: "alphabetic",
	};
	return ctxObj as CanvasRenderingContext2D;
}

function makeMockStudy(): RadiologyStudy {
	return {
		id: "study-test-1",
		studyDate: "2026-12-29 10:00",
		studyType: "intraoral_radiovisiography",
		modality: "intraoral_rvg",
		modalityLabel: "Прицельный снимок",
		anatomicalArea: "Зуб 16",
		teethFdi: ["16"],
		effectiveDoseMicrosv: 2.5,
		effectiveDoseMsv: 0.0025,
		doctorName: "",
		status: "completed",
	};
}

describe("Radiology Layer-0 Blast Radius 3 (anti-brand, anti-phantom, honest clinical metadata)", () => {
	it("renderClinicalExportBlob omits DENTE CLINIC and Vatech brand by default and prints neutral Радиовизиограф", async () => {
		const savedDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
		const defaultTexts: string[] = [];
		const explicitTexts: string[] = [];
		let currentSink = defaultTexts;

		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				createElement: () => ({
					width: 0,
					height: 0,
					getContext: () => makeTextCaptureCtx(currentSink),
					toBlob: (cb: (b: Blob | null) => void) => cb(new Blob(["ok"], { type: "image/png" })),
				}),
			},
		});

		try {
			const rawImgObj: Record<string, unknown> = { width: 640, height: 480 };
			const rawImage = rawImgObj as HTMLImageElement;

			const blob1 = await renderClinicalExportBlob({
				rawImage,
				filteredCanvas: null,
				measurements: [],
				curvedCanals: [],
				calibratedMmPerPx: 0.035,
			});
			assert.ok(blob1 instanceof Blob);
			assert.equal(defaultTexts.some((t) => /DENTE CLINIC/i.test(t)), false);
			assert.equal(defaultTexts.some((t) => /Vatech|EzSensor/i.test(t)), false);
			assert.ok(defaultTexts.some((t) => t.includes("(Радиовизиограф)")));

			currentSink = explicitTexts;
			const blob2 = await renderClinicalExportBlob({
				rawImage,
				filteredCanvas: null,
				measurements: [],
				curvedCanals: [],
				calibratedMmPerPx: 0.035,
				clinicName: "Клиника Горизонт",
			});
			assert.ok(blob2 instanceof Blob);
			assert.ok(explicitTexts.includes("Клиника Горизонт"));
		} finally {
			if (savedDocumentDescriptor) {
				Object.defineProperty(globalThis, "document", savedDocumentDescriptor);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
		}
	});

	it("createDicomSecondaryCaptureFile omits InstitutionName (0008,0080) when empty or anonymized and strips phantom patient IDs", () => {
		const canvas = makeFakeCanvas(4, 4);

		const emptyBytes = createDicomSecondaryCaptureFile(canvas, {
			modality: "IO",
		});
		assertValidExplicitVrLittleEndianTags(emptyBytes);
		const emptyAscii = new TextDecoder("latin1").decode(emptyBytes);
		assert.equal(emptyAscii.includes("DENTE CLINIC"), false);
		assert.equal(emptyAscii.includes("UNKNOWN^PATIENT"), false);
		assert.equal(emptyAscii.includes("PATIENT-001"), false);
		assert.equal(emptyAscii.includes("undefined"), false);
		assert.equal(hasDicomTag(emptyBytes, 0x0008, 0x0080), false);

		const anonBytes = createDicomSecondaryCaptureFile(canvas, {
			anonymize: true,
			clinicName: "Секретная клиника",
			patientId: "real-id",
			patientFullName: "Иванов Иван",
		});
		assertValidExplicitVrLittleEndianTags(anonBytes);
		const anonAscii = new TextDecoder("latin1").decode(anonBytes);
		assert.equal(anonAscii.includes("DENTE CLINIC"), false);
		assert.equal(anonAscii.includes("real-id"), false);
		assert.equal(hasDicomTag(anonBytes, 0x0008, 0x0080), false);

		const namedBytes = createDicomSecondaryCaptureFile(canvas, {
			clinicName: "Clinica Nord",
			patientId: "pt-99",
			patientFullName: "Petrov Petr",
		});
		assertValidExplicitVrLittleEndianTags(namedBytes);
		const namedAscii = new TextDecoder("latin1").decode(namedBytes);
		assert.ok(hasDicomTag(namedBytes, 0x0008, 0x0080));
		assert.ok(namedAscii.includes("Clinica Nord"));
		assert.ok(namedAscii.includes("pt-99"));
	});

	it("renderDoctorStampBadge omits DENTE CLINIC when clinicName is omitted and draws explicit clinicName", () => {
		const unsignedTexts: string[] = [];
		renderDoctorStampBadge(makeTextCaptureCtx(unsignedTexts), 50, 50, {
			doctorFullName: "Иванов И.И.",
		});
		assert.equal(unsignedTexts.some((t) => /DENTE CLINIC/i.test(t)), false);

		const clinicTexts: string[] = [];
		renderDoctorStampBadge(
			makeTextCaptureCtx(clinicTexts),
			50,
			50,
			{ doctorFullName: "Иванов И.И." },
			"  Клиника Север  ",
		);
		assert.ok(clinicTexts.includes("Клиника Север"));
	});

	it("exportDirectRvgImageOrDicom writes DICOM bytes without PAT-001, UNKNOWN^PATIENT, or DENTE CLINIC", async () => {
		const savedDocumentDescriptor = Object.getOwnPropertyDescriptor(globalThis, "document");
		const savedWindowDescriptor = Object.getOwnPropertyDescriptor(globalThis, "window");
		const savedCreateObjectURL = URL.createObjectURL;
		const savedRevokeObjectURL = URL.revokeObjectURL;
		const capturedBlobs: Blob[] = [];

		Object.defineProperty(globalThis, "window", {
			configurable: true,
			writable: true,
			value: globalThis,
		});
		Object.defineProperty(globalThis, "document", {
			configurable: true,
			writable: true,
			value: {
				createElement: () => ({ href: "", download: "", click: () => undefined }),
				body: { appendChild: () => undefined, removeChild: () => undefined },
			},
		});
		URL.createObjectURL = (blob: Blob | MediaSource) => {
			if (blob instanceof Blob) capturedBlobs.push(blob);
			return "blob:test-dicom";
		};
		URL.revokeObjectURL = () => undefined;

		try {
			exportDirectRvgImageOrDicom({
				study: makeMockStudy(),
				canvas: makeFakeCanvas(4, 4),
				selectedTeeth: ["16"],
				capturedImage: "data:image/png;base64,AA==",
				pixelSpacingMm: 0.035,
			});

			assert.equal(capturedBlobs.length, 1);
			const blob = capturedBlobs[0];
			if (!blob) assert.fail("Expected DICOM blob");
			const bytes = new Uint8Array(await blob.arrayBuffer());
			assertValidExplicitVrLittleEndianTags(bytes);
			const text = new TextDecoder("latin1").decode(bytes);
			assert.equal(text.includes("PAT-001"), false);
			assert.equal(text.includes("UNKNOWN^PATIENT"), false);
			assert.equal(text.includes("DENTE CLINIC"), false);
			assert.equal(text.includes("undefined"), false);
			assert.equal(hasDicomTag(bytes, 0x0008, 0x0080), false);
		} finally {
			URL.createObjectURL = savedCreateObjectURL;
			URL.revokeObjectURL = savedRevokeObjectURL;
			if (savedDocumentDescriptor) {
				Object.defineProperty(globalThis, "document", savedDocumentDescriptor);
			} else {
				Reflect.deleteProperty(globalThis, "document");
			}
			if (savedWindowDescriptor) {
				Object.defineProperty(globalThis, "window", savedWindowDescriptor);
			} else {
				Reflect.deleteProperty(globalThis, "window");
			}
		}
	});

	it("useHotFolderEmrDispatcher emits empty doctorSpecialty and undefined diagnosisIcd10 (no K04.0)", () => {
		const emittedStudies: RadiologyStudy[] = [];
		const holder: { api: ReturnType<typeof useHotFolderEmrDispatcher> | null } = { api: null };

		const item: HotFolderItem = {
			id: "hf-1",
			filename: "scan_16.dcm",
			source: "dicom_network",
			sourceLabel: "Сеть",
			folderPath: "",
			detectedModality: "intraoral_rvg",
			modalityLabel: "Прицельный снимок",
			detectedTeeth: ["16"],
			sizeBytes: 1024,
			sizeFormatted: "1 КБ",
			timestampIso: "2026-12-29T10:00:00.000Z",
			relativeTime: "только что",
			imageUrl: "",
			status: "new",
			metadata: { kv: 65, ma: 7, exposureSec: 0.08, pixelSpacingMm: 0.035, apparatusModel: "" },
		};

		function Harness() {
			holder.api = useHotFolderEmrDispatcher({
				patientId: "non-uuid-test",
				patientName: "Тест",
				patientCardNumber: "",
				doctorName: "",
				activeItem: item,
				selectedTeeth: ["16"],
				protocolNote: "",
				clinicalPurpose: "endo_control",
				onAttachToEmr: ({ study }) => emittedStudies.push(study),
				setHotFolderItems: () => undefined,
			});
			return null;
		}

		renderToStaticMarkup(React.createElement(Harness));
		if (!holder.api) assert.fail("Expected hook API");
		holder.api.handleAttachToEmr();

		assert.equal(emittedStudies.length, 1);
		const study = emittedStudies[0];
		assert.ok(study);
		assert.equal(study.doctorSpecialty, "");
		assert.equal(study.diagnosisIcd10, undefined);
		assert.equal("diagnosisIcd10" in study, false);
	});

	it("useDirectRvgEmrActions emits empty doctorSpecialty, undefined diagnosisIcd10, and empty apparatusModel when unset", () => {
		const emittedStudies: RadiologyStudy[] = [];
		const holder: { api: ReturnType<typeof useDirectRvgEmrActions> | null } = { api: null };

		function Harness() {
			holder.api = useDirectRvgEmrActions({
				patientId: "non-uuid-test",
				patientName: "Тест",
				patientCardNumber: "",
				doctorName: "",
				selectedSensorModel: "unknown-model",
				selectedTeeth: ["21"],
				primaryToothName: "Зуб 21",
				initialToothFdi: "21",
				exposureSec: 0.08,
				calculatedDoseMicrosv: 2.5,
				capturedImage: "",
				clinicalNotes: "",
				canvasRef: { current: null },
				onSendToLab: ({ study }) => emittedStudies.push(study),
				onClose: () => undefined,
			});
			return null;
		}

		renderToStaticMarkup(React.createElement(Harness));
		if (!holder.api) assert.fail("Expected hook API");
		holder.api.handleSendToLab();

		assert.equal(emittedStudies.length, 1);
		const study = emittedStudies[0];
		assert.ok(study);
		assert.equal(study.doctorSpecialty, "");
		assert.equal(study.diagnosisIcd10, undefined);
		assert.equal("diagnosisIcd10" in study, false);
		assert.equal(study.metadata?.apparatusModel, "");
	});

	it("buildConsiliumNoteItem uses activeDoctorName from appStore or empty string (zero Д-р Романенко А. И.)", () => {
		useAppStore.setState({ activeDoctorName: null });
		const emptyNote = buildConsiliumNoteItem("  Осмотр проведён  ", "16", 1700000000000);
		assert.equal(emptyNote.authorName, "");
		assert.equal(emptyNote.authorName.includes("Романенко"), false);
		assert.equal(emptyNote.text, "Осмотр проведён");
		assert.equal(emptyNote.targetTooth, "16");

		useAppStore.setState({ activeDoctorName: "  Петров Алексей Сергеевич  " });
		const signedNote = buildConsiliumNoteItem("Контроль через 3 месяца", undefined, 1700000001000);
		assert.equal(signedNote.authorName, "Петров Алексей Сергеевич");
		assert.equal("targetTooth" in signedNote, false);
	});
});
