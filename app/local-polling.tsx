"use client";

import { useRouter } from "next/navigation";
import { useEffect, useTransition } from "react";

export function LocalPolling() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    if (pending) return;
    const poll = window.setTimeout(() => startTransition(() => router.refresh()), 750);
    return () => window.clearTimeout(poll);
  }, [pending, router, startTransition]);

  return null;
}
