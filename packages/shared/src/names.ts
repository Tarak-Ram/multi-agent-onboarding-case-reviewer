import { z } from "zod";

/**
 * The only place agent names are spelled out. The order is the run order: RISK first, so a
 * sanctions hit can skip the others.
 */
export const SpecialistName = z.enum(["RISK", "DOCUMENT", "IDENTITY"]);
export type SpecialistName = z.infer<typeof SpecialistName>;

export const AgentName = z.enum([...SpecialistName.options, "RECOMMENDATION"]);
export type AgentName = z.infer<typeof AgentName>;
