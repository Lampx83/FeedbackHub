import { prisma } from "@/lib/prisma";
import { Dashboard } from "@/components/Dashboard";
import { projectFilter, projectScope } from "@/lib/admin-access";
import { requireAdminPage } from "./auth";

export const metadata = { title: "Tổng quan" };

export default async function OverviewPage() {
  const admin = await requireAdminPage();
  const scope = projectFilter(await projectScope(admin));
  const projects = await prisma.project.findMany({ where: scope, orderBy: { createdAt: "asc" }, select: { slug: true, name: true } });
  return <Dashboard projects={projects} />;
}
