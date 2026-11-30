import { getViewer } from "@/lib/auth";
import { aiFlags } from "@/lib/ai-config";
import { Assistant } from "@/components/assistant";

/** Tudo em /dashboard ganha a Nina; como fica no layout, a conversa continua aberta ao trocar de tela. */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [viewer, flags] = await Promise.all([getViewer().catch(() => null), aiFlags().catch(() => null)]);
  return (
    <>
      {children}
      {viewer && <Assistant firstName={viewer.firstName ?? null} enabled={!!flags?.assistant} />}
    </>
  );
}
