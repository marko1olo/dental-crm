import React, { useState } from "react";
import { Eye, Package } from "lucide-react";
import type { ClinicalAttachedScan, ClinicalVisitItem } from "./types";
import { PlanScanViewerModal, type PatientDiagnosticScan } from "../../imaging/PlanScanViewerModal";
import { IntraoralScan3DViewerModal } from "../../radiology/IntraoralScan3DViewerModal";

interface TimelineAttachmentsSectionProps {
	visit: ClinicalVisitItem;
}

export const TimelineAttachmentsSection: React.FC<TimelineAttachmentsSectionProps> = ({ visit }) => {
	const [selected2DScan, setSelected2DScan] = useState<PatientDiagnosticScan | null>(null);
	const [selected3DScan, setSelected3DScan] = useState<ClinicalAttachedScan | null>(null);

	const scansList = visit.attachedScans && visit.attachedScans.length > 0
		? visit.attachedScans
		: visit.attachedScan ? [visit.attachedScan] : [];

	const handleScanClick = (scan: ClinicalAttachedScan, e: React.MouseEvent) => {
		e.stopPropagation();
		const is3D =
			scan.kind.toUpperCase().includes("3D") ||
			scan.kind.toUpperCase().includes("STL") ||
			scan.kind.toUpperCase().includes("PLY") ||
			scan.kind.toUpperCase().includes("OBJ") ||
			/\.(stl|ply|obj)$/i.test(scan.previewUrl);

		if (is3D) {
			setSelected3DScan(scan);
			return;
		}
		setSelected2DScan({
			id: scan.id || `scan-${scan.title}`,
			titleRu: scan.title,
			modality: "rvg",
			modalityRu: scan.kind,
			dateRu: visit.date,
			toothFdi: scan.tooth || visit.toothNumber || undefined,
			previewUrl: scan.previewUrl,
			conclusionRu: visit.treatmentProtocol || "Диагностический снимок приёма",
		});
	};

	if (scansList.length === 0 && (!visit.materialsDeducted || visit.materialsDeducted.length === 0)) {
		return null;
	}

	return (
		<div className="clinical-attachments-row">
			{scansList.length > 0 && (
				<div className="clinical-scans-section w-full">
					<div className="text-[11px] font-bold text-[var(--muted)] flex items-center gap-1.5 mb-2">
						<Eye className="w-3.5 h-3.5 text-[var(--primary-text)]" />
						<span>Прикрепленные снимки и рентгенограммы ({scansList.length})</span>
					</div>
					<div className="clinical-scans-grid">
						{scansList.map((scan, sIdx) => (
							<div
								key={sIdx}
								className="clinical-scan-card"
								title={`${scan.title} — нажмите для просмотра`}
								onClick={(e) => handleScanClick(scan, e)}
							>
								<div className="clinical-scan-thumb">
									<img src={scan.previewUrl} alt={scan.title} loading="lazy" />
									<span className="clinical-scan-kind-badge">{scan.kind}</span>
								</div>
								<div className="clinical-scan-meta">
									<span className="clinical-scan-title truncate">{scan.title}</span>
									{scan.tooth && <span className="clinical-scan-tooth">Зуб {scan.tooth}</span>}
								</div>
							</div>
						))}
					</div>
				</div>
			)}

			{visit.materialsDeducted && visit.materialsDeducted.length > 0 && (
				<div className="clinical-materials-section w-full">
					<div className="text-[11px] font-bold text-[var(--muted)] flex items-center gap-1.5 mb-1.5">
						<Package className="w-3.5 h-3.5 text-purple-500" />
						<span>Списано со склада по техкарте:</span>
					</div>
					<div className="flex flex-wrap gap-1.5">
						{visit.materialsDeducted.map((mat, mIdx) => (
							<span key={mIdx} className="text-[11px] px-2 py-0.5 rounded-md bg-[var(--paper-soft)] border border-[var(--line)] text-[var(--ink)] font-medium inline-flex items-center gap-1">
								<span>{mat.name}</span>
								<strong className="text-[var(--teal-text)] font-mono">({mat.quantity} {mat.unit})</strong>
							</span>
						))}
					</div>
				</div>
			)}
			{selected2DScan && (
				<PlanScanViewerModal
					scan={selected2DScan}
					onClose={() => setSelected2DScan(null)}
				/>
			)}

			{selected3DScan && (
				<IntraoralScan3DViewerModal
					isOpen={Boolean(selected3DScan)}
					onClose={() => setSelected3DScan(null)}
					modelUrl={selected3DScan.previewUrl}
					modelFormat={
						selected3DScan.kind.toLowerCase().includes("ply")
							? "ply"
							: selected3DScan.kind.toLowerCase().includes("obj")
								? "obj"
								: "stl"
					}
					scanTitle={selected3DScan.title}
					toothCode={selected3DScan.tooth || undefined}
				/>
			)}
		</div>
	);
};
