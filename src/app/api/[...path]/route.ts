import { AppError } from "@/server/lib/errors";
import { route } from "@/server/lib/route";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Unknown API paths answer with the standard JSON error shape, not an HTML page. */
const notFound = route(() => {
  throw new AppError("not_found", "This API route does not exist.");
});

export {
  notFound as GET,
  notFound as POST,
  notFound as PUT,
  notFound as PATCH,
  notFound as DELETE,
};
