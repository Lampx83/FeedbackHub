import { TestingBoard } from "@/components/analysis/TestingBoard";
import { EmptyState } from "@/components/ui/primitives";
import { analysisProjects } from "@/lib/analysis-db";
import { requireAdminPage } from "../auth";

export const metadata = { title: "Kiểm thử" };
type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";

export default async function TestingPage({ searchParams }: { searchParams: SP }) {
  const admin = await requireAdminPage();
  const sp = await searchParams;
  const projects = (await analysisProjects(admin)).filter((p) => p.testing);
  const cur = projects.find((p) => p.slug === one(sp.project)) ?? projects[0];
  if (!cur) return <EmptyState title="Chưa có dự án nào bật phần kiểm thử">Quản trị dự án bật ở Cài đặt → Tính năng → Phân tích nghiệp vụ và kiểm thử.</EmptyState>;
  return <TestingBoard key={cur.slug} slug={cur.slug} projects={projects.map(({ slug, name }) => ({ slug, name }))} initial={{ tab: one(sp.tab), filter: one(sp.filter), group: one(sp.group), fn: one(sp.fn) }} />;
}
