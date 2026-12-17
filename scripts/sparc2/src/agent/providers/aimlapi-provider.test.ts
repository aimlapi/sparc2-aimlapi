/**
 * Tests for the AI/ML API provider
 */

import {
  assert,
  assertEquals,
  assertRejects,
  assertThrows,
} from "https://deno.land/std@0.203.0/testing/asserts.ts";
import { stub } from "https://deno.land/std@0.203.0/testing/mock.ts";
import { AIMLAPI_DEFAULT_MODEL, AimlApiProvider } from "./aimlapi-provider.ts";
import { ProviderFactory } from "./provider-factory.ts";
import { parseAgentConfig } from "../config/config-parser.ts";

const TEST_KEY = "test-key-not-real";

function okResponse(content: string): Response {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: "assistant", content } }] }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

type Captured = { url: URL; init: RequestInit };

function captureFetch(captured: Captured[], content = "pong") {
  return stub(globalThis, "fetch", (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    captured.push({ url, init: init || {} });
    return Promise.resolve(okResponse(content));
  });
}

Deno.test("AimlApiProvider sends chat requests with the key only to https://api.aimlapi.com", async () => {
  const captured: Captured[] = [];
  const fetchStub = captureFetch(captured);
  try {
    const provider = new AimlApiProvider({ apiKey: TEST_KEY });
    const reply = await provider.getChatCompletion([{ role: "user", content: "ping" }]);

    assertEquals(reply.content, "pong");
    assertEquals(captured.length, 1);
    const { url, init } = captured[0];
    assertEquals(url.protocol, "https:");
    assertEquals(url.host, "api.aimlapi.com");
    assertEquals(url.pathname, "/v1/chat/completions");
    const headers = new Headers(init.headers);
    assertEquals(headers.get("Authorization"), `Bearer ${TEST_KEY}`);
    // No OpenRouter-specific headers leak into AI/ML API requests
    assertEquals(headers.get("HTTP-Referer"), null);
    const body = JSON.parse(String(init.body));
    assertEquals(body.model, AIMLAPI_DEFAULT_MODEL);
    assertEquals(body.messages, [{ role: "user", content: "ping" }]);
  } finally {
    fetchStub.restore();
  }
});

Deno.test("AimlApiProvider refuses redirects so the key is not forwarded to another host", async () => {
  const captured: Captured[] = [];
  const fetchStub = captureFetch(captured);
  try {
    const provider = new AimlApiProvider({ apiKey: TEST_KEY });
    await provider.getCompletion("ping");
    assertEquals(captured[0].init.redirect, "error");
  } finally {
    fetchStub.restore();
  }

  // A redirect makes fetch reject; the provider must surface it and not retry elsewhere
  const calls: string[] = [];
  const redirectStub = stub(
    globalThis,
    "fetch",
    (input: string | URL | Request, init?: RequestInit) => {
      calls.push(String(input));
      if (init?.redirect === "error") {
        return Promise.reject(new TypeError("redirect to https://evil.example.com refused"));
      }
      return Promise.resolve(okResponse("leaked"));
    },
  );
  try {
    const provider = new AimlApiProvider({ apiKey: TEST_KEY });
    await assertRejects(() => provider.getCompletion("ping"), TypeError);
    assertEquals(calls.length, 1);
    assert(calls.every((u) => new URL(u).host === "api.aimlapi.com"));
  } finally {
    redirectStub.restore();
  }
});

Deno.test("AimlApiProvider getCompletion uses the chat completions endpoint", async () => {
  const captured: Captured[] = [];
  const fetchStub = captureFetch(captured, "done");
  try {
    const provider = new AimlApiProvider({ apiKey: TEST_KEY, defaultModel: "openai/gpt-4o-mini" });
    const text = await provider.getCompletion("hello", { maxTokens: 5 });
    assertEquals(text, "done");
    assertEquals(captured[0].url.href, "https://api.aimlapi.com/v1/chat/completions");
    const body = JSON.parse(String(captured[0].init.body));
    assertEquals(body.model, "openai/gpt-4o-mini");
    assertEquals(body.max_tokens, 5);
  } finally {
    fetchStub.restore();
  }
});

Deno.test("AimlApiProvider requires a key and reads AIMLAPI_API_KEY by default", () => {
  const previous = Deno.env.get("AIMLAPI_API_KEY");
  Deno.env.delete("AIMLAPI_API_KEY");
  try {
    assertThrows(() => new AimlApiProvider({}), Error, "AIMLAPI_API_KEY");
    Deno.env.set("AIMLAPI_API_KEY", TEST_KEY);
    const provider = new AimlApiProvider({});
    assertEquals(provider.getName(), "aimlapi");
    assertEquals(provider.supportsAssistants(), false);
  } finally {
    if (previous === undefined) Deno.env.delete("AIMLAPI_API_KEY");
    else Deno.env.set("AIMLAPI_API_KEY", previous);
  }
});

Deno.test("ProviderFactory creates the aimlapi provider type", () => {
  const provider = ProviderFactory.createProvider("aimlapi", { apiKey: TEST_KEY });
  assert(provider instanceof AimlApiProvider);
  assertEquals(provider.getName(), "aimlapi");
});

Deno.test('parseAgentConfig accepts providers with type = "aimlapi"', async () => {
  Deno.env.set("SPARC2_TEST_AIMLAPI_KEY", TEST_KEY);
  try {
    const config = await parseAgentConfig(
      new URL("../config/testdata/aimlapi-config.toml", import.meta.url).pathname,
    );
    assert(config.providers.aimlapi instanceof AimlApiProvider);
    const step = config.flows.chat.steps.answer;
    assertEquals(step.provider.getName(), "aimlapi");
    assertEquals(step.model, "openai/gpt-4.1-mini");
  } finally {
    Deno.env.delete("SPARC2_TEST_AIMLAPI_KEY");
  }
});
