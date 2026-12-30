import { hubName } from "@/lib/env";
import { ConsoleShell } from "@/components/ConsoleShell";
import { analysisProjects } from "@/lib/analysis-db";
import { requireAdminPage } from "./auth";

export default async function ConsoleLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdminPage();
  const on = await analysisProjects(admin);
  const parts = { process: on.some((p) => p.processTable), testing: on.some((p) => p.testing) };
  return <ConsoleShell hubName={hubName()} adminName={admin.name} adminEmail={admin.email} superAdmin={admin.superAdmin} parts={parts}>{children}</ConsoleShell>;
}
