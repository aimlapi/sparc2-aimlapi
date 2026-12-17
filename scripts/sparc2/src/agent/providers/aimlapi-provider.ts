/**
 * AI/ML API Provider
 * Implementation of the LLM provider interface for AI/ML API (https://aimlapi.com),
 * an OpenAI-compatible API with access to many chat models behind one key.
 */

import { ChatCompletionOptions, ChatMessage, CompletionOptions, LLMProvider } from "../types.ts";
import { logMessage } from "../../logger.ts";

/**
 * AI/ML API provider options
 */
export interface AimlApiProviderOptions {
  apiKeyEnv?: string;
  apiKey?: string;
  defaultModel?: string;
}

/**
 * Base URL of the AI/ML API OpenAI-compatible endpoint
 */
export const AIMLAPI_BASE_URL = "https://api.aimlapi.com/v1";

/**
 * Default chat model (type openai/chat-completions, supports tools)
 */
export const AIMLAPI_DEFAULT_MODEL = "openai/gpt-4.1-mini";

/**
 * Subset of the OpenAI-compatible chat completion response used here
 */
interface ChatCompletionResponse {
  choices?: Array<{
    message?: { content?: string | null; tool_calls?: ChatMessage["tool_calls"] };
  }>;
}

/**
 * AI/ML API provider implementation
 */
export class AimlApiProvider implements LLMProvider {
  private apiKey: string;
  private defaultModel: string;
  private baseURL: string = AIMLAPI_BASE_URL;

  /**
   * Create a new AI/ML API provider
   * @param options Provider options
   */
  constructor(options: AimlApiProviderOptions) {
    // Get API key from environment variable or options
    const apiKey = Deno.env.get(options.apiKeyEnv || "AIMLAPI_API_KEY") || options.apiKey;

    if (!apiKey) {
      throw new Error(
        `API key not found for AI/ML API provider (${options.apiKeyEnv || "AIMLAPI_API_KEY"})`,
      );
    }

    this.apiKey = apiKey;
    this.defaultModel = options.defaultModel || AIMLAPI_DEFAULT_MODEL;
  }

  /**
   * Get the provider name
   */
  getName(): string {
    return "aimlapi";
  }

  /**
   * Send a chat completion request.
   * Redirects are rejected so the API key is never forwarded to another host.
   */
  private async request(body: Record<string, unknown>): Promise<ChatCompletionResponse> {
    const response = await fetch(`${this.baseURL}/chat/completions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
      redirect: "error",
    });

    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(`AI/ML API error: ${error.error?.message || response.statusText}`);
    }

    return await response.json();
  }

  /**
   * Get a completion from the LLM
   * AI/ML API serves chat models, so the prompt is sent as a single user message.
   * @param prompt The prompt to send to the LLM
   * @param options Options for the completion
   */
  async getCompletion(prompt: string, options?: CompletionOptions): Promise<string> {
    const model = options?.model || this.defaultModel;
    const maxTokens = options?.maxTokens || 1000;
    const temperature = options?.temperature ?? 0.7;

    try {
      const data = await this.request({
        model,
        messages: [{ role: "user", content: prompt }],
        max_tokens: maxTokens,
        temperature,
      });

      await logMessage("info", "AI/ML API completion received", {
        model,
        promptLength: prompt.length,
      });

      return data.choices?.[0]?.message?.content || "";
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      await logMessage("error", "AI/ML API completion error", { error: errorMessage });
      throw error;
    }
  }

  /**
   * Get a chat completion from the LLM
   * @param messages The messages to send to the LLM
   * @param options Options for the chat completion
   */
  async getChatCompletion(
    messages: ChatMessage[],
    options?: ChatCompletionOptions,
  ): Promise<ChatMessage> {
    const model = options?.model || this.defaultModel;
    const temperature = options?.temperature ?? 0.7;

    try {
      const data = await this.request({
        model,
        messages: messages.map((msg) => {
          const message: Record<string, unknown> = {
            role: msg.role,
            content: msg.content,
          };

          if (msg.name) {
            message.name = msg.name;
          }

          return message;
        }),
        temperature,
        tools: options?.tools,
      });

      await logMessage("info", "AI/ML API chat completion received", {
        model,
        messageCount: messages.length,
      });

      return {
        role: "assistant" as const,
        content: data.choices?.[0]?.message?.content || "",
        tool_calls: data.choices?.[0]?.message?.tool_calls,
      };
    } catch (error: unknown) {
      const errorMessage = error instanceof Error ? error.message : String(error);
      await logMessage("error", "AI/ML API chat completion error", { error: errorMessage });
      throw error;
    }
  }

  /**
   * Check if the provider supports assistants
   */
  supportsAssistants(): boolean {
    return false;
  }
}
