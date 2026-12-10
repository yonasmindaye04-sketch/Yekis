import { afterEach, describe, expect, it, vi } from "vitest";

const fetchMock = vi.fn();

/**
 * The manual top-up refusal is a field-level problem, so the client must keep
 * the machine-readable code on the thrown Error — the wallet form branches on
 * `err.code === "DUPLICATE_REFERENCE"` to mark the reference input invalid.
 * Without the code the user only sees a sentence in a banner and cannot tell
 * which field to fix.
 */
async function loadClient() {
  vi.resetModules();
  vi.stubGlobal("fetch", fetchMock);
  return import("../src/api/client");
}

afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("api.createTopUpRequest keeps the server error code", () => {
  it("throws an Error carrying code DUPLICATE_REFERENCE and status 409", async () => {
    const { api } = await loadClient();
    fetchMock.mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "DUPLICATE_REFERENCE",
          message: "Reference FT26081 is already attached to a top-up awaiting review.",
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      ),
    );

    const err = await api
      .createTopUpRequest(new FormData())
      .then(
        () => null,
        (e: Error & { code?: string; status?: number }) => e,
      );

    expect(err).toBeInstanceOf(Error);
    expect(err!.code).toBe("DUPLICATE_REFERENCE");
    expect(err!.status).toBe(409);
    expect(err!.message).toContain("already attached");
  });
});
