export interface OpenPhotoFilePickerOptions {
	accept?: string;
	multiple?: boolean;
	capture?: "environment" | "user";
	onFilesSelected: (files: File[]) => void;
}

/**
 * Ephemeral programmatic file picker for photography workflows without keeping raw `<input type="file">` in JSX.
 */
export function openPhotoFilePicker(options: OpenPhotoFilePickerOptions): void {
	if (typeof document === "undefined") return;
	const input = document.createElement("input");
	input.type = "file";
	if (options.accept) input.accept = options.accept;
	if (options.multiple) input.multiple = true;
	if (options.capture) input.capture = options.capture;
	input.style.display = "none";

	const cleanup = () => {
		input.onchange = null;
		input.remove();
	};

	input.onchange = () => {
		const files = input.files ? Array.from(input.files) : [];
		cleanup();
		if (files.length > 0) {
			options.onFilesSelected(files);
		}
	};

	document.body.appendChild(input);
	input.click();
}
