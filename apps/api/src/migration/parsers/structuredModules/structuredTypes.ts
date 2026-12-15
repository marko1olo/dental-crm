export interface StructuredParseResult {
	columns: string[];
	rows: string[][];
	/** Путь, по которому найден массив записей: «data.patients» либо «» для корня. */
	recordPath: string;
	warnings: string[];
}

export interface StructuredStreamBatch {
	columns: string[];
	rows: string[][];
	recordPath: string;
	firstRowNumber: number;
	warnings: string[];
}

export interface StreamStructuredOptions {
	readonly encoding?: string | undefined;
	readonly batchRows?: number | undefined;
	readonly maxRows?: number | undefined;
	readonly recordTagName?: string | undefined;
}

/** Глубина, дальше которой вложенность не разворачивается. */
export const MAX_FLATTEN_DEPTH = 6;
export const DEFAULT_STREAM_BATCH_ROWS = 250;
export const HEAD_PROBE_BYTES = 512 * 1024;
export const MAX_SINGLE_RECORD_CHARS = 4 * 1024 * 1024;
export const MAX_XML_TREE_NODES = 250_000;
