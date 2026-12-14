import React, { useEffect, useRef } from "react";

export interface ImagingHiddenInputsProps {
	attachBrowserDirectoryInputRef?: React.RefObject<HTMLInputElement | null> | undefined;
	browserImagingFilesInputRef: React.RefObject<HTMLInputElement | null>;
	cameraCaptureInputRef: React.RefObject<HTMLInputElement | null>;
	browserImagingFileInputAccept?: string | undefined;
	handleBrowserDirectoryInputChange: (files: FileList | null) => void;
	handleCameraPhotoCapture: (event: React.ChangeEvent<HTMLInputElement>) => void;
}

export function ImagingHiddenInputs({
	attachBrowserDirectoryInputRef,
	browserImagingFilesInputRef,
	cameraCaptureInputRef,
	browserImagingFileInputAccept,
	handleBrowserDirectoryInputChange,
	handleCameraPhotoCapture,
}: ImagingHiddenInputsProps) {
	const hostRef = useRef<HTMLDivElement | null>(null);
	const dirCbRef = useRef(handleBrowserDirectoryInputChange);
	const camCbRef = useRef(handleCameraPhotoCapture);
	dirCbRef.current = handleBrowserDirectoryInputChange;
	camCbRef.current = handleCameraPhotoCapture;

	useEffect(() => {
		const host = hostRef.current;
		if (!host || typeof document === "undefined") return;

		const dirInput = document.createElement("input");
		dirInput.type = "file";
		dirInput.multiple = true;
		dirInput.style.display = "none";
		dirInput.dataset.testid = "imaging-browser-local-folder-input";
		dirInput.onchange = () => void dirCbRef.current(dirInput.files);

		const filesInput = document.createElement("input");
		filesInput.type = "file";
		filesInput.multiple = true;
		filesInput.style.display = "none";
		filesInput.dataset.testid = "imaging-browser-local-files-input";
		if (browserImagingFileInputAccept) filesInput.accept = browserImagingFileInputAccept;
		filesInput.onchange = () => {
			void Promise.resolve(dirCbRef.current(filesInput.files)).finally(() => {
				filesInput.value = "";
			});
		};

		const camInput = document.createElement("input");
		camInput.type = "file";
		camInput.accept = "image/*";
		camInput.setAttribute("capture", "environment");
		camInput.style.display = "none";
		camInput.dataset.testid = "imaging-camera-capture-input";
		camInput.onchange = (nativeEvent) => {
			const syntheticEvent: React.ChangeEvent<HTMLInputElement> = {
				nativeEvent,
				target: camInput,
				currentTarget: camInput,
				bubbles: nativeEvent.bubbles,
				cancelable: nativeEvent.cancelable,
				defaultPrevented: nativeEvent.defaultPrevented,
				eventPhase: nativeEvent.eventPhase,
				isTrusted: nativeEvent.isTrusted,
				preventDefault: () => nativeEvent.preventDefault(),
				isDefaultPrevented: () => nativeEvent.defaultPrevented,
				stopPropagation: () => nativeEvent.stopPropagation(),
				isPropagationStopped: () => false,
				persist: () => {},
				timeStamp: nativeEvent.timeStamp,
				type: nativeEvent.type,
			};
			camCbRef.current(syntheticEvent);
		};

		host.append(dirInput, filesInput, camInput);
		if (attachBrowserDirectoryInputRef) attachBrowserDirectoryInputRef.current = dirInput;
		browserImagingFilesInputRef.current = filesInput;
		cameraCaptureInputRef.current = camInput;

		return () => {
			if (attachBrowserDirectoryInputRef?.current === dirInput) {
				attachBrowserDirectoryInputRef.current = null;
			}
			if (browserImagingFilesInputRef.current === filesInput) {
				browserImagingFilesInputRef.current = null;
			}
			if (cameraCaptureInputRef.current === camInput) {
				cameraCaptureInputRef.current = null;
			}
			dirInput.remove();
			filesInput.remove();
			camInput.remove();
		};
	}, [
		attachBrowserDirectoryInputRef,
		browserImagingFilesInputRef,
		cameraCaptureInputRef,
		browserImagingFileInputAccept,
	]);

	return <div ref={hostRef} className="hidden" aria-hidden="true" />;
}
