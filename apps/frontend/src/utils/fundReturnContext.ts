export interface FundReturnContext {
  returnView: "contracts" | "home";
  contractsTab?: "payments";
  contractId?: string;
  milestoneId: string;
  milestoneTitle: string;
  requiredMinor: number;
  shortfallMinor: number;
  createdAt: number;
}

const FUND_RETURN_STORAGE_KEY = "yekis_fund_return_context";
const FUND_RETURN_TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export function saveFundReturnContext(
  ctx: Omit<FundReturnContext, "createdAt">,
): void {
  try {
    const payload: FundReturnContext = {
      ...ctx,
      createdAt: Date.now(),
    };
    window.sessionStorage.setItem(
      FUND_RETURN_STORAGE_KEY,
      JSON.stringify(payload),
    );
  } catch {
    // sessionStorage unavailable (e.g. restricted webview)
  }
}

export function loadFundReturnContext(): FundReturnContext | null {
  try {
    const raw = window.sessionStorage.getItem(FUND_RETURN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<FundReturnContext>;
    if (
      !parsed ||
      typeof parsed.milestoneId !== "string" ||
      typeof parsed.requiredMinor !== "number" ||
      typeof parsed.createdAt !== "number" ||
      Date.now() - parsed.createdAt > FUND_RETURN_TTL_MS
    ) {
      window.sessionStorage.removeItem(FUND_RETURN_STORAGE_KEY);
      return null;
    }
    return parsed as FundReturnContext;
  } catch {
    return null;
  }
}

export function clearFundReturnContext(): void {
  try {
    window.sessionStorage.removeItem(FUND_RETURN_STORAGE_KEY);
  } catch {
    // ignore
  }
}
