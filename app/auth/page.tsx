import { headers } from "next/headers";
import AccountAuthScreen from "../../components/entry/AccountAuthScreen";
import { getRecoveryConfiguration } from "../../lib/account-recovery";

export default async function AuthPage() {
  const config = getRecoveryConfiguration();
  const host = config ? (await headers()).get("host") : null;
  return <AccountAuthScreen recoveryEnabled={Boolean(config && new URL(config.origin).host === host)} />;
}
