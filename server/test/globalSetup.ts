// Starts one in-memory MongoDB for the whole test run. Each test file uses its own database on it.
import fs from 'node:fs';
import { MongoMemoryServer } from 'mongodb-memory-server';
import type { TestProject } from 'vitest/node';

declare module 'vitest' {
  export interface ProvidedContext {
    mongoUri: string;
  }
}

// Reuse a locally installed mongod if there is one (no download); otherwise
// mongodb-memory-server downloads a MongoDB binary on first run.
const LOCAL_MONGOD = ['/opt/homebrew/bin/mongod', '/usr/local/bin/mongod', '/usr/bin/mongod'].find((p) => fs.existsSync(p));

let server: MongoMemoryServer | undefined;

export async function setup({ provide }: TestProject) {
  server = await MongoMemoryServer.create(
    process.env.MONGOMS_SYSTEM_BINARY || !LOCAL_MONGOD ? {} : { binary: { systemBinary: LOCAL_MONGOD } }
  );
  provide('mongoUri', server.getUri());
}

export async function teardown() {
  await server?.stop();
}
