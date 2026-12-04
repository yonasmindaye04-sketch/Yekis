import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api/client";

describe("KYC submission & Ops review queue frontend guards", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    api.clearToken();
  });

  it("api.submitKycDocument posts multipart FormData to /api/v1/kyc/documents instead of returning mock data", async () => {
    api.setToken("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig");

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ tier: "TIER_1", status: "UNDER_REVIEW" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const form = new FormData();
    form.append("documentType", "NATIONAL_ID");
    form.append("fullName", "Eyuel Wondimu");
    form.append("dateOfBirth", "1996-05-12");
    form.append("documentNumber", "123456789012");
    form.append("file", new File(["bytes"], "fayda.png", { type: "image/png" }));

    const res = await api.submitKycDocument(form);

    expect(res).toEqual({ tier: "TIER_1", status: "UNDER_REVIEW" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/v1/kyc/documents");
    expect(init.method).toBe("POST");
    expect(init.body).toBeInstanceOf(FormData);
  });

  it("api.submitFreelancerFaydaSelfie uploads NATIONAL_ID and SELFIE to /api/v1/kyc/documents instead of returning fake VERIFIED mock", async () => {
    api.setToken("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig");

    const fetchMock = vi.fn().mockImplementation(async () =>
      new Response(JSON.stringify({ tier: "TIER_1", status: "UNDER_REVIEW" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const form = new FormData();
    form.append("fullName", "Yonas Mindaye");
    form.append("dateOfBirth", "1995-01-15");
    form.append("faydaIdNumber", "FIN-998877");
    form.append("idPhoto", new File(["id"], "id.png", { type: "image/png" }));
    form.append("selfieWithId", new File(["selfie"], "selfie.png", { type: "image/png" }));

    const res = await api.submitFreelancerFaydaSelfie(form);
    expect(res).toEqual({ tier: "TIER_1", status: "UNDER_REVIEW", faydaIdNumber: "FIN-998877" });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const firstBody = fetchMock.mock.calls[0]?.[1]?.body as FormData;
    const secondBody = fetchMock.mock.calls[1]?.[1]?.body as FormData;
    expect(firstBody.get("documentType")).toBe("NATIONAL_ID");
    expect(secondBody.get("documentType")).toBe("SELFIE");
  });

  it("api.submitKycDocument surfaces real backend errors instead of faking mock success", async () => {
    api.setToken("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyLTEifQ.sig");

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ error: "FILE_TOO_LARGE", message: "File exceeds the 10 MB upload limit." }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    const form = new FormData();
    form.append("documentType", "NATIONAL_ID");
    form.append("fullName", "Eyuel Wondimu");
    form.append("dateOfBirth", "1996-05-12");
    form.append("documentNumber", "123456789012");

    await expect(api.submitKycDocument(form)).rejects.toThrow(/10 MB/i);
  });

  it("BrowserVerification never synthesizes VERIFIED status on fetch errors and KycQueue blocks unsubmitted actions", () => {
    const bvSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/BrowserVerification.tsx"),
      "utf8",
    );
    expect(bvSrc).not.toContain('status: "VERIFIED",\n        tier: "TIER_2"');

    const kycQueueSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/pages/KycQueue.tsx"),
      "utf8",
    );
    expect(kycQueueSrc).toContain('options={["UNDER_REVIEW", "VERIFIED", "REJECTED"]}');
    expect(kycQueueSrc).not.toContain('"UNDER_REVIEW", "VERIFIED", "REJECTED", "PENDING"');
    expect(kycQueueSrc).toContain("disabled={busy || !selCanReview}");
    expect(kycQueueSrc).toContain("kycDocumentBlob");
    expect(kycQueueSrc).toContain("Correct to match card");

    const viewerSrc = fs.readFileSync(
      path.resolve(__dirname, "../src/pages/ops/components/EvidenceViewer.tsx"),
      "utf8",
    );
    expect(viewerSrc).toContain("kycDocumentBlob");
    expect(viewerSrc).toContain("viewer-compare-bar");
    expect(viewerSrc).toContain("isUploadedKycDoc");
  });

  it("api.getKycDocumentBlob streams raw KYC file bytes with Authorization header and returns blob URL", async () => {
    api.setToken("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJzdGFmZi0xIn0.sig");

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(new Blob(["img-bytes"], { type: "image/jpeg" }), {
        status: 200,
        headers: { "Content-Type": "image/jpeg" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    const createObjSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:kyc-doc-1");
    const revokeObjSpy = vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});

    const res = await api.getKycDocumentBlob("doc-123");
    expect(res.blobUrl).toBe("blob:kyc-doc-1");
    expect(res.contentType).toBe("image/jpeg");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/api/v1/kyc/documents/doc-123/url?stream=1");
    expect((init.headers as Record<string, string>).Authorization).toMatch(/^Bearer /);

    res.cleanup();
    expect(revokeObjSpy).toHaveBeenCalledWith("blob:kyc-doc-1");
    createObjSpy.mockRestore();
    revokeObjSpy.mockRestore();
  });
});
