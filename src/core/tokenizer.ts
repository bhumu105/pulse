/**
 * Simple cl100k token estimation: ~1 token per 4 characters for English text.
 */

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(text.length / 4);
}

export function estimateTokensDetailed(text: string): { tokens: number; chars: number } {
  const chars = text ? text.length : 0;
  return {
    tokens: Math.ceil(chars / 4),
    chars,
  };
}
