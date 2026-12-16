import type { ReactNode } from "react";
import type { Staff } from "@/api/contracts";
import { useRead } from "@/app/queries";
import { PageState } from "@/components/PageState";
export function StaffData({
  children,
}: {
  children: (data: Staff, refresh: () => void) => ReactNode;
}) {
  const q = useRead<Staff>("rad/staff");
  if (q.isError) return <PageState error={q.error} retry={() => q.refetch()} />;
  if (q.isPending) return <PageState />;
  return children(q.data, () => {
    void q.refetch();
  });
}
