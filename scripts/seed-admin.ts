/**
 * Creates an admin account, or makes an existing account an admin.
 *   ADMIN_PASSWORD='a-strong-password' pnpm seed:admin admin@example.com "Admin"
 * The password comes from the environment so it does not end up in shell history.
 */
import "../src/server/lib/load-env";
import { signupSchema } from "../src/shared/schemas";
import { hashPassword } from "../src/server/lib/auth";
import { ensureIndexes } from "../src/server/lib/indexes";
import { closeMongo, connectMongo } from "../src/server/lib/mongo";
import { usersCollection } from "../src/server/services/users";
import { ObjectId } from "mongodb";

async function main(): Promise<void> {
  const [email, name = "Admin"] = process.argv.slice(2);
  const input = signupSchema.parse({ email, name, password: process.env.ADMIN_PASSWORD ?? "" });

  await connectMongo();
  await ensureIndexes();
  const result = await usersCollection().updateOne(
    { email: input.email },
    {
      $set: { role: "admin", name: input.name, passwordHash: await hashPassword(input.password) },
      $setOnInsert: { _id: new ObjectId(), email: input.email, createdAt: new Date() },
    },
    { upsert: true },
  );
  console.log(
    result.upsertedCount ? `Created admin ${input.email}` : `Updated ${input.email} to admin`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => closeMongo());
