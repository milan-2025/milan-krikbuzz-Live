import { notFound } from "next/navigation";
import { AppHeader } from "@/components/AppHeader";
import { DevPreview } from "./DevPreview";

export const metadata = { title: "Design preview · Krikbuzz Live" };

/** Dev-only: design tokens in both themes and the raw live feed. Not served in production. */
export default function DevPage() {
  if (process.env.NODE_ENV === "production") notFound();
  return (
    <>
      <AppHeader />
      <DevPreview />
    </>
  );
}
