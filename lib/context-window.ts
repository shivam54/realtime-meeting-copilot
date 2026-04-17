/**
 * Builds a bounded transcript slice for prompts. Uses a character budget and
 * prefers cutting on paragraph/newline boundaries to avoid mid-sentence tears.
 */
export function takeTranscriptWindow(fullText: string, maxChars: number): string {
  const t = fullText.trim();
  if (t.length <= maxChars) return t;
  const slice = t.slice(-maxChars);
  const firstBreak = slice.search(/\n\n|[.!?]\s+/);
  if (firstBreak > 80 && firstBreak < slice.length - 40) {
    return slice.slice(firstBreak).trimStart();
  }
  return slice;
}
