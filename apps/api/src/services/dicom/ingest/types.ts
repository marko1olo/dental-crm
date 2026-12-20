/**
 * types.ts — Типы и интерфейсы подсистемы сквозного приема и сохранения DICOM-исследований.
 */

import type { DicomAutoBindPolicy } from "@dental/shared";
import type {
	DicomIngestMetadata,
	DicomIngestMetadataWithRequiredUids,
	IngestModalityKind,
} from "../dicomIngestMetadataParser.js";
import type {
	PatientBindingResult,
	PatientResolutionInput,
} from "../dicomPatientAutoBinder.js";

export type {
	DicomIngestMetadata,
	DicomIngestMetadataWithRequiredUids,
	IngestModalityKind,
	PatientBindingResult,
	PatientResolutionInput,
};

export type ImagingStudyKindValue =
	| "periapical"
	| "bitewing"
	| "opg"
	| "ceph"
	| "cbct"
	| "photo"
	| "other";

export type ImagingSourceKindValue =
	| "manual_upload"
	| "dicom_file"
	| "dicomweb"
	| "pacs"
	| "twain_wia"
	| "sensor_bridge"
	| "folder_watch";

export interface IngestDicomOptions {
	organizationId: string;
	visitId?: string | null | undefined;
	doctorId?: string | null | undefined;
	sourceKind?: ImagingSourceKindValue | undefined;
	sourceName?: string | undefined;
	autoCreateDraftIfNotFound?: boolean | undefined;
	/** Политика автопривязки DICOM AE маршрута. */
	autoBindPolicy?: DicomAutoBindPolicy | undefined;
	toothCode?: string | null | undefined;
	region?: string | null | undefined;
	/** Предварительно сопоставленный patientId (например, из мигратора по внешнему коду карты). */
	resolvedPatientId?: string | null | undefined;
	/** Ограничение параллельности потокового копирования файлов (по умолчанию 4; для HDD-миграции 1). */
	copyConcurrency?: number | undefined;
}

export interface IngestDicomResult {
	studyId: string;
	seriesId: string;
	instanceId: string;
	xrayScanId: string | null;
	patientId: string | null;
	patientFullName: string | null;
	studyInstanceUid: string;
	seriesInstanceUid: string;
	sopInstanceUid: string;
	modality: string;
	modalityKind: IngestModalityKind;
	studyKind: ImagingStudyKindValue;
	storagePath: string;
	fileSizeBytes: number;
	bindingStatus: string;
	bindingConfidence: number;
	isNewPatientCreated: boolean;
	isDuplicate: boolean;
	metadata: DicomIngestMetadata;
}

export interface IngestBatchResult {
	studyId: string;
	seriesId: string;
	patientId: string | null;
	patientFullName: string | null;
	studyInstanceUid: string;
	seriesInstanceUid: string;
	modalityKind: IngestModalityKind;
	studyKind: ImagingStudyKindValue;
	totalSlicesReceived: number;
	newSlicesInserted: number;
	duplicateSlicesSkipped: number;
	totalFileSizeBytes: number;
	bindingStatus: string;
	bindingConfidence: number;
	isNewPatientCreated: boolean;
	metadata: DicomIngestMetadata;
}

export interface ParsedSliceBufferItem {
	buffer: Buffer;
	metadata: DicomIngestMetadata;
}
