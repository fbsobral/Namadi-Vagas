import { getViewer } from "@/lib/auth";
import { aiFlags } from "@/lib/ai-config";
import { listSearches } from "@/lib/db";
import { Assistant } from "@/components/assistant";

/** Tudo em /dashboard ganha a Nina; como fica no layout, a conversa continua aberta ao trocar de tela. */
export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const [viewer, flags] = await Promise.all([getViewer().catch(() => null), aiFlags().catch(() => null)]);
  const searches = viewer ? await listSearches(viewer.userId).catch(() => []) : [];
  // cargo mais provável da pessoa (para o currículo enviado pelo chat já vir com o cargo-alvo sugerido)
  const role = searches.find((s) => s.is_owner !== false)?.name ?? null;
  return (
    <>
      {children}
      {viewer && <Assistant firstName={viewer.firstName ?? null} enabled={!!flags?.assistant} cvEnabled={!!flags?.resume} hasSearches={searches.length > 0} guessRole={role} />}
    </>
  );
}
