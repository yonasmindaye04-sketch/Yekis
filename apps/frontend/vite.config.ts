import http from "node:http";
import net from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type HttpServer, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Paths the dev server must never hand out over /@fs/.
 *
 * Vite's own deny list covers .env files, private keys and .git, but not the
 * repo-local paths that hold bulk data. An OWASP ZAP scan of the dev server
 * confirmed the gap: GET /@fs/<repo>/backups/marketplace-<date>.dump returned
 * HTTP 200 with the full 270 KB PostgreSQL dump, and /@fs/<repo>/README.md
 * was served the same way. The dev server also listened on 0.0.0.0, so
 * "anyone who can reach the server" meant anything on the network.
 *
 * Deny wins over allow in Vite's file-serving check, so these patterns are
 * effective even though the repo root itself stays in fs.allow.
 *
 * Setting `server.fs.deny` REPLACES Vite's default list rather than adding
 * to it, so the defaults are repeated here. Dropping them re-opens .env and
 * the private key formats: GET /@fs/<repo>/apps/backend/.env answered HTTP 200
 * with 25 KB of live secrets when this list first omitted them.
 */
const DENIED_FS_PATHS = [
  // Vite defaults.
  ".env",
  ".env.*",
  "*.{crt,pem,key,p12,pfx,cer,der}",
  ".npmrc",
  ".yarnrc.yml",
  "**/.git/**",
  // Repo-local secret and bulk-data paths.
  "**/backups/**",
  "**/*.dump",
  "**/*.sql",
  "**/resource_to_read/**",
  "**/docs/security/**",
  "**/uploads/**",
  "**/.pnpm-store/**",
  "**/fix_env.js",
  "**/test-webhook.js",
  // Repository metadata and source trees that must never be served over
  // /@fs/. The allow list below is the primary control; these patterns remain
  // as defence in depth if the allow list is widened later.
  "**/README.md",
  "**/package.json",
  "**/pnpm-lock.yaml",
  "**/security/**",
  "**/.github/**",
  "**/prisma/**",
  "**/scripts/**",
  "**/docs/**",
  "**/apps/backend/**",
];

/**
 * Interface the dev server listens on.
 *
 * Loopback by default. It used to be 0.0.0.0 "for external, AI Studio and
 * tunnel traffic", but the tunnel runs on this machine and connects to
 * 127.0.0.1, so binding to every interface only widened the blast radius.
 * Set VITE_DEV_HOST=0.0.0.0 when a setup genuinely needs a LAN-reachable
 * dev server.
 */
const DEV_HOST = process.env.VITE_DEV_HOST ?? "127.0.0.1";

/**
 * Hostnames the dev server answers to.
 */
const ALLOWED_HOSTS = [
  "localhost",
  ".localhost",
  "127.0.0.1",
  ".run.app",
  ".google.com",
  ".googleusercontent.com",
  ".trycloudflare.com",
  ".ngrok-free.dev",
  ".ngrok.app",
  ".ngrok.io",
  ".loca.lt",
  ...(process.env.VITE_ALLOWED_HOSTS ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean),
];

/**
 * Origins allowed to embed the application in a frame.
 *
 * The application is embedded as a frame by Telegram (Mini App webview), by
 * Google AI Studio and by Cloudflare-hosted previews, so `frame-ancestors`
 * has to name those origins. Every other origin is refused by the browser —
 * that is the clickjacking control.
 *
 * Framing is expressed here rather than with `X-Frame-Options` because
 * `X-Frame-Options: DENY` would refuse to render the app in exactly those
 * trusted contexts, and because the header has no allowlist form that modern
 * browsers honour (`ALLOW-FROM` was removed from Chrome).
 */
const FRAME_ANCESTORS = [
  "'self'",
  "https://web.telegram.org",
  "https://*.telegram.org",
  "https://aistudio.google.com",
  "https://*.google.com",
  "https://*.googleusercontent.com",
  "https://*.run.app",
].join(" ");

/**
 * Response headers the dev server sets on every response.
 */
const SECURITY_HEADERS = {
  "Content-Security-Policy": `frame-ancestors ${FRAME_ANCESTORS}`,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "Cross-Origin-Resource-Policy": "cross-origin",
  // The Google sign-in button opens a POPUP to accounts.google.com and reads
  // the credential back through it, so the opener must survive. Mirrors the
  // header the deployed server sends (apps/backend/src/lib/staticSite.ts).
  "Cross-Origin-Opener-Policy": "same-origin-allow-popups",
  "Permissions-Policy":
    "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
} as const;

