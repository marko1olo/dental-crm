import { and, desc, eq } from "drizzle-orm";
import type { FastifyBaseLogger } from "fastify";
import type { TenantDb } from "../../../db/rls.js";
import { imagingStudies, xrayScans } from "../../../db/schema.js";
import { fetchToothPeriodontalEvents } from "../../periodontogram/index.js";
import type {
	ToothConnectionPeriodontal,
	ToothConnectionScan,
	ToothHistoryTimelineEvent,
} from "./toothConnections.types.js";
import { buildSqlToothMatch } from "./toothConnectionsClinicalRepo.js";
import {
	isToothReferenced,
	toIsoStringSafe,
} from "./toothConnectionsFormatters.pure.js";
import { formatModalityRu } from "./toothConnectionsMediaLabFormatters.pure.js";

export interface ToothImagingAndPerioResult {
	connectedScans: ToothConnectionScan[];
	connectedPerio: ToothConnectionPeriodontal[];
	events: ToothHistoryTimelineEvent[];
}

export async function fetchToothImagingAndPerioInTx(
	txDb: TenantDb,
	orgId: string,
	patientId: string,
	toothNum: number,
	sqlScanLimit: number,
	log?: FastifyBaseLogger,
): Promise<ToothImagingAndPerioResult> {
	const events: ToothHistoryTimelineEvent[] = [];
	const connectedScans: ToothConnectionScan[] = [];

	// 6. Radiology Studies & X-Ray Scans — SQL-level tooth filtering
	const studies = await txDb
		.select({
			id: imagingStudies.id,
			title: imagingStudies.title,
			kind: imagingStudies.kind,
			modality: imagingStudies.modality,
			toothCode: imagingStudies.toothCode,
			capturedAt: imagingStudies.capturedAt,
			createdAt: imagingStudies.createdAt,
			visitId: imagingStudies.visitId,
			sourceName: imagingStudies.sourceName,
			aiSummary: imagingStudies.aiSummary,
		})
		.from(imagingStudies)
		.where(
			and(
				eq(imagingStudies.organizationId, orgId),
				eq(imagingStudies.patientId, patientId),
				buildSqlToothMatch(imagingStudies.toothCode, toothNum),
			),
		)
		.orderBy(desc(imagingStudies.capturedAt), desc(imagingStudies.createdAt))
		.limit(sqlScanLimit);

	for (const s of studies) {
		if (!isToothReferenced(s.toothCode, toothNum)) continue;
		const modalityRu = formatModalityRu(s.modality, s.kind);
		const previewUrl = `/api/imaging/studies/${s.id}/file`;
		const summaryPart = s.aiSummary ? ` (${s.aiSummary})` : "";
		const capturedDate = s.capturedAt || s.createdAt;

		connectedScans.push({
			studyId: s.id,
			source: "imaging_study",
			title: s.title,
			modality: s.modality || s.kind || "rvg",
			modalityRu,
			previewUrl,
			capturedAtIso: toIsoStringSafe(capturedDate),
			visitId: s.visitId ?? null,
			aiSummary: s.aiSummary ?? null,
		});

		events.push({
			type: "radiology_scan",
			date: capturedDate,
			description: `${modalityRu}: ${s.title}${summaryPart}`,
			authorId: s.sourceName || "Рентген-кабинет",
			visitId: s.visitId,
			studyId: s.id,
			previewUrl,
			scanType: s.kind,
			links: { studyId: s.id, visitId: s.visitId },
		});
	}

	const scans = await txDb
		.select({
			id: xrayScans.id,
			toothCode: xrayScans.toothCode,
			capturedAt: xrayScans.capturedAt,
			createdAt: xrayScans.createdAt,
			visitId: xrayScans.visitId,
			originalFilename: xrayScans.originalFilename,
			aiSummary: xrayScans.aiSummary,
			kind: xrayScans.kind,
			fileUrl: xrayScans.fileUrl,
		})
		.from(xrayScans)
		.where(
			and(
				eq(xrayScans.organizationId, orgId),
				eq(xrayScans.patientId, patientId),
				buildSqlToothMatch(xrayScans.toothCode, toothNum),
			),
		)
		.orderBy(desc(xrayScans.capturedAt), desc(xrayScans.createdAt))
		.limit(sqlScanLimit);

	for (const scan of scans) {
		if (!isToothReferenced(scan.toothCode, toothNum)) continue;
		const modalityRu = formatModalityRu(scan.kind, scan.kind);
		const previewUrl = scan.fileUrl || `/api/imaging/studies/${scan.id}/file`;
		const title = scan.originalFilename || `Прицельный снимок зуба ${toothNum}`;
		const summaryPart = scan.aiSummary ? ` (${scan.aiSummary})` : "";
		const capturedDate = scan.capturedAt || scan.createdAt;

		connectedScans.push({
			studyId: scan.id,
			source: "xray_scan",
			title,
			modality: scan.kind || "periapical",
			modalityRu,
			previewUrl,
			capturedAtIso: toIsoStringSafe(capturedDate),
			visitId: scan.visitId ?? null,
			aiSummary: scan.aiSummary ?? null,
		});

		events.push({
			type: "radiology_scan",
			date: capturedDate,
			description: `${modalityRu}: ${title}${summaryPart}`,
			authorId: "Визиограф RVG",
			visitId: scan.visitId,
			studyId: scan.id,
			previewUrl,
			scanType: scan.kind,
			links: { studyId: scan.id, visitId: scan.visitId },
		});
	}

	// 7. Periodontogram events
	const perioEvents = await fetchToothPeriodontalEvents(
		orgId,
		patientId,
		toothNum,
		log,
		txDb,
	);
	const connectedPerio: ToothConnectionPeriodontal[] = [];
	for (const pe of perioEvents) {
		events.push({
			...pe,
			links: pe.studyId ? { studyId: pe.studyId } : undefined,
		});
		if (pe.studyId) {
			connectedPerio.push({
				snapshotId: pe.studyId,
				dateIso: toIsoStringSafe(pe.date),
				description: pe.description,
				authorId: pe.authorId,
			});
		}
	}

	return {
		connectedScans,
		connectedPerio,
		events,
	};
}
