export class WhiteLabelDomainError extends Error {
	readonly statusCode: number;
	readonly code: string;
	readonly details?: Record<string, unknown> | undefined;

	constructor(
		statusCode: number,
		code: string,
		message: string,
		details?: Record<string, unknown> | undefined,
	) {
		super(message);
		this.name = "WhiteLabelDomainError";
		this.statusCode = statusCode;
		this.code = code;
		this.details = details;
	}
}
