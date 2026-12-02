/**
 * XmlTelemetryCardActions.tsx
 * Quick action buttons for quiet telemetry card.
 */

import React from "react";
import { Download, FileArchive } from "lucide-react";
import { DenteButton } from "../../../ui";

export interface XmlTelemetryCardActionsProps {
	readonly onExportCurrentPackageZip: () => void;
	readonly onDownloadXml: () => void;
}

export const XmlTelemetryCardActions: React.FC<XmlTelemetryCardActionsProps> = ({
	onExportCurrentPackageZip,
	onDownloadXml,
}) => {
	return (
		<div className="flex flex-wrap gap-2 mt-2">
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onExportCurrentPackageZip}
				data-testid="btn-export-current-zip"
				leftIcon={<FileArchive className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				Скачать пакет (ZIP)
			</DenteButton>
			<DenteButton
				variant="secondary"
				size="sm"
				onClick={onDownloadXml}
				data-testid="btn-export-cda-xml"
				leftIcon={<Download className="w-3.5 h-3.5" strokeWidth={1.75} />}
			>
				Экспорт файла
			</DenteButton>
		</div>
	);
};
