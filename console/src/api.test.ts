import { afterEach, describe, expect, it, vi } from "vitest";

import { APIError, api } from "./api";

describe("experimental text analysis API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("posts only the ephemeral text to the independent endpoint", async () => {
    const responseBody = {
      analysis_id: "analysis-synthetic",
      experimental: true,
      model_source: "STEP3",
      confidence_kind: "MODEL_SELF_REPORTED_UNCALIBRATED",
      primary_state: {
        label: "HAPPY",
        display_name: "开心",
        confidence: 0.82,
        evidence: ["表达积极情绪"],
      },
      candidates: [],
      latency_ms: 19,
    };
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify(responseBody), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await expect(api.analyzeText("今天很开心")).resolves.toEqual(responseBody);
    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/analysis/text",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ text: "今天很开心" }),
      }),
    );
  });

  it("continues a server-owned result without resending raw text", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ session_id: "session-1" }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    await api.continueTextAnalysis("analysis-synthetic");
    expect(fetchMock).toHaveBeenCalledWith(
      "/v1/analysis/text/analysis-synthetic/sessions",
      expect.objectContaining({ method: "POST", body: "{}" }),
    );
    expect(JSON.stringify(fetchMock.mock.calls)).not.toContain("今天很开心");
  });

  it("surfaces 503 and does not fabricate a fallback result", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "MODEL_UNAVAILABLE" }), {
          status: 503,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    await expect(api.analyzeText("synthetic")).rejects.toEqual(
      expect.objectContaining<Partial<APIError>>({ status: 503 }),
    );
  });
});
