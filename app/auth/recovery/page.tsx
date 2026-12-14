import type { Metadata } from "next";
import AccountRecoveryScreen from "../../../components/entry/AccountRecoveryScreen";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Quên mật khẩu | Audition", referrer: "no-referrer" };

export default function RecoveryPage() {
  return <AccountRecoveryScreen />;
}