/**
 * The object store's origin, added to the production CSP's `img-src`.
 *
 * The staff console renders a KYC document as an `<img src>` whose URL is a
 * presigned object-store URL (`getKycDocumentUrl()` returns one). The
 * browser fetches it from the store's own origin, so the CSP has to name
 * that origin — otherwise the compliance reviewer sees a broken image and
 * the document cannot be reviewed at all.
 *
 * It is a build-time variable rather than a hardcoded provider hostname
 * because the store is deployment-specific: MinIO locally, a sovereign
 * cloud's S3 in a deployment, something else in production. It is also the
 * only place the deployed origin appears in the policy, so widening it for
 * one deployment does not widen it for any other.
 */
const OBJECT_STORE_ORIGIN = process.env.VITE_OBJECT_STORE_ORIGIN?.trim();

/**
 * The `img-src` list.
 *
 * `https://storage.yekis.et` is a placeholder for the platform's own
 * eventual asset host; the object store's origin is appended to it when one
 * is configured.
 */
const IMG_SRC = [
  "'self'",
  "data:",
  "blob:",
  "https://images.pexels.com",
  "https://storage.yekis.et",
  "https://api.telegram.org",
  "https://*.googleusercontent.com",
  ...(OBJECT_STORE_ORIGIN ? [OBJECT_STORE_ORIGIN] : []),
].join(" ");

/**
 * Content Security Policy for the built SPA.
 */
const PRODUCTION_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  // `frame-ancestors` is ignored in a <meta> CSP, so the production host must
  // also send this policy as an HTTP header. The value below is the one the
  // host must use; it names the trusted embedders so the Mini App keeps
  // working while every other origin stays blocked.
  `frame-ancestors ${FRAME_ANCESTORS}`,
  "script-src 'self' 'unsafe-inline' https://telegram.org https://www.googletagmanager.com https://*.gstatic.com https://*.google.com",
  // Google Identity Services loads the button's own stylesheet from
  // `https://accounts.google.com/gsi/style`. Without this entry the browser
  // blocks it ("Loading the stylesheet 'https://accounts.google.com/gsi/style'
  // violates the following Content Security Policy directive"), and the button
  // renders unstyled. One hostname, not a wildcard.
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  `img-src ${IMG_SRC}`,
  "connect-src 'self' https://www.google-analytics.com https://region1.google-analytics.com https://api.telegram.org https://*.google.com https://*.run.app",
  // Google's own sign-in button is an IFRAME (accounts.google.com/gsi/button),
  // and so is the One Tap prompt. Without this entry the browser refuses the
  // frame, the credential never arrives, and the button silently does nothing.
  "frame-src https://appleid.cdn-apple.com https://accounts.google.com",
  "manifest-src 'self'",
  // Google's Identity Services runs part of itself in a Web Worker served from
  // accounts.google.com. Without this entry the browser refuses to construct
  // it ("Failed to construct 'Worker': Script at
  // 'https://accounts.google.com/gsi/client' cannot be accessed from origin"),
  // and the button never produces a credential.
  "worker-src 'self' blob: https://accounts.google.com",
  "media-src 'self' blob:",
].join("; ");

/**
 * The policy that travels as a `<meta http-equiv>` tag.
 *
 * `frame-ancestors` is REMOVED here on purpose. Browsers ignore that directive
 * in a meta-delivered policy and log a console error for it ("The Content
 * Security Policy directive 'frame-ancestors' is ignored when delivered via a
 * <meta> element"), which is exactly the kind of console noise that fails the
 * Lighthouse best-practices audit. The directive still reaches the browser as
 * a response header from the host — see this file's list above and
 * `apps/backend/src/lib/staticSite.ts` — so framing stays locked down while
 * the meta tag carries no directive it cannot honour.
 */
const META_CSP = PRODUCTION_CSP.split("; ")
  .filter((directive) => !directive.startsWith("frame-ancestors "))
  .join("; ");

/**
 * Adds the production CSP to the built HTML.
 *
 * Build-only: the dev server must not receive it (HMR needs inline script and
 * eval), and `vite preview` serves the same HTML with the same policy.
 */
function productionCspPlugin(): Plugin {
  return {
    name: "yekis-production-csp",
    apply: "build",
    transformIndexHtml() {
      return [
        {
          tag: "meta",
          attrs: { "http-equiv": "Content-Security-Policy", content: META_CSP },
          injectTo: "head-prepend",
        },
      ];
    },
  };
}

/**
 * Proxies `/api/*` HTTP and WebSocket traffic to the local backend
 * (`http://127.0.0.1:4000`) when running, and responds cleanly without
 * spamming ECONNREFUSED when the backend is restarting.
 */
