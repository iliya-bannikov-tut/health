export const statusSchema = {
	type: "object",
	required: ["status"],
	additionalProperties: false,
	properties: { status: { type: "string", enum: ["ok", "unavailable"] } },
} as const;
