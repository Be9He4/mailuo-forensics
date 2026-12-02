// Extract literal indicators only. A match in text is not a computed file hash or attribution.
export function assistantIndicators(text: string): string[] {
  const hits =
    text.match(/\b(?:[a-f\d]{64}|[a-f\d]{32}|(?:\d{1,3}\.){3}\d{1,3}|S-1-\d+(?:-\d+){1,15})\b/gi) ??
    [];
  return [
    ...new Set(
      hits.filter(
        (value) => !value.includes('.') || value.split('.').every((v) => Number(v) <= 255),
      ),
    ),
  ];
}
