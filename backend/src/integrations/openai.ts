import { z } from 'zod';
import { getApiKey } from './credentials';
import { invalidConfig, invalidProviderResponse } from './errors';
import { safeRequest } from './http';

export interface OpenAIParams {
  prompt?: string;
  text?: string;
  model?: string;
  systemPrompt?: string;
  maxTokens?: number;
  temperature?: number;
}

async function complete(userId: string, params: OpenAIParams, json = false) {
  const prompt = (params.prompt || params.text || '').trim();
  if (!prompt) throw invalidConfig('openai', 'Prompt or text is required');
  const model = params.model || 'gpt-4o-mini';
  const response = await safeRequest('openai', {
    url: 'https://api.openai.com/v1/chat/completions', method: 'POST', timeout: 25_000,
    headers: { Authorization: 'Bearer ' + await getApiKey(userId, 'openai'), 'Content-Type': 'application/json' },
    data: {
      model,
      messages: [
        ...(params.systemPrompt ? [{ role: 'system', content: params.systemPrompt }] : []),
        { role: 'user', content: prompt },
      ],
      max_completion_tokens: params.maxTokens ?? 800,
      temperature: params.temperature ?? 0.7,
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    },
  });
  const content = response.data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw invalidProviderResponse('openai');
  return { generatedText: content.trim(), model: response.data?.model || model, usage: response.data?.usage };
}

export async function generateOpenAIText(userId: string, params: OpenAIParams) {
  return { message: 'OpenAI text generated', data: await complete(userId, params) };
}

export async function summarizeOpenAIText(userId: string, params: OpenAIParams) {
  const text = (params.text || params.prompt || '').trim();
  if (!text) throw invalidConfig('openai', 'Text to summarize is required');
  const data = await complete(userId, {
    ...params, prompt: text, systemPrompt: 'Summarize the provided text in three concise bullets.',
  });
  return { message: 'OpenAI summary generated', data };
}

const sentimentResult = z.object({
  sentiment: z.enum(['positive', 'neutral', 'negative']),
  score: z.number().min(0).max(1), reason: z.string(),
});

export async function analyzeOpenAISentiment(userId: string, params: OpenAIParams) {
  const prompt = (params.text || params.prompt || '').trim();
  if (!prompt) throw invalidConfig('openai', 'Text to analyze is required');
  const result = await complete(userId, {
    ...params, prompt,
    systemPrompt: 'Return a JSON object with sentiment (positive, neutral, or negative), score (0 to 1), and a short reason.',
  }, true);
  try {
    const data = sentimentResult.parse(JSON.parse(result.generatedText));
    return { message: 'OpenAI sentiment analyzed', data: { ...data, model: result.model, usage: result.usage } };
  } catch {
    throw invalidProviderResponse('openai');
  }
}
