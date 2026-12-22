// Unit tests never connect anywhere, but code that reads config needs valid values.
process.env.MONGODB_URI ??= "mongodb://localhost:27018/krikbuzz_unit?replicaSet=rs0";
process.env.REDIS_URL ??= "redis://:krikbuzz-dev@localhost:6379/2";
process.env.JWT_SECRET ??= "unit-test-secret-that-is-at-least-32-chars";
process.env.ADMIN_EMAILS ??= "admin@test.local";

// Unit tests never call a real AI, whatever .env says.
process.env.AI_PROVIDER = "mock";
process.env.AI_API_KEY = "";
// Never send real pushes from tests.
process.env.VAPID_PUBLIC_KEY = "";
process.env.VAPID_PRIVATE_KEY = "";
