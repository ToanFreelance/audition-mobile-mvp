"use client";

import { useEffect } from "react";

/** Preserve existing email callback query and fragment while making the
 * integrated Preview start at account entry for every ordinary visit. */
export default function LegacyAuthRedirectBridge() {
  useEffect(() => {
    window.location.replace("/auth" + window.location.search + window.location.hash);
  }, []);
  return <a href="/auth">Đăng nhập DanceUp</a>;
}
