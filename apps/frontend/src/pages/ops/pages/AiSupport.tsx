/* ────────────────────────────────────────────────────────────────────────
   AI Support Center window mounted by the Operations Console.

   The console nav item opens this full-screen window (portal overlay with a
   Close button, Escape and backdrop dismiss) instead of navigating to an
   inline page. Every screen reads and mutates the real control-plane API at
   /api/v1/ai-support through the signed-in staff session.
   ──────────────────────────────────────────────────────────────────────── */

import { useOpsUi } from "../opsUiContext";
import { SupportCenter } from "../../../features/ai-support";

export default function AiSupportWindow({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const ui = useOpsUi();

  const user = ui.account
    ? {
        id: ui.account.id,
        name: ui.account.roleLabel ?? ui.account.email,
        email: ui.account.email,
        staffRole: ui.account.staffRole ?? null,
        role: ui.account.staffRole ?? "staff",
      }
    : undefined;

  return <SupportCenter open={open} onClose={onClose} user={user} />;
}