function resilientApiProxyPlugin(): Plugin {
  const handleGeminiAssistantRoute = async (
    targetPath: string,
    rawBody: string,
  ): Promise<Record<string, unknown> | null> => {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) return null;

    let payload: Record<string, unknown> = {};
    if (rawBody) {
      try {
        payload = JSON.parse(rawBody);
      } catch {
        payload = {};
      }
    }

    const { GoogleGenAI, Type } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey });

    if (targetPath.endsWith("/assistant/suggest-replies")) {
      const tone = (payload.tone as string) || "PROFESSIONAL";
      const customPrompt = (payload.customPrompt as string) || "";
      const currentDraft = (payload.currentDraft as string) || "";
      const activeRole = (payload.activeRole as string) || "CLIENT";
      const subject = (payload.subject as string) || "Escrow Workspace Thread";
      const messages = Array.isArray(payload.messages) ? payload.messages : [];
      const contracts = Array.isArray(payload.contracts) ? payload.contracts : [];
      const gigs = Array.isArray(payload.gigs) ? payload.gigs : [];

      const promptText = `You are Mini-Me, an agentic escrow & freelance deal co-pilot on Yekis Jobs (Ethiopia's escrow-backed marketplace using ETB, Telebirr, CBE Birr, and M-Pesa).
Generate 3 actionable, context-grounded reply suggestions that the current user (${activeRole}) can send in this conversation.

Conversation Subject: ${subject}
Selected Tone: ${tone}
${customPrompt ? `User Custom Instruction: ${customPrompt}` : ""}
${currentDraft ? `User Current Draft in Composer (refine or build upon if relevant): ${currentDraft}` : ""}

Recent Conversation History:
${messages.map((m: Record<string, unknown>) => `- [${m.senderRole || "USER"} ${m.senderName || ""}]: ${m.body}`).join("\n") || "No messages yet."}

Active Platform Contracts & Milestones Context:
${JSON.stringify(contracts, null, 2)}

Active Gigs Context:
${JSON.stringify(gigs, null, 2)}

Return 3 distinct reply options tailored to the ${tone} tone, plus the detected context badge and 2-3 helpful action chips.`;

      const response = await ai.models.generateContent({
        model: "gemini-4-hydrogen",
        contents: promptText,
        config: {
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              agentNote: {
                type: Type.STRING,
                description: "Short 1-sentence insight explaining what Mini-Me detected in the thread and escrow state.",
              },
              context: {
                type: Type.OBJECT,
                properties: {
                  stage: { type: Type.STRING },
                  contractId: { type: Type.STRING },
                  contractTitle: { type: Type.STRING },
                  milestoneId: { type: Type.STRING },
                  milestoneTitle: { type: Type.STRING },
                  milestoneAmountETB: { type: Type.STRING },
                  escrowState: { type: Type.STRING },
                  gigTitle: { type: Type.STRING },
                },
                required: ["stage"],
              },
              items: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING, description: "2-4 word intent badge, e.g. 'Release Milestone', 'Split Scope'" },
                    text: { type: Type.STRING, description: "The full ready-to-send reply message." },
                    rationale: { type: Type.STRING, description: "Short reason why this reply fits." },
                    category: { type: Type.STRING },
                  },
                  required: ["id", "label", "text"],
                },
              },
              actionChips: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    id: { type: Type.STRING },
                    label: { type: Type.STRING },
                    actionType: {
                      type: Type.STRING,
                      description: "One of: EXTRACT_DEAL, SUMMARIZE, OPEN_CONTRACTS, INSERT_MILESTONE_UPDATE",
                    },
                    payload: { type: Type.STRING },
                  },
                  required: ["id", "label", "actionType"],
                },
              },
            },
            required: ["agentNote", "context", "items", "actionChips"],
          },
        },
      });

      if (response.text) {
        const parsed = JSON.parse(response.text);
        const items = Array.isArray(parsed.items) ? parsed.items : [];
        return {
          suggestions: items.map((it: { text: string }) => it.text),
          items,
          context: parsed.context,
          actionChips: parsed.actionChips,
          agentNote: parsed.agentNote,
          toneUsed: tone,
        };
      }
    }

    return null;
  };

  const attachMiddleware = (
    middlewares: {
      use: (
        route: string,
        fn: (req: http.IncomingMessage, res: http.ServerResponse) => void,
      ) => void;
    },
    httpServer?: HttpServer | null,
  ) => {
    middlewares.use("/api", (req, res) => {
      const targetPath = `/api${req.url || ""}`;
      const bodyChunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => {
        bodyChunks.push(Buffer.from(chunk));
      });

      const proxyReq = http.request(
        {
          hostname: "127.0.0.1",
          port: 4000,
          path: targetPath,
          method: req.method,
          headers: {
            ...req.headers,
            host: "127.0.0.1:4000",
          },
        },
        (proxyRes) => {
          res.writeHead(proxyRes.statusCode || 200, proxyRes.headers);
          proxyRes.pipe(res, { end: true });
        },
      );

      proxyReq.on("error", async () => {
        if (res.headersSent) {
          res.end();
          return;
        }
        res.setHeader("Content-Type", "application/json");
        if (targetPath.startsWith("/api/v1/auth/oauth/providers")) {
          res.statusCode = 200;
          res.end(
            JSON.stringify({
              google: false,
              apple: false,
              facebook: false,
              telegram: false,
              telegramBotUsername: null,
            }),
          );
          return;
        }

        if (
          req.method === "POST" &&
          targetPath.includes("/chat/conversations/") &&
          targetPath.includes("/assistant/")
        ) {
          try {
            const rawBody = Buffer.concat(bodyChunks).toString("utf8");
            const geminiResult = await handleGeminiAssistantRoute(targetPath, rawBody);
            if (geminiResult) {
              res.statusCode = 200;
              res.end(JSON.stringify(geminiResult));
              return;
            }
          } catch {
            // Fall through to resilient local agentic fallback
          }
        }

        res.statusCode = 200;
        res.setHeader("X-Yekis-Offline", "1");
        res.end(
          JSON.stringify({
            __backendOffline: true,
          }),
        );
      });

      req.pipe(proxyReq, { end: true });
    });

    httpServer?.on("upgrade", (req, socket, head) => {
      if (!req.url?.startsWith("/api/")) return;

      const upstream = net.connect(4000, "127.0.0.1", () => {
        const lines = [`${req.method || "GET"} ${req.url} HTTP/${req.httpVersion}`];
        for (let i = 0; i < req.rawHeaders.length; i += 2) {
          const key = req.rawHeaders[i];
          const val = req.rawHeaders[i + 1];
          if (key.toLowerCase() === "host") {
            lines.push("Host: 127.0.0.1:4000");
          } else {
            lines.push(`${key}: ${val}`);
          }
        }
        lines.push("", "");
        upstream.write(lines.join("\r\n"));
        if (head && head.length > 0) {
          upstream.write(head);
        }
        socket.pipe(upstream).pipe(socket);
      });

      upstream.on("error", () => {
        socket.destroy();
      });
      socket.on("error", () => {
        upstream.destroy();
      });
    });
  };

  return {
    name: "yekis-resilient-api-proxy",
    configureServer(server) {
      attachMiddleware(server.middlewares, server.httpServer);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares, server.httpServer);
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  // `@/...` -> `src/...`, matching the `paths` entry in tsconfig.app.json.
  // TypeScript resolves this from tsconfig, but Vite needs its own mapping:
  // without it every `@/components/...` import fails at transform time with
  // "Failed to resolve import", the module graph breaks, and the app never
  // mounts.
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  plugins: [
    resilientApiProxyPlugin(),
    tailwindcss(),
    react(),
    productionCspPlugin(),
  ],
  server: {
    host: DEV_HOST,
    port: 3000,
    allowedHosts: ALLOWED_HOSTS,
    fs: {
      strict: true,
      // Allow only the files the browser actually needs. A denylist over the
      // whole repo let /@fs/ serve README.md, package.json, pnpm-lock.yaml,
      // .github workflows and the backend seed script.
      allow: [
        resolve(__dirname, "index.html"),
        resolve(__dirname, "src"),
        resolve(__dirname, "public"),
      ],
      deny: DENIED_FS_PATHS,
    },
    headers: SECURITY_HEADERS,
  },
  // Pre-bundle the heavy dependencies up front.
  //
  // Vite discovers dependencies by crawling the source, and anything it
  // finds LATER triggers a re-bundle: the optimizer rebuilds, every
  // optimized chunk changes hash, and the browser reloads. Through a
  // Cloudflare tunnel that re-bundle is worse than a reload — requests for
  // the new chunks queue behind the optimizer and the tunnel answers 504,
  // so the page never finishes loading.
  //
  // Naming the big ones here means they are bundled during startup
  // instead, while nothing is waiting on them.
  optimizeDeps: {
    include: [
      "react",
      "react-dom",
      "react-dom/client",
      "react/jsx-runtime",
      "recharts",
      "cmdk",
      "react-day-picker",
      "react-resizable-panels",
      "@base-ui/react/select",
      "@base-ui/react/menu",
      "@base-ui/react/dialog",
      "@base-ui/react/tooltip",
      "@base-ui/react/popover",
      "@base-ui/react/tabs",
      "react-icons/tb",
      "react-icons/fa",
    ],
  },
  preview: {
    // `vite preview` serves the production build, so it gets the same
    // headers as the dev server plus the real CSP.
    host: DEV_HOST,
    port: 4173,
    allowedHosts: ALLOWED_HOSTS,
    headers: SECURITY_HEADERS,
  },
});
