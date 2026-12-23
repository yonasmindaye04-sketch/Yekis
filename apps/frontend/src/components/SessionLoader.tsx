import "./SessionLoader.css";

/**
 * First-paint session restore state.
 *
 * The logo reveal is a one-shot CSS intro layered over the real `/auth/me`
 * check. It owns no timers and never delays `authReady`: the screen unmounts
 * the moment the session check settles. Under reduced motion the finished
 * mark and an indeterminate progress indicator are shown immediately.
 */
export function SessionLoader() {
  return (
    <main className="session-loader">
      <div className="session-loader__backdrop" aria-hidden="true" />
      <div className="session-loader__glow" aria-hidden="true" />

      <div className="session-loader__content">
        <div className="session-loader__mark" aria-hidden="true">
          <svg
            className="session-loader__logo"
            viewBox="113 134 760 760"
            fill="none"
            focusable="false"
          >
            <g className="session-loader__guides">
              <path d="M493 134V894" />
              <path d="M737 112V322" />
              <path d="M795 250V780" />
              <path d="M113 217H873" />
              <path d="M113 514H873" />
              <path d="M170 622H816" />
              <circle cx="493" cy="514" r="212" />
              <circle cx="493" cy="514" r="118" />
              <circle cx="737" cy="217" r="82" />
              <path d="M230 222L520 560" />
            </g>

            <g className="session-loader__shape session-loader__shape--hook">
              <path
                d="M 673.38 324.54 A 13.95 13.95 0 0 1 687.33 310.59 L 781.18 310.59 A 13.95 13.95 0 0 1 795.13 324.54 L 795.13 622.17 A 203.50 212.27 0 0 1 388.14 622.17 L 388.14 611.18 A 13.85 13.85 0 0 1 401.99 597.33 L 494.94 597.33 A 13.85 13.85 0 0 1 508.79 611.18 L 508.79 617.64 A 82.29 86.73 0 0 0 673.38 617.64 Z"
              />
            </g>
            <g className="session-loader__shape session-loader__shape--left">
              <path
                d="M 201.72 194.61 L 314.11 194.61 A 14.55 14.55 0 0 1 326.05 200.85 L 469.22 406.50 A 14.03 14.03 0 0 1 468.81 423.10 L 412.98 495.38 A 16.10 16.10 0 0 1 387.00 494.71 L 191.95 213.26 A 11.88 11.88 0 0 1 201.72 194.61 Z"
              />
            </g>
            <g className="session-loader__shape session-loader__shape--right">
              <path
                d="M 393.18 544.20 L 546.85 344.24 A 81.17 81.17 0 0 1 611.20 312.53 L 642.28 312.52 A 9.51 9.51 0 0 1 651.79 322.03 L 651.80 410.67 A 9.97 9.97 0 0 1 641.83 420.64 L 637.46 420.64 A 32.48 32.48 0 0 0 611.98 432.98 L 512.14 559.36 A 15.50 15.50 0 0 1 499.97 565.25 L 403.54 565.23 A 13.07 13.07 0 0 1 393.18 544.20 Z"
              />
            </g>
            <g className="session-loader__shape session-loader__shape--dot">
              <circle cx="737.39" cy="216.75" r="61.30" />
            </g>
          </svg>
        </div>

        <p className="session-loader__caption" aria-hidden="true">
          Restoring your session…
        </p>

        <div className="session-loader__progress" aria-hidden="true">
          <span className="session-loader__progress-segment" />
        </div>
        <progress
          className="sr-only"
          aria-label="Restoring your session"
        />
      </div>
    </main>
  );
}
