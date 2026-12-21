/**
 * CbctMprGridEmptyState.tsx — Дропзона при отсутствии загруженного объема (Мандат 8b).
 */

import React from "react";
import { CbctEmptyVolumeDropzone } from "../CbctEmptyVolumeDropzone";

export interface CbctMprGridEmptyStateProps {
	readonly dicomLoadingStatus: string | null;
	readonly dicomProgress: number;
	readonly dicomLoadError?: string | null | undefined;
	readonly folderInputRef: React.RefObject<HTMLInputElement | null>;
	readonly zipInputRef: React.RefObject<HTMLInputElement | null>;
	readonly handleDicomFilesChange: (files: FileList | File[]) => void;
	readonly onLoadDemoVolume?: (() => void) | undefined;
	readonly onAbortDicomLoad?: (() => void) | undefined;
	readonly onRetryDicomLoad?: (() => void) | undefined;
}

export const CbctMprGridEmptyState: React.FC<CbctMprGridEmptyStateProps> = ({
	dicomLoadingStatus,
	dicomProgress,
	dicomLoadError,
	folderInputRef,
	zipInputRef,
	handleDicomFilesChange,
	onLoadDemoVolume,
	onAbortDicomLoad,
	onRetryDicomLoad,
}) => {
	return (
		<CbctEmptyVolumeDropzone
			loadingStatus={dicomLoadingStatus}
			progress={dicomProgress}
			dicomLoadError={dicomLoadError}
			folderInputRef={folderInputRef}
			zipInputRef={zipInputRef}
			onFilesChange={handleDicomFilesChange}
			onLoadDemoVolume={onLoadDemoVolume}
			onAbortDicomLoad={onAbortDicomLoad}
			onRetryDicomLoad={onRetryDicomLoad}
		/>
	);
};
