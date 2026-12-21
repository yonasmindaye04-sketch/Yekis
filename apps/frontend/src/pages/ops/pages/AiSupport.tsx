/* �"?�"? AI Support Center page mounted inside the Operations Console.

   Adopts the Yekis AI Support Center (mode "api") as a console page,
   scoped under the same shell, theme and permission system as every other
   console section. Real chat/staff endpoints back conversations, messages,
   claims and status changes; everything else is unbound and surfaces an
   honest unavailable state rather than demo data dressed as production.
 */

import { useOpsUi } from "../opsUiContext";
import { SupportCenter } from "../../../features/ai-support";

export default function AiSupportPage(_props: {
  focusId?: string;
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
    : {
        id: "",
        name: "",
        email: "",
        staffRole: null,
        role: "staff",
      };

  const ops = {
    toast: ui.toast,
    hasPermission: ui.hasPermission,
    account: ui.account,
  };

  return <SupportCenter user={user} ops={ops} />;
}
