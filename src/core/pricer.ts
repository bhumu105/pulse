export interface ModelPricing {
  input: number;   // per 1M tokens
  output: number;  // per 1M tokens
}

export const PRICE_MAP: Record<string, ModelPricing> = {
  'claude-sonnet-4-5': { input: 3.00, output: 15.00 },
  'claude-opus-4-5':   { input: 15.00, output: 75.00 },
  'claude-haiku-4-5':  { input: 0.80, output: 4.00 },
};

export function calculateCost(tokens: number, model: string, type: 'input' | 'output'): number {
  const pricing = PRICE_MAP[model] || PRICE_MAP['claude-sonnet-4-5'];
  const rate = type === 'input' ? pricing.input : pricing.output;
  return (tokens / 1_000_000) * rate;
}

export function formatCost(dollars: number): string {
  if (dollars < 0.01) {
    return '$' + dollars.toFixed(4);
  }
  if (dollars < 1) {
    return '$' + dollars.toFixed(3);
  }
  return '$' + dollars.toFixed(2);
}

export function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return (tokens / 1_000_000).toFixed(1) + 'M';
  }
  if (tokens >= 1_000) {
    return (tokens / 1_000).toFixed(1) + 'k';
  }
  return tokens.toLocaleString();
}
