import * as React from "react";
import { createFileRoute } from "@tanstack/react-router";

import { ViewLoadingFallback } from "@/shared/ui/ViewLoadingFallback";

const DashboardScreen = React.lazy(async () => {
  const module = await import("@/features/dashboard/ui/DashboardScreen");
  return { default: module.DashboardScreen };
});

export const Route = createFileRoute("/dashboard")({
  component: DashboardRouteComponent,
});

function DashboardRouteComponent() {
  return (
    <React.Suspense fallback={<ViewLoadingFallback includeHeader kind="pulse" />}>
      <DashboardScreen />
    </React.Suspense>
  );
}
