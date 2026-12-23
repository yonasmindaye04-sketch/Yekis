import fs from "node:fs";
import path from "node:path";
import React, { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  api,
  type ChatConversation,
  type Contract,
  type Job,
  type Milestone,
} from "../src/api/client";
import { ChatWorkspace } from "../src/ChatWorkspace";
import { MarketplaceShadcnDashboard } from "../src/components/dashboard/MarketplaceShadcnDashboard";
import { ShadcnLayoutProvider } from "../src/components/dashboard/ShadcnLayoutContext";
import { DASHBOARD_EXTRAS_COPY } from "../src/components/dashboard/dashboardExtrasCopy";
import { GuideProvider } from "../src/components/guide/GuideContext";
import { LanguageProvider } from "../src/i18n";
import { ThemeProvider } from "../src/theme/ThemeContext";
import {
  scrollFocusTargetIntoView,
  useFocusTargetScroll,
} from "../src/utils/focusTargetScroll";
import {
  ContractsWorkspace,
  EscrowWorkspace,
  JobsWorkspace,
} from "../src/WorkflowWorkspace";
import { findByText, installMockDom, MockElement } from "./helpers/domHarness";

const originalWindow = globalThis.window;
const originalDocument = (globalThis as Record<string, unknown>).document;
let activeRoot: Root | null = null;

afterEach(async () => {
  if (activeRoot) {
    await act(async () => {
      activeRoot!.unmount();
    });
    activeRoot = null;
  }
  vi.restoreAllMocks();
  if (originalWindow === undefined) {
    // @ts-expect-error restore node global
    delete globalThis.window;
  } else {
    globalThis.window = originalWindow;
  }
  if (originalDocument === undefined) {
    delete (globalThis as Record<string, unknown>).document;
  } else {
    (globalThis as Record<string, unknown>).document = originalDocument;
  }
});

async function flushAsync() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function settlePressPop() {
  // Attention buttons play the 220ms press-pop acknowledgement before running
  // their action. Wait past that beat inside act so the pending timer and state
  // update settle just as they do in the browser.
  await act(async () => {
    await new Promise((r) => setTimeout(r, 240));
  });
}

function makeContract(overrides: Partial<Contract> = {}): Contract {
  return {
    id: "contract-1",
    jobId: "job-1",
    clientId: "client-1",
    freelancerId: "fl-1",
    status: "ACTIVE",
    clientAcceptedAt: null,
    freelancerAcceptedAt: null,
    fullyExecuted: false,
    totalAmountMinor: 500000,
    job: { id: "job-1", title: "Checkout Redesign" },
    freelancer: {
      id: "fl-1",
      email: "selam@example.com",
      displayName: "Selam Tesfaye",
    },
    milestones: [],
    ...overrides,
  } as Contract;
}

function makeMilestone(overrides: Partial<Milestone> = {}): Milestone {
  return {
    id: "ms-1",
    contractId: "contract-1",
    title: "API Integration",
    amountMinor: 500000,
    clientFeeMinor: 0,
    clientTotalChargeMinor: 500000,
    escrowState: "SUBMITTED_FOR_REVIEW",
    dueDate: "2099-12-31T00:00:00.000Z",
    contract: {
      id: "contract-1",
      title: "Checkout Redesign",
      fullyExecuted: true,
      job: { title: "Checkout Redesign" },
    },
    ...overrides,
  } as Milestone;
}

function makeJob(overrides: Partial<Job> = {}): Job {
  return {
    id: "job-1",
    title: "Checkout Redesign",
    category: "WEB_APP_DEVELOPMENT",
    description: "Redesign the checkout flow.",
    budgetMinMinor: 400000,
    budgetMaxMinor: 600000,
    deadline: "2099-12-31T00:00:00.000Z",
    status: "OPEN",
    proposalsCount: 2,
    clientId: "client-1",
    createdAt: "2026-11-28T08:00:00.000Z",
    ...overrides,
  } as Job;
}

function makeConversation(
  overrides: Partial<ChatConversation> = {},
): ChatConversation {
  return {
    id: "conv-1",
    subject: "Checkout Redesign",
    status: "OPEN",
    createdAt: "2026-11-28T08:00:00.000Z",
    updatedAt: "2026-11-28T08:05:00.000Z",
    latestMessage: {
      body: "Hello there",
      createdAt: "2026-11-28T08:05:00.000Z",
      senderId: "fl-1",
    },
    otherParticipant: {
      id: "fl-1",
      email: "selam@example.com",
      role: "FREELANCER",
      displayName: "Selam Tesfaye",
    },
    unread: true,
    ...overrides,
  };
}

