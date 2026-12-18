export interface LLMRequest {
  system: string;
  user: string;
  json: boolean;
}

export interface LLMProvider {
  name: string;
  isConfigured(): boolean;
  complete(req: LLMRequest): Promise<string>;
}

export class RateLimitError extends Error {}