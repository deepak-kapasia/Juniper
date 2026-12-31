import { existsSync } from "node:fs";
import { MongoMemoryReplSet } from "mongodb-memory-server-core";
import mongoose from "mongoose";

// Demo and integration tests never read DB_URL or reuse an existing database.
export async function startSandbox(dbName = "juniper_sandbox") {
  const systemBinary =
    process.env.MONGOMS_SYSTEM_BINARY ||
    ["/opt/homebrew/bin/mongod", "/usr/local/bin/mongod", "/usr/bin/mongod"].find(existsSync);
  const server = await MongoMemoryReplSet.create({
    binary: systemBinary ? { systemBinary } : {},
    replSet: { count: 1, ip: "127.0.0.1" },
  });
  const stop = async () => {
    await mongoose.disconnect();
    await server.stop();
  };
  try {
    await mongoose.connect(server.getUri(), { dbName });
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}