function providers(node: React.ReactNode) {
  return (
    <ThemeProvider>
      <LanguageProvider>
        <GuideProvider>
          <ShadcnLayoutProvider>{node}</ShadcnLayoutProvider>
        </GuideProvider>
      </LanguageProvider>
    </ThemeProvider>
  );
}

async function mount(node: React.ReactNode): Promise<{ container: MockElement }> {
  const { container } = installMockDom();
  activeRoot = createRoot(container as unknown as Element);
  await act(async () => {
    activeRoot!.render(providers(node));
  });
  return { container };
}

function findFocused(container: MockElement): MockElement[] {
  return container.querySelectorAll(".sh-focus-target");
}

describe("Home attention destination focus", () => {
  it("awaits the scrollIntoView promise and switches to an instant jump under reduced motion", async () => {
    installMockDom();
    let release!: () => void;
    const scrollMock = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const element = {
      scrollIntoView: scrollMock,
    } as unknown as HTMLElement;

    let settled = false;
    const pending = scrollFocusTargetIntoView(element).then(() => {
      settled = true;
    });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(scrollMock).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
      inline: "nearest",
    });

    release();
    await pending;
    expect(settled).toBe(true);

    (window as unknown as { matchMedia: (query: string) => unknown }).matchMedia = (
      query: string,
    ) => ({
      matches: query.includes("reduce"),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    });

    const instantMock = vi.fn(() => Promise.resolve());
    await scrollFocusTargetIntoView({
      scrollIntoView: instantMock,
    } as unknown as HTMLElement);
    expect(instantMock).toHaveBeenCalledWith({
      behavior: "auto",
      block: "center",
      inline: "nearest",
    });
  });

  it("scrolls a focused item once it is ready and does not re-scroll on unrelated renders", async () => {
    const scrollSpy = vi
      .spyOn(MockElement.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    const { container } = installMockDom();

    function FocusProbe({
      focusId,
      ready,
    }: {
      focusId: string | null;
      ready: boolean;
    }) {
      const ref = useFocusTargetScroll<HTMLDivElement>(focusId, ready);
      return (
        <div
          ref={ref}
          className={focusId ? "sh-focus-target" : undefined}
          data-focus-target={focusId ?? undefined}
        />
      );
    }

    activeRoot = createRoot(container as unknown as Element);
    await act(async () => {
      activeRoot!.render(<FocusProbe focusId="ms-1" ready={false} />);
    });
    expect(scrollSpy).not.toHaveBeenCalled();

    await act(async () => {
      activeRoot!.render(<FocusProbe focusId="ms-1" ready={true} />);
    });
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
      inline: "nearest",
    });

    await act(async () => {
      activeRoot!.render(<FocusProbe focusId="ms-1" ready={true} />);
    });
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      activeRoot!.render(<FocusProbe focusId={null} ready={true} />);
    });
    await act(async () => {
      activeRoot!.render(<FocusProbe focusId="ms-1" ready={true} />);
    });
    expect(scrollSpy).toHaveBeenCalledTimes(2);
  });

  it("routes each Needs your attention action to the exact destination id", async () => {
    const job = makeJob({ id: "job-att-1", proposalsCount: 2 });
    const unsigned = makeContract({
      id: "contract-att-1",
      clientAcceptedAt: null,
      freelancerAcceptedAt: "2026-11-28T08:05:00.000Z",
      job: { id: "job-att-1", title: "Checkout Redesign" },
    });
    const reviewMilestone = makeMilestone({
      id: "ms-att-1",
      contractId: "contract-att-1",
      title: "Delivery review target",
      escrowState: "SUBMITTED_FOR_REVIEW",
      contract: {
        id: "contract-att-1",
        title: "Checkout Redesign",
        fullyExecuted: true,
        job: { title: "Checkout Redesign" },
      },
    });
    const overdueMilestone = makeMilestone({
      id: "ms-overdue-1",
      contractId: "contract-att-1",
      title: "Overdue delivery target",
      escrowState: "ESCROW_HELD",
      dueDate: "2020-01-01T00:00:00.000Z",
      contract: {
        id: "contract-att-1",
        title: "Checkout Redesign",
        fullyExecuted: true,
        job: { title: "Checkout Redesign" },
      },
    });
    const onOpenProposals = vi.fn();
    const onOpenContract = vi.fn();
    const onOpenEscrow = vi.fn();
    const onOpenMessages = vi.fn();
    const onNavigateView = vi.fn();

    const { container } = await mount(
      <MarketplaceShadcnDashboard
        userId="client-1"
        viewerRole="CLIENT"
        canHire={true}
        canWork={false}
        kycStatus="VERIFIED"
        wallet={{ balanceMinor: 0 }}
        jobs={[]}
        myJobs={[job]}
        contracts={[unsigned]}
        milestones={[reviewMilestone, overdueMilestone]}
        topUps={[]}
        unreadMessagesCount={1}
        isRefreshing={false}
        onRefresh={() => {}}
        onNavigateView={onNavigateView}
        onOpenProposals={onOpenProposals}
        onOpenContract={onOpenContract}
        onOpenEscrow={onOpenEscrow}
        onOpenMessages={onOpenMessages}
      />,
    );

    const extra = DASHBOARD_EXTRAS_COPY.en;
    const click = async (label: string) => {
      const button = findByText(container, "button", label);
      expect(button, `missing attention action "${label}"`).toBeDefined();
      await act(async () => {
        button!.click();
      });
      await settlePressPop();
    };

    await click(extra.attentionReviewProposalsAction);
    expect(onOpenProposals).toHaveBeenCalledWith("job-att-1");

    await click(extra.attentionSignContractAction);
    expect(onOpenContract).toHaveBeenCalledWith("contract-att-1");

    await click(extra.attentionReviewAction);
    expect(onOpenEscrow).toHaveBeenCalledWith("ms-att-1");

    await click(extra.attentionInspectAction);
    expect(onOpenEscrow).toHaveBeenLastCalledWith("ms-overdue-1");

    await click(extra.attentionOpenMessagesAction);
    expect(onOpenMessages).toHaveBeenCalledTimes(1);
    expect(onNavigateView).not.toHaveBeenCalled();
  });

  it("routes a freelancer's Submit delivery attention item to its milestone row", async () => {
    const deliverMilestone = makeMilestone({
      id: "ms-deliver-1",
      title: "Submit work target",
      escrowState: "WORK_IN_PROGRESS",
    });
    const onOpenEscrow = vi.fn();

    const { container } = await mount(
      <MarketplaceShadcnDashboard
        userId="freelancer-1"
        viewerRole="FREELANCER"
        canHire={false}
        canWork={true}
        kycStatus="VERIFIED"
        wallet={{ balanceMinor: 0 }}
        jobs={[]}
        myJobs={[]}
        contracts={[makeContract()]}
        milestones={[deliverMilestone]}
        topUps={[]}
        unreadMessagesCount={0}
        isRefreshing={false}
        onRefresh={() => {}}
        onNavigateView={() => {}}
        onOpenEscrow={onOpenEscrow}
      />,
    );

    const button = findByText(
      container,
      "button",
      DASHBOARD_EXTRAS_COPY.en.attentionDeliverAction,
    );
    expect(button).toBeDefined();
    await act(async () => {
      button!.click();
    });
    await settlePressPop();
    expect(onOpenEscrow).toHaveBeenCalledWith("ms-deliver-1");
  });

  it("highlights and scrolls to the exact contract card without the old green inline style", async () => {
    const scrollSpy = vi
      .spyOn(MockElement.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    const contracts = [
      makeContract({
        id: "contract-1",
        job: { id: "job-1", title: "First contract" },
      }),
      makeContract({
        id: "contract-2",
        job: { id: "job-2", title: "Second contract" },
        clientAcceptedAt: null,
      }),
    ];
    vi.spyOn(api, "getContracts").mockResolvedValue(contracts);

    const { container } = await mount(
      <ContractsWorkspace
        userId="client-1"
        onChanged={async () => {}}
        focusContractId="contract-2"
      />,
    );
    await flushAsync();

    const focused = findFocused(container);
    expect(focused).toHaveLength(1);
    expect(focused[0].classList.contains("sh-card")).toBe(true);
    expect(focused[0].getAttribute("data-focus-target")).toBe("contract-2");
    expect(focused[0].textContent).toContain("Second contract");
    expect(focused[0].style.borderColor).toBeUndefined();
    expect(scrollSpy).toHaveBeenCalledTimes(1);
    expect(scrollSpy).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "center",
      inline: "nearest",
    });
  });

  it("highlights and scrolls to the exact escrow milestone row", async () => {
    const scrollSpy = vi
      .spyOn(MockElement.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    const first = makeMilestone({
      id: "ms-1",
      title: "First milestone",
      contractId: "contract-1",
    });
    const target = makeMilestone({
      id: "ms-2",
      title: "Second milestone target",
      contractId: "contract-1",
    });
    const contract = makeContract({
      id: "contract-1",
      fullyExecuted: true,
      milestones: [first, target],
    });
    vi.spyOn(api, "getContracts").mockResolvedValue([contract]);

    const { container } = await mount(
      <EscrowWorkspace
        userId="client-1"
        onChanged={async () => {}}
        focusContractId="contract-1"
        focusMilestoneId="ms-2"
      />,
    );
    await flushAsync();

    const focused = findFocused(container);
    expect(focused).toHaveLength(1);
    expect(focused[0].classList.contains("milestone-row")).toBe(true);
    expect(focused[0].getAttribute("data-focus-target")).toBe("ms-2");
    expect(focused[0].textContent).toContain("Second milestone target");
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it("highlights and scrolls to the hiring brief card on the Proposals pipeline", async () => {
    const scrollSpy = vi
      .spyOn(MockElement.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    const jobs = [
      makeJob({ id: "job-1", title: "First brief", proposalsCount: 1 }),
      makeJob({ id: "job-2", title: "Second brief target", proposalsCount: 3 }),
    ];
    vi.spyOn(api, "getMyJobs").mockResolvedValue(jobs);
    vi.spyOn(api, "getJobProposals").mockResolvedValue([]);

    const { container } = await mount(
      <JobsWorkspace
        role="CLIENT"
        openJobs={[]}
        onChanged={async () => {}}
        section="proposals"
        focusJobId="job-2"
      />,
    );
    await flushAsync();

    const focused = findFocused(container);
    expect(focused).toHaveLength(1);
    expect(focused[0].getAttribute("data-focus-target")).toBe("job-2");
    expect(focused[0].textContent).toContain("Second brief target");
    expect(scrollSpy).toHaveBeenCalledTimes(1);
  });

  it("highlights and scrolls to the unread chat thread, then clears the highlight on selection", async () => {
    const scrollSpy = vi
      .spyOn(MockElement.prototype, "scrollIntoView")
      .mockImplementation(() => undefined);
    const conversations = [
      makeConversation({ id: "conv-1", unread: false }),
      makeConversation({
        id: "conv-2",
        subject: "Unread target thread",
        unread: true,
        otherParticipant: {
          id: "fl-2",
          email: "dawit@example.com",
          role: "FREELANCER",
          displayName: "Dawit Abebe",
        },
      }),
    ];
    vi.spyOn(api, "getChatConversations").mockResolvedValue(conversations);
    vi.spyOn(api, "getContracts").mockResolvedValue([]);
    vi.spyOn(api, "listMyGigs").mockResolvedValue([]);
    vi.spyOn(api, "getChatMessages").mockResolvedValue([]);
    vi.spyOn(api, "markChatRead").mockResolvedValue(undefined as never);
    vi.spyOn(api, "getSmartReplies").mockResolvedValue({
      suggestions: [],
      items: [],
      context: null,
      agentNote: "",
    } as never);

    const { container } = await mount(
      <ChatWorkspace
        userId="client-1"
        role="CLIENT"
        initialConversationId="conv-2"
      />,
    );
    await flushAsync();
    await flushAsync();

    const focused = findFocused(container);
    expect(focused).toHaveLength(1);
    expect(focused[0].classList.contains("chat-thread-item")).toBe(true);
    expect(focused[0].getAttribute("data-focus-target")).toBe("conv-2");
    expect(focused[0].textContent).toContain("Dawit Abebe");
    expect(scrollSpy).toHaveBeenCalledTimes(1);

    const threads = container.querySelectorAll(".chat-thread-item");
    expect(threads.length).toBeGreaterThanOrEqual(2);
    await act(async () => {
      threads[0].click();
    });
    expect(findFocused(container)).toHaveLength(0);
  });

  it("defines lemon focus tokens, reduced-motion gated animation and no status pills", () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, "../src/styles/shadcn-dashboard.css"),
      "utf8",
    );
    expect(css).toContain("--sh-focus-lemon: #d8f36b;");
    expect(css).toContain("--sh-focus-target-bg: color-mix(");
    expect(css).toContain(":root .sh-focus-target[data-focus-target]");
    expect(css).toContain(':root[data-theme="dark"] .sh-focus-target[data-focus-target]');
    expect(css).toContain("@media (prefers-reduced-motion: no-preference)");
    expect(css).toContain("prefers-reduced-motion: reduce");
    expect(css).not.toContain("status-pill");
  });
});
