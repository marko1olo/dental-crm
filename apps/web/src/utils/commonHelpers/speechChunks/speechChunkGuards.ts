import {
	dentalSpecialtySchema,
	speechGatewayProviderSchema,
	type SpeechChunkUploadInput,
} from "@dental/shared";
import { normalizedLocalOrganizationId } from "../../AuthOnboardingHelpers";
import { isPlainRecord } from "../../typeGuards";
import {
	dicomWorkbenchDraftStoreName,
	mprWorkbenchDraftStoreName,
} from "../../../appHelpers/imagingHelpers";
import { localSavedAtFresh } from "../../localStorageHelpers";
import {
	speechAudioQueueRetentionMs,
	speechChunkStoreName,
} from "../../../helpers/speechHelpers";
import { pendingVisitSaveStoreName } from "../visitDraftHelpers";
import { localQueueOrganizationMatches } from "./domainGuards";
import type { PendingSpeechChunk } from "./types";

export const requiredSpeechChunkDbStoreNames = [
	pendingVisitSaveStoreName,
	dicomWorkbenchDraftStoreName,
	mprWorkbenchDraftStoreName,
	speechChunkStoreName,
] as const;

export const speechTranscriptionSources = [
	"visit",
	"import",
	"document",
	"settings_lab",
] as const;

export type SpeechTranscriptionSourceKind =
	(typeof speechTranscriptionSources)[number];

export function isSpeechTranscriptionSource(
	value: unknown,
): value is SpeechChunkUploadInput["source"] {
	return (
		typeof value === "string" &&
		(speechTranscriptionSources as readonly string[]).includes(value)
	);
}

export function normalizeSpeechTranscriptionSource(
	value: unknown,
): SpeechChunkUploadInput["source"] {
	return isSpeechTranscriptionSource(value) ? value : "visit";
}

export function isPendingSpeechChunk(
	value: unknown,
): value is PendingSpeechChunk {
	if (!isPlainRecord(value)) return false;
	return (
		value.version === 1 &&
		typeof value.id === "string" &&
		typeof value.queuedAt === "string" &&
		typeof value.recordingId === "string" &&
		typeof value.chunkIndex === "number" &&
		Number.isInteger(value.chunkIndex) &&
		typeof value.mimeType === "string" &&
		typeof value.language === "string" &&
		isSpeechTranscriptionSource(value.source) &&
		(typeof value.audioBase64 === "string" ||
			typeof value.localTranscript === "string")
	);
}

export function normalizePendingSpeechChunk(
	value: unknown,
	activeOrganizationId: string | null | undefined,
	legacyOrganizationFallback: string | null | undefined = null,
): PendingSpeechChunk | null {
	if (!isPlainRecord(value)) return null;
	if (
		value.version !== 1 ||
		typeof value.id !== "string" ||
		typeof value.queuedAt !== "string" ||
		typeof value.recordingId !== "string" ||
		typeof value.chunkIndex !== "number" ||
		!Number.isInteger(value.chunkIndex) ||
		typeof value.mimeType !== "string" ||
		typeof value.language !== "string" ||
		typeof value.source !== "string" ||
		(!value.audioBase64 && !value.localTranscript)
	) {
		return null;
	}
	const audioBase64 =
		typeof value.audioBase64 === "string" ? value.audioBase64 : undefined;
	const localTranscript =
		value.localTranscript === null || typeof value.localTranscript === "string"
			? value.localTranscript
			: undefined;
	if (!audioBase64 && !localTranscript) {
		return null;
	}
	const rawOrgId =
		value.organizationId === null || typeof value.organizationId === "string"
			? value.organizationId
			: undefined;
	const organizationId =
		normalizedLocalOrganizationId(rawOrgId) ??
		normalizedLocalOrganizationId(legacyOrganizationFallback);
	if (!localQueueOrganizationMatches(organizationId, activeOrganizationId))
		return null;
	if (!localSavedAtFresh(value.queuedAt, speechAudioQueueRetentionMs))
		return null;
	const durationMs =
		value.durationMs === null || typeof value.durationMs === "number"
			? value.durationMs
			: undefined;
	const patientId =
		value.patientId === null || typeof value.patientId === "string"
			? value.patientId
			: undefined;
	const visitId =
		value.visitId === null || typeof value.visitId === "string"
			? value.visitId
			: undefined;
	const clientRecordedAt =
		value.clientRecordedAt === null ||
		typeof value.clientRecordedAt === "string"
			? value.clientRecordedAt
			: undefined;
	const specialtyParsed = dentalSpecialtySchema.safeParse(value.specialty);
	const preferredProviderParsed = speechGatewayProviderSchema.safeParse(
		value.preferredProvider,
	);
	return {
		version: 1,
		id: value.id,
		queuedAt: value.queuedAt,
		recordingId: value.recordingId,
		chunkIndex: value.chunkIndex,
		mimeType: value.mimeType,
		language: value.language,
		organizationId,
		source: normalizeSpeechTranscriptionSource(value.source),
		...(audioBase64 !== undefined ? { audioBase64 } : {}),
		...(localTranscript !== undefined ? { localTranscript } : {}),
		...(durationMs !== undefined ? { durationMs } : {}),
		...(patientId !== undefined ? { patientId } : {}),
		...(visitId !== undefined ? { visitId } : {}),
		...(specialtyParsed.success ? { specialty: specialtyParsed.data } : {}),
		...(clientRecordedAt !== undefined ? { clientRecordedAt } : {}),
		...(preferredProviderParsed.success
			? { preferredProvider: preferredProviderParsed.data }
			: {}),
	};
}

export function sortPendingSpeechChunks(
	queue: PendingSpeechChunk[],
): PendingSpeechChunk[] {
	return queue
		.slice()
		.sort((left, right) => left.queuedAt.localeCompare(right.queuedAt));
}
