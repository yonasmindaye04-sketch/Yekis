// === IMPORTS ===
import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Bot,
  Briefcase,
  CheckCheck,
  CornerDownLeft,
  FileText,
  Loader2,
  Paperclip,
  PenLine,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import { YekisAvatar } from "./components/YekisAvatar";
import { SecureAttachment } from "./components/SecureAttachment";
import { AutoResizeTextarea } from "./components/AutoResizeTextarea";
import { getAttachmentLabel, isImageAttachment } from "./components/attachmentMeta";
import {
  api,
  type ChatConversation,
  type ChatMessage,
  type Contract,
  type ConversationSummaryResponse,
  type DealTermsResponse,
  type Gig,
  type MeResponse,
  type YekisBotContextBadge,
  type YekisBotTone,
  type SmartReplyItem,
} from "./api/client";
import { realtimeSocket } from "./api/socket";
import { playSound } from "./lib/soundEffects";
import { claimNotificationSound } from "./lib/notificationSoundLedger";
import { useI18n } from "./i18n";
import { CHAT_WORKSPACE_COPY } from "./chatWorkspaceCopy";
import { useFocusTargetScroll } from "./utils/focusTargetScroll";
import "./ChatWorkspace.css";
import { TbFileAlert } from "react-icons/tb";
import { Alert, AlertTitle, AlertDescription } from "@/components/base-ui/alert";
import { Avatar, AvatarFallback } from "@/components/base-ui/avatar";

// === ANTI-CIRCUMVENTION PATTERNS ===
const CIRCUMVENTION_REGEXES = [
  /(?:\+?251[\s-]?)?0?9\d{2}[\s-]?\d{3}[\s-]?\d{3}\b/,
  /\b\d{10,}\b/,
  /(?:@|t\.me\/)[\w_]{4,}/i,
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/,
  /\b(telegram|whatsapp|phone number|call me|dm me on|direct pay|wire me|pay off[- ]platform|cbe transfer directly)\b/i,
];

interface ChatWorkspaceProps {
  userId?: string;
  user?: MeResponse;
  role?: "CLIENT" | "FREELANCER";
  onNavigateToContracts?: () => void;
  initialConversationId?: string | null;
}

