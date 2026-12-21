import {
  createContext,
  useContext,
  useEffect,
  type ReactNode,
} from "react";

import {
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";

import type {
  SupportHost,
} from "./api/contracts";

import {
  requireService,
} from "./api/production";

const SupportContext =
  createContext<SupportHost | null>(null);

interface Props {
  host: SupportHost;
  children: ReactNode;
}

export function SupportProvider({
  host,
  children,
}: Props) {
  return (
    <SupportContext.Provider value={host}>
      {children}
    </SupportContext.Provider>
  );
}

export function useSupport() {
  const host = useContext(SupportContext);

  if (!host) {
    throw new Error(
      "AI Support Center requires SupportProvider.",
    );
  }

  return host;
}

export function useSupportQuery<T>(
  key: readonly unknown[],
  queryFn: () => Promise<T>,
  enabled = true,
) {
  const host = useSupport();

  return useQuery({
    queryKey: [
      "ai-support",
      host.mode,
      host.user.id,
      ...key,
    ],
    queryFn,
    enabled,
    staleTime: 15_000,
    retry: false,
  });
}

export function useConversations() {
  const host = useSupport();
  const queryClient = useQueryClient();

  const allowed =
    host.can("conversations.view") ||
    host.can("escalations.view");

  const result = useQuery({
    queryKey: [
      "ai-support",
      host.mode,
      host.user.id,
      "conversations",
    ],

    queryFn: () =>
      requireService(
        host.services,
        "listConversations",
      )(),

    enabled:
      allowed &&
      Boolean(host.services.listConversations),

    retry: false,

    refetchInterval: () => {
      if (host.mode === "demo") return false;

      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return false;
      }

      return host.realtime?.connected()
        ? 15_000
        : 2_000;
    },

    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (
      !allowed ||
      !host.realtime ||
      host.mode === "demo" ||
      !host.services.listConversations
    ) {
      return;
    }

    let timeout: ReturnType<typeof setTimeout>;

    const refresh = () => {
      clearTimeout(timeout);

      timeout = setTimeout(() => {
        void queryClient.invalidateQueries({
          queryKey: [
            "ai-support",
            host.mode,
            host.user.id,
            "conversations",
          ],
        });
      }, 100);
    };

    const offMessage = host.realtime.subscribe(
      "chat:message",
      refresh,
    );

    const offNewMessage = host.realtime.subscribe(
      "chat:new_message",
      refresh,
    );

    return () => {
      clearTimeout(timeout);
      offMessage();
      offNewMessage();
    };
  }, [
    allowed,
    host.mode,
    host.realtime,
    host.services,
    host.user.id,
    queryClient,
  ]);

  return result;
}
