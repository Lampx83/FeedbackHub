import { TrashBoard } from "@/components/TrashBoard";
import { projectScope, allows } from "@/lib/admin-access";
import { prisma } from "@/lib/prisma";
import { requireAdminPage } from "../auth";

export const metadata = { title: "Thùng rác" };

export default async function TrashPage() {
  const admin = await requireAdminPage();
  const scope = await projectScope(admin);
  const ids = scope.all ? null : [...scope.roles].filter(([, r]) => allows(r, "manage")).map(([id]) => id);
  const projects = await prisma.project.findMany({ where: ids ? { id: { in: ids } } : {}, orderBy: { name: "asc" }, select: { slug: true, name: true } });
  return <TrashBoard projects={projects} />;
}
