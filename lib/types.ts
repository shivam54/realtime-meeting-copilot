import { z } from "zod";

export const SuggestionKindSchema = z.enum([
  "question",
  "talking_point",
  "answer",
  "fact_check",
  "clarify",
]);

export type SuggestionKind = z.infer<typeof SuggestionKindSchema>;

const SuggestionItemRawSchema = z.object({
  kind: SuggestionKindSchema,
  title: z.string().min(1),
  preview: z.string().min(1).max(480),
  /** Short verbatim phrase from the transcript this card reacts to (trust / grounding). */
  anchor: z.string().max(180).optional(),
});

export const SuggestionItemSchema = SuggestionItemRawSchema.transform(
  (o) => ({
    ...o,
    anchor: (o.anchor?.trim() || "-").slice(0, 180),
  }),
);

export type SuggestionItem = z.infer<typeof SuggestionItemSchema>;

export const SuggestionsPayloadSchema = z.object({
  suggestions: z.array(SuggestionItemSchema).length(3),
});

export type TranscriptChunk = {
  id: string;
  text: string;
  createdAt: string;
};

export type SuggestionBatch = {
  id: string;
  createdAt: string;
  suggestions: SuggestionItem[];
};

export type ChatRole = "user" | "assistant" | "system";

export type ChatMessage = {
  id: string;
  role: ChatRole;
  content: string;
  createdAt: string;
  /** Present when opened from a suggestion card */
  sourceSuggestionId?: string;
};
