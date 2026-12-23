// Starts the replica set rs0 and creates the three MongoDB users (architecture.md §11.3).
// Safe to run again, e.g. to change a password. Run it on server-2 itself:
//   ADMIN_PASSWORD=… APP_PASSWORD=… BACKUP_PASSWORD=… \
//     mongosh --quiet "mongodb://127.0.0.1:27017/admin?directConnection=true" create-users.js
const { ADMIN_PASSWORD, APP_PASSWORD, BACKUP_PASSWORD } = process.env;
const HOST = process.env.RS_HOST || "10.10.0.2:27017";
for (const password of [ADMIN_PASSWORD, APP_PASSWORD, BACKUP_PASSWORD]) {
  if (!/^[A-Za-z0-9]{24,}$/.test(password ?? "")) {
    throw new Error("set all three passwords, 24+ letters and digits: openssl rand -hex 24");
  }
}

const admin = db.getSiblingDB("admin");
const signIn = () => admin.auth("admin", ADMIN_PASSWORD);

let firstRun = false;
try {
  signIn();
} catch {
  firstRun = true;
}
if (firstRun) {
  try {
    rs.initiate({ _id: "rs0", members: [{ _id: 0, host: HOST }] });
  } catch (error) {
    if (error.codeName !== "AlreadyInitialized") throw error;
  }
  while (!db.hello().isWritablePrimary) sleep(500);
  // MongoDB lets someone on the server itself create the very first user without signing in.
  admin.createUser({ user: "admin", pwd: ADMIN_PASSWORD, roles: ["root"] });
  signIn();
}

const users = [
  ["krikbuzz_app", APP_PASSWORD, [{ role: "readWrite", db: "krikbuzz" }]],
  ["backup", BACKUP_PASSWORD, ["backup"]],
];
for (const [user, pwd, roles] of users) {
  if (admin.getUser(user)) admin.updateUser(user, { pwd, roles });
  else admin.createUser({ user, pwd, roles });
}
print(
  `rs0 is up; users: ${admin
    .getUsers()
    .users.map((u) => u.user)
    .join(", ")}`,
);
