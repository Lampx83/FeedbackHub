import { ProcessBoard } from "@/components/analysis/ProcessBoard";
import { EmptyState } from "@/components/ui/primitives";
import { analysisProjects } from "@/lib/analysis-db";
import { requireAdminPage } from "../auth";

export const metadata = { title: "Quy trình" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function ProcessPage({ searchParams }: { searchParams: SP }) {
  const admin = await requireAdminPage();
  const sp = await searchParams;
  const projects = (await analysisProjects(admin)).filter((p) => p.processTable);
  const cur = projects.find((p) => p.slug === one(sp.project)) ?? projects[0];
  if (!cur) return <EmptyState title="Chưa có dự án nào bật bảng quy trình">Quản trị dự án bật ở Cài đặt → Tính năng → Phân tích nghiệp vụ và kiểm thử.</EmptyState>;
  return <ProcessBoard key={cur.slug} slug={cur.slug} projects={projects.map(({ slug, name }) => ({ slug, name }))} initial={{ view: one(sp.view), filter: one(sp.filter), step: one(sp.step), tab: one(sp.tab), review: one(sp.review) }} />;
}
