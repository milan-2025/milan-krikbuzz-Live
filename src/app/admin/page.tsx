import { AppHeader } from "@/components/AppHeader";
import { AdminSettingsPanel } from "./AdminSettingsPanel";

export const metadata = { title: "Admin settings · Krikbuzz Live" };

/** Admin settings (decision 8). The page is public; the settings API checks the role. */
export default function AdminPage() {
  return (
    <>
      <AppHeader />
      <main id="main" tabIndex={-1} className="mx-auto max-w-xl px-4 py-8">
        <h1 className="text-2xl font-extrabold tracking-tight">Admin settings</h1>
        <AdminSettingsPanel />
      </main>
    </>
  );
}
