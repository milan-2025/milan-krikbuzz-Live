import { safeNextPath } from "@/client/safe-next";
import { AppHeader } from "@/components/AppHeader";
import { LoginScreen } from "./LoginScreen";

export const metadata = { title: "Sign in · Krikbuzz Live" };

/** The sign-in page, for direct links; inside the app the same form opens as a sheet. */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  return (
    <>
      <AppHeader action={<span />} />
      <main id="main" tabIndex={-1} className="mx-auto max-w-md px-4 py-8">
        <LoginScreen next={safeNextPath(params.next)} join={params.mode === "join"} />
      </main>
    </>
  );
}
