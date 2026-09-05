"use client";

import dynamic from "next/dynamic";

// Client-only render: @chenglou/pretext measures text during render and
// throws without a DOM canvas (no OffscreenCanvas in Node), so the app
// must never be prerendered on the server. See docs/nextjs-migration/plan.md §3.1.
const Strata = dynamic(() => import("../src/App"), {
  ssr: false,
  loading: () => <div className="h-full w-full bg-canvas" />,
});

export default function Page() {
  return <Strata />;
}