export function ChatWorkspace({
  userId,
  user,
  role = "CLIENT",
  onNavigateToContracts,
  initialConversationId,
}: ChatWorkspaceProps) {
  const { language } = useI18n();
  const copy = CHAT_WORKSPACE_COPY[language] ?? CHAT_WORKSPACE_COPY.en;
  const currentUserId = userId || user?.id || "";

  // Conversation & message state
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(initialConversationId || null);
  const [highlightedConversationId, setHighlightedConversationId] = useState<string | null>(
    initialConversationId || null,
  );
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");

  // Filters & Search
  const [activeFilter, setActiveFilter] = useState<"ALL" | "DIRECT" | "SUPPORT">("ALL");
  const [searchQuery, setSearchQuery] = useState("");

  // Real-time socket states
  const [isConnected, setIsConnected] = useState(realtimeSocket.isConnected);
  const [isRemoteTyping, setIsRemoteTyping] = useState(false);
  const typingTimerRef = useRef<number | null>(null);

  // YekisBot AI Co-Pilot state
  const [smartReplyItems, setSmartReplyItems] = useState<SmartReplyItem[]>([]);
  const [yekisBotContext, setYekisBotContext] = useState<YekisBotContextBadge | null>(null);
  const [yekisBotNote, setYekisBotNote] = useState<string>("");
  const [yekisBotTone, setYekisBotTone] = useState<YekisBotTone>("PROFESSIONAL");
  const [customPrompt, setCustomPrompt] = useState("");
  const [showCustomPromptInput, setShowCustomPromptInput] = useState(false);
  const [platformContracts, setPlatformContracts] = useState<Contract[]>([]);
  const [platformGigs, setPlatformGigs] = useState<Gig[]>([]);
  const [isLoadingReplies, setIsLoadingReplies] = useState(false);
  const [summaryData, setSummaryData] = useState<ConversationSummaryResponse | null>(null);
  const [isLoadingSummary, setIsLoadingSummary] = useState(false);
  const [showSummaryModal, setShowSummaryModal] = useState(false);
  const [dealData, setDealData] = useState<DealTermsResponse | null>(null);
  const [isLoadingDeal, setIsLoadingDeal] = useState(false);
  const [showDealModal, setShowDealModal] = useState(false);

  // New Chat Modal state
  const [showNewChatModal, setShowNewChatModal] = useState(false);
  const [newChatType, setNewChatType] = useState<"DIRECT" | "SUPPORT">("DIRECT");
  const [newChatRecipientId, setNewChatRecipientId] = useState("");
  const [newChatSubject, setNewChatSubject] = useState("");
  const [isCreatingChat, setIsCreatingChat] = useState(false);

  // Mobile layout navigation
  const [showMobileChatView, setShowMobileChatView] = useState(false);

  // Attachment draft
  const [attachmentUrl, setAttachmentUrl] = useState<string | null>(null);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [isUploadingAttachment, setIsUploadingAttachment] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const messagesContainerRef = useRef<HTMLDivElement>(null);
  const composerTextareaRef = useRef<HTMLTextAreaElement>(null);
  const yekisBotMenuRef = useRef<HTMLDivElement>(null);
  const typingDispatchTimeout = useRef<number | null>(null);

  // Close YekisBot popover on outside click
  useEffect(() => {
    if (!showCustomPromptInput) return;
    const handleClickOutside = (ev: MouseEvent) => {
      if (yekisBotMenuRef.current && !yekisBotMenuRef.current.contains(ev.target as Node)) {
        setShowCustomPromptInput(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showCustomPromptInput]);

  // --- Realtime socket status listener ---
  useEffect(() => {
    realtimeSocket.connect();
    const unsubStatus = realtimeSocket.onStatusChange((status) => {
      setIsConnected(status);
    });
    return () => unsubStatus();
  }, []);

  // --- Load all conversations on mount ---
  const loadConversations = async () => {
    try {
      const convList = await api.getChatConversations();
      setConversations(convList);
      if (initialConversationId && convList.some((c) => c.id === initialConversationId)) {
        setActiveConversationId(initialConversationId);
      } else if (convList.length > 0 && !activeConversationId) {
        setActiveConversationId(convList[0].id);
      }
    } catch (err) {
      console.error("Failed to load conversations:", err);
    }
  };

  useEffect(() => {
    void loadConversations();
    void api
      .getContracts()
      .then((res) => setPlatformContracts(Array.isArray(res) ? res : []))
      .catch(() => {});
    void api
      .listMyGigs()
      .then((res) => setPlatformGigs(Array.isArray(res) ? res : []))
      .catch(() => {
        void api
          .searchGigs({ pageSize: 4 })
          .then((res) => setPlatformGigs(Array.isArray(res?.items) ? res.items : []))
          .catch(() => {});
      });
  }, []);

  useEffect(() => {
    if (initialConversationId) {
      setActiveConversationId(initialConversationId);
      setHighlightedConversationId(initialConversationId);
      setActiveFilter("ALL");
      setSearchQuery("");
      setShowMobileChatView(true);
    }
  }, [initialConversationId]);

  // A short visible-tab fallback keeps messages fresh while a WebSocket is
  // reconnecting or a proxy does not support upgrades.
  useEffect(() => {
    if (isConnected) return;
    const refresh = () => {
      if (document.visibilityState !== "visible") return;
      void api.getChatConversations().then(setConversations).catch(() => {});
      if (activeConversationId) {
        void api.getChatMessages(activeConversationId).then(setMessages).catch(() => {});
      }
    };
    const timer = window.setInterval(refresh, 2000);
    return () => window.clearInterval(timer);
  }, [isConnected, activeConversationId]);

  // --- Global incoming message listener ---
  useEffect(() => {
    const unsubGlobal = realtimeSocket.on<{
      conversationId: string;
      id: string;
      attachmentUrl?: string | null;
      body: string;
      senderId: string;
    }>("chat:new_message", (data) => {
      setConversations((prev) =>
        prev.map((c) => {
          if (c.id === data.conversationId) {
            return {
              ...c,
              unread: c.id !== activeConversationId,
              latestMessage: {
                body: data.body,
                createdAt: new Date().toISOString(),
                senderId: data.senderId,
              },
            };
          }
          return c;
        })
      );
      // The active-thread listener plays the chime when that conversation is
      // open. Everywhere else (another thread, or the chat tab hidden behind
      // the workspace) this global event is the only one that arrives, so it
      // owns the sound instead of staying silent until the next poll.
      if (
        data.senderId !== currentUserId &&
        data.conversationId !== activeConversationId
      ) {
        if (claimNotificationSound(`msg:${data.id}`)) {
          playSound("messageReceived");
        }
      }
    });

    return () => unsubGlobal();
  }, [activeConversationId, currentUserId]);

  // Profile edits and avatar uploads arrive as a server-side fan-out to every
  // member who shares a conversation with the editor. Patch the cached peer
  // row in place so a new photo appears in the thread list and header without
  // a reload (the old behaviour was the complaint that started this fix).
  useEffect(() => {
    const off = realtimeSocket.on<{
      userId: string;
      displayName?: string | null;
      fullName?: string | null;
      avatarUrl?: string | null;
    }>("profile:updated", (data) => {
      setConversations((prev) =>
        prev.map((c) =>
          c.otherParticipant?.id === data.userId
            ? {
                ...c,
                otherParticipant: {
                  ...c.otherParticipant,
                  displayName: data.displayName ?? c.otherParticipant.displayName,
                  avatarUrl: data.avatarUrl ?? null,
                },
              }
            : c,
        ),
      );
      setMessages((prev) =>
        prev.map((m) =>
          m.senderId === data.userId
            ? {
                ...m,
                sender: {
                  ...m.sender,
                  displayName: data.displayName ?? m.sender.displayName,
                  avatarUrl: data.avatarUrl ?? null,
                },
              }
            : m,
        ),
      );
    });
    return off;
  }, []);

  // --- Active conversation handling & socket subscription ---
  useEffect(() => {
    if (!activeConversationId) return;

    const channel = `conversation:${activeConversationId}`;
    realtimeSocket.subscribe(channel);
    realtimeSocket.sendRead(activeConversationId);
    void api.markChatRead(activeConversationId).catch(() => {});

    // Mark current thread as read in local state
    setConversations((prev) =>
      prev.map((c) => (c.id === activeConversationId ? { ...c, unread: false } : c))
    );

    // Fetch messages & initial YekisBot suggestions grounded in thread history
    const fetchThread = async () => {
      try {
        const msgs = await api.getChatMessages(activeConversationId);
        setMessages(msgs);
        void fetchSmartReplies(activeConversationId, { threadMessages: msgs });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Failed to load messages");
        void fetchSmartReplies(activeConversationId);
      }
    };
    void fetchThread();

    // Subscribe to live messages on this specific conversation
    const unsubMessage = realtimeSocket.on<ChatMessage>("chat:message", (msg) => {
      if (msg.conversationId === activeConversationId) {
        setMessages((prev) => {
          if (prev.some((m) => m.id === msg.id)) return prev;
          if (
            msg.senderId !== currentUserId &&
            claimNotificationSound(`msg:${msg.id}`)
          ) {
            playSound("messageReceived");
          }
          return [...prev, msg];
        });
        if (msg.senderId !== currentUserId) {
          fetchSmartReplies(activeConversationId);
        }
      }
    });

    // Subscribe to typing indicators
    const unsubTyping = realtimeSocket.on<{
      userId: string;
      conversationId: string;
      isTyping: boolean;
    }>("chat:typing", (payload) => {
      if (
        payload.conversationId === activeConversationId &&
        payload.userId !== currentUserId
      ) {
        setIsRemoteTyping(payload.isTyping);
        if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
        if (payload.isTyping) {
          typingTimerRef.current = window.setTimeout(() => {
            setIsRemoteTyping(false);
          }, 3500);
        }
      }
    });

    return () => {
      realtimeSocket.unsubscribe(channel);
      unsubMessage();
      unsubTyping();
      if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    };
  }, [activeConversationId, currentUserId]);

  // Scroll to bottom when messages update (strictly vertical, preventing horizontal scroll displacement)
  useEffect(() => {
    if (messagesContainerRef.current) {
      messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
    }
  }, [messages.length, isRemoteTyping]);

  // --- Fetch YekisBot Smart Replies ---
  const fetchSmartReplies = async (
    convId: string,
    overrideOptions?: {
      tone?: YekisBotTone;
      customPrompt?: string;
      currentDraft?: string;
      threadMessages?: ChatMessage[];
    },
  ) => {
    setIsLoadingReplies(true);
    try {
      const targetTone = overrideOptions?.tone ?? yekisBotTone;
      const targetPrompt = overrideOptions?.customPrompt ?? customPrompt;
      const targetDraft = overrideOptions?.currentDraft ?? draft;
      const threadMsgs = overrideOptions?.threadMessages ?? messages;
      const convObj = conversations.find((c) => c.id === convId);

      const res = await api.getSmartReplies(convId, {
        tone: targetTone,
        customPrompt: targetPrompt.trim() || undefined,
        currentDraft: targetDraft.trim() || undefined,
        activeRole: role,
        subject: convObj?.subject,
        messages: threadMsgs.slice(-8).map((m) => ({
          senderId: m.senderId,
          senderName: m.sender.displayName || m.sender.email || "Participant",
          senderRole: m.sender.role,
          body: m.body,
          createdAt: m.createdAt,
        })),
        contracts: platformContracts.slice(0, 4).map((c) => ({
          id: c.id,
          title: c.job?.title || "Escrow Contract",
          status: c.status,
          milestones: (c.milestones || []).map((ms) => ({
            id: ms.id,
            title: ms.title,
            amountMinor: ms.amountMinor,
            escrowState: ms.escrowState,
            dueDate: ms.dueDate,
          })),
        })),
        gigs: platformGigs.slice(0, 4).map((g) => ({
          id: g.id,
          title: g.title,
          category: g.category,
          status: g.status,
        })),
      });

      const suggestions = res.suggestions || [];

      if (res.items && res.items.length > 0) {
        setSmartReplyItems(res.items);
      } else {
        setSmartReplyItems(
          suggestions.map((text, idx) => ({
            id: `reply-${idx}`,
            label:
              idx === 0
                ? copy.recommendedReplyLabel
                : idx === 1
                  ? copy.alternativeReplyLabel
                  : copy.followUpReplyLabel,
            text,
          })),
        );
      }

      setYekisBotContext(res.context || null);
      setYekisBotNote(res.agentNote || "");
    } catch {
      setSmartReplyItems([]);
    } finally {
      setIsLoadingReplies(false);
    }
  };

  const handleInsertReplyIntoComposer = (text: string) => {
    setDraft(text);
    window.requestAnimationFrame(() => {
      const el = composerTextareaRef.current;
      if (el) {
        el.focus();
        const len = text.length;
        el.setSelectionRange(len, len);
      }
    });
  };

  const handleToneChange = (newTone: YekisBotTone) => {
    setYekisBotTone(newTone);
    if (activeConversationId) {
      void fetchSmartReplies(activeConversationId, { tone: newTone });
    }
  };

  const handleApplyCustomPrompt = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!activeConversationId) return;
    setShowCustomPromptInput(false);
    void fetchSmartReplies(activeConversationId, {
      tone: yekisBotTone,
      customPrompt,
      currentDraft: draft,
    });
  };

  // --- YekisBot Summarize Thread ---
  const handleSummarize = async () => {
    if (!activeConversationId) return;
    setIsLoadingSummary(true);
    setShowSummaryModal(true);
    try {
      const summary = await api.summarizeChat(activeConversationId);
      setSummaryData(summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.failedSummarize);
    } finally {
      setIsLoadingSummary(false);
    }
  };

  // --- YekisBot Extract Deal Terms ---
  const handleExtractDeal = async () => {
    if (!activeConversationId) return;
    setIsLoadingDeal(true);
    setShowDealModal(true);
    try {
      const deal = await api.extractDealTerms(activeConversationId);
      setDealData(deal);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.failedExtractDeal);
    } finally {
      setIsLoadingDeal(false);
    }
  };

  // --- Anti-circumvention detection ---
  const circumventionAlert = useMemo(() => {
    if (!draft.trim()) return null;
    for (const rx of CIRCUMVENTION_REGEXES) {
      if (rx.test(draft)) {
        return copy.circumventionNotice;
      }
    }
    return null;
  }, [copy.circumventionNotice, draft]);

  // --- Handle user typing event ---
  const handleDraftChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setDraft(val);

    if (activeConversationId) {
      if (!typingDispatchTimeout.current) {
        realtimeSocket.sendTyping(activeConversationId, true);
      } else {
        clearTimeout(typingDispatchTimeout.current);
      }
      typingDispatchTimeout.current = window.setTimeout(() => {
        if (activeConversationId) {
          realtimeSocket.sendTyping(activeConversationId, false);
        }
        typingDispatchTimeout.current = null;
      }, 2000);
    }
  };

  // --- Send message ---
  const handleSendMessage = async (customText?: string) => {
    const rawText = (customText ?? draft).trim();
    if ((!rawText && !attachedFile && !attachmentUrl) || !activeConversationId || isSending) return;

    setIsSending(true);
    setError("");

    try {
      if (activeConversationId) {
        realtimeSocket.sendTyping(activeConversationId, false);
      }

      let finalAttachmentUrl = attachmentUrl;
      const fileToUpload = attachedFile;

      if (fileToUpload) {
        try {
          setIsUploadingAttachment(true);
          const uploadRes = await api.uploadChatAttachment(fileToUpload);
          finalAttachmentUrl = uploadRes.url;
        } catch (uploadErr) {
          console.warn("Upload failed, falling back to data URL", uploadErr);
        } finally {
          setIsUploadingAttachment(false);
        }
      }

      const textToSend = rawText || (fileToUpload ? fileToUpload.name : copy.attachmentFallback);

      const newMsg = await api.sendChatMessage(
        activeConversationId,
        textToSend,
        finalAttachmentUrl || undefined
      );
      playSound("messageSent");

      const nextMessages = messages.some((message) => message.id === newMsg.id)
        ? messages
        : [...messages, newMsg];
      setMessages(nextMessages);
      if (!customText || draft.trim() === customText.trim()) {
        setDraft("");
      }
      setAttachmentUrl(null);
      setAttachedFile(null);
      setAttachmentName(null);
      void fetchSmartReplies(activeConversationId, {
        threadMessages: nextMessages,
        currentDraft: "",
      });

      // Update conversations list with latest message
      setConversations((prev) =>
        prev.map((c) =>
          c.id === activeConversationId
            ? {
                ...c,
                latestMessage: {
                  body: newMsg.body,
                  createdAt: newMsg.createdAt,
                  senderId: newMsg.senderId,
                },
              }
            : c
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.failedSendMessage);
    } finally {
      setIsSending(false);
      setIsUploadingAttachment(false);
    }
  };

  // --- Create New Conversation ---
  const handleCreateNewChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newChatSubject.trim()) return;

    setIsCreatingChat(true);
    setError("");
    try {
      let createdId = "";
      if (newChatType === "DIRECT") {
        if (!newChatRecipientId.trim()) {
          setError(copy.recipientRequiredError);
          setIsCreatingChat(false);
          return;
        }
        const directConv = await api.createDirectConversation(
          newChatRecipientId.trim(),
          newChatSubject.trim()
        );
        createdId = directConv.id;
      } else {
// Uses the support endpoint so the backend notifies the support desk and
    // assigns an agent right away.
        const supportConv = await api.createSupportConversation(newChatSubject.trim());
        createdId = supportConv.id;
      }

      await loadConversations();
      setActiveConversationId(createdId);
      setShowNewChatModal(false);
      setNewChatSubject("");
      setNewChatRecipientId("");
      setShowMobileChatView(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.failedCreateConversation);
    } finally {
      setIsCreatingChat(false);
    }
  };

  // --- Active conversation details ---
  const activeConversation = useMemo(() => {
    return conversations.find((c) => c.id === activeConversationId) || null;
  }, [conversations, activeConversationId]);

  // Filtered conversations
  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      if (activeFilter === "DIRECT" && c.isSupport) return false;
      if (activeFilter === "SUPPORT" && !c.isSupport) return false;

      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase();
      const subjectMatch = c.subject?.toLowerCase().includes(q);
      const participantMatch =
        c.otherParticipant?.displayName?.toLowerCase().includes(q) ||
        c.otherParticipant?.email?.toLowerCase().includes(q);
      const lastMsgMatch = c.latestMessage?.body?.toLowerCase().includes(q);

      return subjectMatch || participantMatch || lastMsgMatch;
    });
  }, [conversations, activeFilter, searchQuery]);

  const focusedConversationReady = Boolean(
    highlightedConversationId &&
      filteredConversations.some((c) => c.id === highlightedConversationId),
  );
  const focusConversationRef = useFocusTargetScroll<HTMLDivElement>(
    highlightedConversationId,
    focusedConversationReady,
  );

  return (
    <div className="chat-workspace">
      {/* ── LEFT SIDEBAR: THREADS LIST ── */}
      <aside
        data-tour="chat-sidebar"
        className={`chat-sidebar ${
          showMobileChatView ? "chat-sidebar-hidden-mobile" : ""
        }`}
      >
        <div className="chat-sidebar-header">
          <div className="chat-sidebar-title-row">
            <div>
              <h2>{copy.messagesHeading}</h2>
              <span className="chat-sidebar-subtitle">
                {role === "FREELANCER"
                  ? copy.subtitleFreelancer
                  : copy.subtitleClient}
              </span>
            </div>
            <button
              className="chat-btn-new"
              onClick={() => setShowNewChatModal(true)}
              title={copy.newChatBtnTitle}
            >
              <Plus size={16} />
              <span>{copy.newChatBtn}</span>
            </button>
          </div>

          <div className="chat-search-box">
            <Search size={15} className="chat-search-icon" />
            <input
              type="text"
              placeholder={copy.searchPlaceholder}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery && (
              <button
                className="chat-search-clear"
                onClick={() => setSearchQuery("")}
              >
                <X size={14} />
              </button>
            )}
          </div>

          <div className="chat-filter-tabs" data-tour="chat-filter-tabs">
            <button
              className={`filter-tab ${activeFilter === "ALL" ? "active" : ""}`}
              onClick={() => setActiveFilter("ALL")}
            >
              {copy.filterAll}
            </button>
            <button
              className={`filter-tab ${activeFilter === "DIRECT" ? "active" : ""}`}
              onClick={() => setActiveFilter("DIRECT")}
            >
              {copy.filterDirect}
            </button>
            <button
              className={`filter-tab ${activeFilter === "SUPPORT" ? "active" : ""}`}
              onClick={() => setActiveFilter("SUPPORT")}
            >
              {copy.filterSupport}
            </button>
          </div>
        </div>

        <div className="chat-conversations-list">
          {filteredConversations.length === 0 ? (
            <div className="chat-empty-threads">
              <p>
                {activeFilter === "SUPPORT"
                  ? copy.emptySupport
                  : role === "FREELANCER"
                  ? copy.emptyFreelancer
                  : copy.emptyDefault}
              </p>
              <button
                className="chat-empty-cta"
                onClick={() => {
                  setNewChatType(activeFilter === "SUPPORT" ? "SUPPORT" : "DIRECT");
                  setShowNewChatModal(true);
                }}
              >
                {activeFilter === "SUPPORT"
                  ? copy.ctaSupport
                  : role === "CLIENT"
                  ? copy.ctaClient
                  : copy.ctaDefault}
              </button>
            </div>
          ) : (
            filteredConversations.map((c) => {
              const isActive = c.id === activeConversationId;
              const isSupport = c.isSupport;
              const title = isSupport
                ? copy.yekisSupportName
                : c.otherParticipant?.displayName ||
                  c.otherParticipant?.email?.split("@")[0] ||
                  c.subject;
              const avatarLetter = isSupport
                ? "Y"
                : (title[0] || "U").toUpperCase();
              const rawRole = c.otherParticipant?.role || "CLIENT";
              const roleBadge = isSupport
                ? copy.supportBadge
                : copy.roles[rawRole] ?? rawRole;
              const roleBadgeClass = isSupport
                ? "support"
                : rawRole.toLowerCase();
              const isHighlighted = c.id === highlightedConversationId;

              return (
                <div
                  key={c.id}
                  className={`chat-thread-item ${isActive ? "active" : ""} ${
                    c.unread ? "unread" : ""
                  }${isHighlighted ? " sh-focus-target" : ""}`}
                  data-focus-target={isHighlighted ? c.id : undefined}
                  ref={isHighlighted ? focusConversationRef : undefined}
                  onClick={() => {
                    setActiveConversationId(c.id);
                    setShowMobileChatView(true);
                    if (highlightedConversationId) {
                      setHighlightedConversationId(null);
                    }
                  }}
                >
                  {isSupport ? (
                    <div className="thread-avatar support-avatar">
                      {avatarLetter}
                    </div>
                  ) : (
                    <YekisAvatar
                      userId={c.otherParticipant?.id || c.id}
                      displayName={title}
                      avatarUrl={c.otherParticipant?.avatarUrl}
                      size={40}
                      animate="hover"
                      className="thread-avatar"
                    />
                  )}

                  <div className="thread-content">
                    <div className="thread-title-row">
                      <strong className="thread-name">{title}</strong>
                      <span className={`thread-role-badge ${roleBadgeClass}`}>{roleBadge}</span>
                      {c.latestMessage && (
                        <span className="thread-time">
                          {new Date(c.latestMessage.createdAt).toLocaleTimeString(
                            [],
                            { hour: "2-digit", minute: "2-digit" }
                          )}
                        </span>
                      )}
                    </div>
                    <div className="thread-preview-row">
                      <p className="thread-snippet">
                        {c.latestMessage ? c.latestMessage.body : c.subject}
                      </p>
                      {c.unread && <span className="thread-unread-badge" />}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>


      </aside>

      {/* ── RIGHT MAIN: ACTIVE CONVERSATION ── */}
      <main
        data-tour="chat-main-pane"
        className={`chat-window ${
          !showMobileChatView ? "chat-window-hidden-mobile" : ""
        }`}
      >
        {activeConversation ? (
          <>
            {/* Window Header */}
            <header className="chat-window-header">
              <button
                className="chat-mobile-back"
                onClick={() => setShowMobileChatView(false)}
                title={copy.backToConversationsTitle}
              >
                <ArrowLeft size={18} />
              </button>

              {activeConversation.isSupport ? (
                <div className="chat-header-avatar">Y</div>
              ) : (
                <YekisAvatar
                  userId={activeConversation.otherParticipant?.id}
                  displayName={activeConversation.otherParticipant?.displayName}
                  email={activeConversation.otherParticipant?.email}
                  avatarUrl={activeConversation.otherParticipant?.avatarUrl}
                  size={40}
                  animate="hover"
                  className="chat-header-avatar"
                />
              )}

              <div className="chat-header-meta">
                <h3>
                  {activeConversation.isSupport
                    ? copy.yekisSupportName
                    : activeConversation.otherParticipant?.displayName ||
                      activeConversation.otherParticipant?.email ||
                      activeConversation.subject}
                </h3>
                <div className="chat-header-sub">
                  {isRemoteTyping ? (
                    <span className="typing-indicator-text">
                      {copy.typingWord}<span className="typing-dot">.</span>
                      <span className="typing-dot">.</span>
                      <span className="typing-dot">.</span>
                    </span>
                  ) : (
<span>
                      {activeConversation.isSupport
                        ? copy.officialSupportSub
                        : `${
                            copy.roles[activeConversation.otherParticipant?.role || "CLIENT"] ??
                            activeConversation.otherParticipant?.role ??
                            "CLIENT"
                          } · ${copy.onlineSuffix}`}
                    </span>
                  )}
                </div>
              </div>

              {/* Header YekisBot Co-Pilot Actions */}
              <div className="chat-header-actions">
                <button
                  className="chat-copilot-btn"
                  onClick={handleSummarize}
                  title={copy.summarizeTitle}
                  aria-label={copy.summarizeTitle}
                >
                  <Bot size={15} />
                  <span className="chat-copilot-btn-label">{copy.threadSummaryBtn}</span>
                </button>

                {!activeConversation.isSupport && (
                  <button
                    className="chat-copilot-btn deal-btn"
                    onClick={handleExtractDeal}
                    title={
                      role === "CLIENT"
                        ? copy.extractDealClientTitle
                        : copy.extractDealDefaultTitle
                    }
                    aria-label={
                      role === "CLIENT"
                        ? copy.extractDealClientTitle
                        : copy.extractDealDefaultTitle
                    }
                  >
                    <Sparkles size={15} />
                    <span className="chat-copilot-btn-label">{copy.extractDealBtn}</span>
                  </button>
                )}
              </div>
            </header>

            {/* Messages Feed */}
            <div className="chat-messages-container" ref={messagesContainerRef}>
              {messages.length === 0 ? (
                <div className="chat-thread-welcome">
                  <div className="welcome-icon">
                    {activeConversation.isSupport ? (
                      <Bot size={28} />
                    ) : (
                      <Sparkles size={28} />
                    )}
                  </div>
                  <h4>
                    {activeConversation.isSupport
                      ? copy.supportDeskTitle
                      : copy.directWorkspaceTitle}
                  </h4>
                  <p>
                    {activeConversation.isSupport
                      ? copy.supportDeskDesc
                      : role === "CLIENT"
? copy.directWorkspaceClientDesc
: copy.directWorkspaceFreelancerDesc}
                  </p>
                </div>
              ) : (
                messages.map((m) => {
                  const isFromStaff = Boolean(m.sender.staffRole);
                  const isMine = activeConversation.isSupport
                    ? !isFromStaff
                    : m.senderId === currentUserId ||
                      (activeConversation.otherParticipant
                        ? m.senderId !== activeConversation.otherParticipant.id
                        : false);
                  const senderName = isMine
                    ? copy.youLabel
                    : m.sender.displayName ||
                      (m.sender.staffRole ? copy.yekisSupportName : m.sender.email);

                  return (
                    <div
                      key={m.id}
                      className={`chat-bubble-row ${isMine ? "mine" : "theirs"}`}
                    >
                      <div className="chat-bubble">
                        {!isMine && (
                          <span className="bubble-sender">{senderName}</span>
                        )}
                        <p className="bubble-body">{m.body}</p>
                        {m.attachmentUrl && (
                          <SecureAttachment
                            url={m.attachmentUrl}
                            token={api.getToken()}
                            label={getAttachmentLabel(m.attachmentUrl)}
                            isImage={isImageAttachment(m.attachmentUrl)}
                          />
                        )}
                        <div className="bubble-meta">
                          <span className="bubble-time">
                            {new Date(m.createdAt).toLocaleTimeString([], {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </span>
                          {isMine && (
                            <CheckCheck size={13} className="bubble-check" />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              {isRemoteTyping && (
                <div className="chat-typing-bubble">
                  <span>{copy.typingWord}</span>
                  <div className="typing-dots">
                    <span />
                    <span />
                    <span />
                  </div>
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* ── YEKIS-BOT MINIMAL SUGGESTION BAR ── */}
            <div className="yekis-bot-agent-dock">
              <div className="yekis-bot-minimal-row">
                <div
                  className="smart-replies-label"
                  title={
                    yekisBotContext?.milestoneTitle
                      ? `Grounded in ${yekisBotContext.milestoneTitle}${
                          yekisBotContext.milestoneAmountETB ? ` · ${yekisBotContext.milestoneAmountETB}` : ""
                        }${yekisBotContext.escrowState ? ` (${yekisBotContext.escrowState})` : ""}`
                      : yekisBotNote || "YekisBot context-aware reply suggestions"
                  }
                >
                  <Sparkles size={13} />
                  <span>YekisBot</span>
                  {yekisBotContext?.milestoneTitle && <span className="yekis-bot-context-dot" />}
                </div>

                <div className="smart-replies-pills-strip">
                  {isLoadingReplies ? (
                    <div className="yekis-bot-loading-row">
                      <Loader2 size={12} className="spin" />
                      <span>Drafting replies...</span>
                    </div>
                  ) : (
                    smartReplyItems.map((item) => (
                      <div
                        key={item.id}
                        className={`smart-reply-pill ${
                          draft === item.text ? "selected-in-composer" : ""
                        }`}
                      >
                        <button
                          type="button"
                          className="smart-reply-pill-main"
                          onClick={() => handleInsertReplyIntoComposer(item.text)}
                        >
                          <CornerDownLeft size={11} className="pill-insert-icon" />
                          <span className="smart-reply-pill-label">{item.label}</span>
                        </button>
                        <button
                          type="button"
                          className="smart-reply-pill-send"
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleSendMessage(item.text);
                          }}
                          disabled={isSending}
                          title="Send immediately"
                          aria-label={`Quick send: ${item.label}`}
                        >
                          <Send size={11} />
                        </button>

                        {/* Hover Preview Tooltip */}
                        <div className="smart-reply-hover-preview" role="tooltip">
                          <div className="hover-preview-header">
                            <span className="hover-preview-title">{item.label}</span>
                            <span className="hover-preview-hint">Click to edit · Send icon to send</span>
                          </div>
                          <p className="hover-preview-body">{item.text}</p>
                          {item.rationale && (
                            <span className="hover-preview-rationale">{item.rationale}</span>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>

                <div className="yekis-bot-minimal-actions" ref={yekisBotMenuRef}>
                  <button
                    type="button"
                    className={`yekis-bot-prompt-toggle ${
                      showCustomPromptInput || customPrompt || yekisBotTone !== "PROFESSIONAL"
                        ? "active"
                        : ""
                    }`}
                    onClick={() => setShowCustomPromptInput((v) => !v)}
                    title="Adjust reply tone or guide YekisBot with a custom instruction"
                  >
                    <Wand2 size={12} />
                    <span>
                      {customPrompt
                        ? "Custom"
                        : yekisBotTone !== "PROFESSIONAL"
                        ? yekisBotTone.charAt(0) + yekisBotTone.slice(1).toLowerCase()
                        : "Tune"}
                    </span>
                  </button>

                  <button
                    type="button"
                    className="yekis-bot-refresh-btn"
                    onClick={() =>
                      activeConversationId &&
                      void fetchSmartReplies(activeConversationId, {
                        tone: yekisBotTone,
                        customPrompt,
                        currentDraft: draft,
                      })
                    }
                    disabled={isLoadingReplies}
                    title="Regenerate YekisBot suggestions"
                  >
                    <RefreshCw size={12} className={isLoadingReplies ? "spin" : ""} />
                  </button>

                  {showCustomPromptInput && (
                    <div className="yekis-bot-tune-popover">
                      <div className="yekis-bot-popover-header">
                        <div className="yekis-bot-popover-title">
                          <Sparkles size={12} />
                          <span>YekisBot Tone & Prompt</span>
                        </div>
                        <button
                          type="button"
                          className="yekis-bot-popover-close"
                          onClick={() => setShowCustomPromptInput(false)}
                          aria-label="Close YekisBot menu"
                        >
                          <X size={13} />
                        </button>
                      </div>

                      {yekisBotContext?.milestoneTitle && (
                        <div className="yekis-bot-popover-context">
                          <Briefcase size={11} />
                          <span>
                            {yekisBotContext.milestoneTitle}
                            {yekisBotContext.milestoneAmountETB
                              ? ` · ${yekisBotContext.milestoneAmountETB}`
                              : ""}
                          </span>
                        </div>
                      )}

                      <div className="yekis-bot-tone-switcher" role="group" aria-label="Reply tone">
                        {(
                          [
                            { id: "PROFESSIONAL", label: "Professional" },
                            { id: "FRIENDLY", label: "Friendly" },
                            { id: "NEGOTIATION", label: "Negotiation" },
                            { id: "CONCISE", label: "Concise" },
                          ] as { id: YekisBotTone; label: string }[]
                        ).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            className={`yekis-bot-tone-btn ${yekisBotTone === t.id ? "active" : ""}`}
                            onClick={() => handleToneChange(t.id)}
                            disabled={isLoadingReplies}
                          >
                            {t.label}
                          </button>
                        ))}
                      </div>

                      <form className="yekis-bot-custom-prompt-bar" onSubmit={handleApplyCustomPrompt}>
                        <PenLine size={12} className="yekis-bot-prompt-icon" />
                        <input
                          type="text"
                          value={customPrompt}
                          onChange={(e) => setCustomPrompt(e.target.value)}
                          placeholder={
                            draft.trim()
                              ? "Refine current draft (e.g., 'Make firmer')..."
                              : "Custom instruction (e.g., 'Ask for CBE receipt')..."
                          }
                        />
                        {customPrompt && (
                          <button
                            type="button"
                            className="yekis-bot-prompt-clear"
                            onClick={() => {
                              setCustomPrompt("");
                              if (activeConversationId) {
                                void fetchSmartReplies(activeConversationId, {
                                  tone: yekisBotTone,
                                  customPrompt: "",
                                });
                              }
                            }}
                            title="Clear custom instruction"
                          >
                            <X size={12} />
                          </button>
                        )}
                        <button
                          type="submit"
                          className="yekis-bot-prompt-apply"
                          disabled={isLoadingReplies}
                        >
                          Apply
                        </button>
                      </form>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ── ANTI-CIRCUMVENTION CAUTION ── */}
            {circumventionAlert && (
              <Alert variant="warning" className="flex items-center gap-2.5 mb-2 mx-4">
                <Avatar className="size-6 rounded-[5px] shrink-0">
                  <AvatarFallback className="bg-amber-600 dark:bg-amber-600/80 rounded-[5px] text-white">
                    <ShieldAlert className="size-4" />
                  </AvatarFallback>
                </Avatar>
                <div className="flex-1 min-w-0">
                  <AlertTitle className="text-amber-800 dark:text-amber-300 font-semibold text-xs">
                    Platform Safety Notice
                  </AlertTitle>
                  <AlertDescription className="text-amber-700/90 dark:text-amber-400/90 text-xs">
                    {circumventionAlert}
                  </AlertDescription>
                </div>
              </Alert>
            )}

            {/* ── COMPOSER ── */}
            <div className="chat-composer-section">
              <div className="composer-input-box">
                <AutoResizeTextarea
                  ref={composerTextareaRef}
                  value={draft}
                  onChange={handleDraftChange}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void handleSendMessage();
                    }
                  }}
                  placeholder={
                    activeConversation.isSupport
                      ? "Describe your issue... (Enter to send)"
                      : "Type a message... (Enter to send)"
                  }
                  minHeight={24}
                />

                <div className="composer-actions">
                  <label
                    className="composer-icon-btn"
                    title="Attach document or image"
                  >
                    <Paperclip size={18} />
                    <input
                      type="file"
                      style={{ display: "none" }}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) {
                          setAttachedFile(file);
                          setAttachmentName(file.name);
                          setAttachmentUrl(URL.createObjectURL(file));
                        }
                        e.target.value = "";
                      }}
                    />
                  </label>

                  <button
                    className="composer-send-btn"
                    disabled={(!draft.trim() && !attachmentUrl && !attachedFile) || isSending || isUploadingAttachment}
                    onClick={() => void handleSendMessage()}
                    title="Send message"
                  >
                    {isUploadingAttachment ? <Loader2 size={16} className="spin" /> : <Send size={16} />}
                  </button>
                </div>
              </div>
              {(attachmentName || attachmentUrl) && (
                <div className="composer-attachment-tag">
                  <FileText size={13} />
                  <span>{attachmentName || "File attached ready to send"}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachmentUrl(null);
                      setAttachedFile(null);
                      setAttachmentName(null);
                    }}
                    title="Remove attachment"
                  >
                    <X size={12} />
                  </button>
                </div>
              )}
              {error && (
                <Alert variant="destructive" className="flex items-center gap-2.5 mt-2">
                  <Avatar className="size-6 rounded-[5px] shrink-0">
                    <AvatarFallback className="bg-destructive dark:bg-destructive/60 rounded-[5px] text-white">
                      <TbFileAlert className="size-4" />
                    </AvatarFallback>
                  </Avatar>
                  <AlertTitle className="text-xs">{error}</AlertTitle>
                </Alert>
              )}
            </div>
          </>
        ) : (
          <div className="chat-no-active">
            <div className="no-active-icon">
              <Bot size={42} />
            </div>
            <h3>
              {role === "FREELANCER"
                ? "Freelancer Messages Workspace"
                : "Client Messages Workspace"}
            </h3>
            <p>
              {role === "FREELANCER"
                ? "Select a conversation from the left to collaborate with clients, negotiate milestones, or reach official support."
                : "Select a conversation from the left to discuss project terms with freelancers, or start a new support inquiry."}
            </p>
            <button
              className="chat-primary-btn"
              onClick={() => setShowNewChatModal(true)}
            >
              <Plus size={16} />
              <span>Start New Conversation</span>
            </button>
          </div>
        )}
      </main>

      {/* ── MODAL: THREAD SUMMARY (YEKIS-BOT DIGEST) ── */}
      {showSummaryModal && (
        <div
          className="chat-modal-overlay"
          onClick={() => setShowSummaryModal(false)}
        >
          <div
            className="chat-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="chat-modal-header">
              <div className="modal-title-with-icon">
                <Bot size={20} className="modal-bot-icon" />
                <h3>YekisBot Thread Digest</h3>
              </div>
              <button
                className="chat-modal-close"
                onClick={() => setShowSummaryModal(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="chat-modal-body">
              {isLoadingSummary ? (
                <div className="chat-modal-loading">
                  <Sparkles size={24} className="spin-icon" />
                  <p>Analyzing conversation context & extracting key terms...</p>
                </div>
              ) : summaryData ? (
                <div className="summary-content">
                  <div className="summary-section">
                    <span className="summary-label">Topic</span>
                    <p className="summary-val bold">{summaryData.topic}</p>
                  </div>

                  <div className="summary-section">
                    <span className="summary-label">Key Requirements</span>
                    <ul className="summary-list">
                      {summaryData.keyPoints.map((point, idx) => (
                        <li key={idx}>{point}</li>
                      ))}
                    </ul>
                  </div>

                  <div className="summary-grid">
                    <div>
                      <span className="summary-label">Agreed Budget</span>
                      <p className="summary-val highlight">
                        {summaryData.agreedBudgetETB
                          ? `ETB ${summaryData.agreedBudgetETB}`
                          : "Pending final quote"}
                      </p>
                    </div>
                    <div>
                      <span className="summary-label">Estimated Timeline</span>
                      <p className="summary-val">{summaryData.detectedTimeline}</p>
                    </div>
                  </div>

                  <div className="summary-section">
                    <span className="summary-label">Recommended Next Action</span>
                    <p className="summary-val callout">{summaryData.nextStep}</p>
                  </div>
                </div>
              ) : (
                <p>No summary could be generated yet.</p>
              )}
            </div>

            <div className="chat-modal-footer">
              <button
                className="chat-secondary-btn"
                onClick={() => setShowSummaryModal(false)}
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: EXTRACT DEAL TERMS ── */}
      {showDealModal && (
        <div
          className="chat-modal-overlay"
          onClick={() => setShowDealModal(false)}
        >
          <div
            className="chat-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="chat-modal-header">
              <div className="modal-title-with-icon">
                <Sparkles size={20} className="modal-sparkle-icon" />
                <h3>YekisBot Deal Terms Extractor</h3>
              </div>
              <button
                className="chat-modal-close"
                onClick={() => setShowDealModal(false)}
              >
                <X size={18} />
              </button>
            </div>

            <div className="chat-modal-body">
              {isLoadingDeal ? (
                <div className="chat-modal-loading">
                  <Sparkles size={24} className="spin-icon" />
                  <p>Extracting contract deliverables & pricing...</p>
                </div>
              ) : dealData ? (
                <div className="deal-terms-card">
                  <div className="deal-header-badge">
                    <span
                      className={`confidence-pill ${dealData.confidence.toLowerCase()}`}
                    >
                      Confidence: {dealData.confidence}
                    </span>
                    <span
                      className={`escrow-pill ${
                        dealData.readyForEscrow ? "ready" : "pending"
                      }`}
                    >
                      {dealData.readyForEscrow
                        ? "Escrow Ready"
                        : "Requires Further Alignment"}
                    </span>
                  </div>

                  <div className="deal-field">
                    <label>Suggested Milestone Title</label>
                    <strong>{dealData.suggestedTitle}</strong>
                  </div>

                  <div className="deal-grid">
                    <div>
                      <label>Suggested Budget</label>
                      <b className="deal-amount">
                        {dealData.suggestedBudgetETB === null
                          ? "Not stated in this conversation"
                          : `ETB ${dealData.suggestedBudgetETB.toLocaleString()}`}
                      </b>
                    </div>
                    <div>
                      <label>Estimated Duration</label>
                      <b>
                        {dealData.estimatedDays === null
                          ? "Not stated in this conversation"
                          : `${dealData.estimatedDays} Days`}
                      </b>
                    </div>
                  </div>

                  <p className="deal-disclaimer">
                    Review terms before initiating escrow funding. Yekis holds
                    funds in trust until delivery acceptance.
                  </p>
                </div>
              ) : (
                <p>No deal terms could be extracted from this conversation.</p>
              )}
            </div>

            <div className="chat-modal-footer">
              <button
                className="chat-secondary-btn"
                onClick={() => setShowDealModal(false)}
              >
                Cancel
              </button>
              {onNavigateToContracts && (
                <button
                  className="chat-primary-btn"
                  onClick={() => {
                    setShowDealModal(false);
                    onNavigateToContracts();
                  }}
                >
                  <span>Go to Contracts & Escrow</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ── MODAL: CREATE NEW CONVERSATION ── */}
      {showNewChatModal && (
        <div
          className="chat-modal-overlay"
          onClick={() => setShowNewChatModal(false)}
        >
          <div
            className="chat-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="chat-modal-header">
              <h3>Start New Conversation</h3>
              <button
                className="chat-modal-close"
                onClick={() => setShowNewChatModal(false)}
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleCreateNewChat}>
              <div className="chat-modal-body">
                <div className="chat-type-selector">
                  <button
                    type="button"
                    className={`type-btn ${
                      newChatType === "DIRECT" ? "active" : ""
                    }`}
                    onClick={() => setNewChatType("DIRECT")}
                  >
                    Direct Message
                  </button>
                  <button
                    type="button"
                    className={`type-btn ${
                      newChatType === "SUPPORT" ? "active" : ""
                    }`}
                    onClick={() => setNewChatType("SUPPORT")}
                  >
                    Support Ticket
                  </button>
                </div>

                {newChatType === "DIRECT" && (
                  <div className="form-group">
                    <label>
                      {role === "CLIENT"
                        ? "Freelancer User ID"
                        : "Client User ID"}
                    </label>
                    <input
                      type="text"
                      placeholder={
                        role === "CLIENT"
                          ? "e.g. the user ID from their profile"
                          : "e.g. the user ID from their profile"
                      }
                      value={newChatRecipientId}
                      onChange={(e) => setNewChatRecipientId(e.target.value)}
                      required
                    />
                  </div>
                )}

                <div className="form-group">
                  <label>Subject / Topic</label>
                  <input
                    type="text"
                    placeholder={
                      newChatType === "SUPPORT"
                        ? "e.g. Payment inquiry, verification help, or dispute"
                        : role === "CLIENT"
                        ? "e.g. Mobile App Frontend Milestones"
                        : "e.g. Milestone proposal & deliverables"
                    }
                    value={newChatSubject}
                    onChange={(e) => setNewChatSubject(e.target.value)}
                    required
                  />
                </div>

                {error && <p className="chat-modal-error">{error}</p>}
              </div>

              <div className="chat-modal-footer">
                <button
                  type="button"
                  className="chat-secondary-btn"
                  onClick={() => setShowNewChatModal(false)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="chat-primary-btn"
                  disabled={isCreatingChat}
                >
                  {isCreatingChat ? "Creating..." : "Start Chat"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
