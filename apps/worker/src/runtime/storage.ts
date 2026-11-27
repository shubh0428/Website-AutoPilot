import type { Db, Storage } from "@autopilot/core";

export function createStorage(db: Db): Storage {
  return {
    async put(bucket, path, body, contentType) {
      const { error } = await db.storage.from(bucket).upload(path, body, { contentType, upsert: true });
      if (error) throw new Error(`storage put failed: ${error.message}`);
      return path;
    },
    async get(bucket, path) {
      const { data, error } = await db.storage.from(bucket).download(path);
      if (error || !data) return null;
      return new Uint8Array(await data.arrayBuffer());
    },
    async signedUrl(bucket, path, expiresInSeconds = 3600) {
      const { data } = await db.storage.from(bucket).createSignedUrl(path, expiresInSeconds);
      return data?.signedUrl ?? null;
    },
  };
}
