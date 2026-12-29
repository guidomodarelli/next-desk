import { readSyncDocument } from "./model.js";

const DRIVE_ORIGIN = "https://www.googleapis.com";
const DRIVE_PATH = "/drive/v3";
const UPLOAD_PATH = "/upload/drive/v3/files";
const APP_DATA_FOLDER = "appDataFolder";
const RECORD_KIND = "next-desk-device-v1";
const DOCUMENT_LIMIT_BYTES = 5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 12_000;
const READ_BATCH_SIZE = 4;
const AUTH_REQUIRED = 401;
const NOT_FOUND = 404;
const ALREADY_CREATED = 409;

export class DriveRequestError extends Error {
  constructor(operation, status, cause) {
    super(`Google Drive ${operation} failed${status ? ` (HTTP ${status})` : ""}`, { cause });
    this.operation = operation;
    this.status = status;
  }
}

/** Uses the app-data folder and a caller-owned file per installation. */
export function openGoogleDrive(token, { fetcher = fetch } = {}) {
  async function request(operation, path, query, parameters = {}, allowedStatus) {
    const url = new URL(path, DRIVE_ORIGIN);
    url.search = new URLSearchParams(query).toString();

    let response;
    try {
      const signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
      response = await fetcher(url, {
        ...parameters, signal, cache: "no-store",
        headers: { ...parameters.headers, Authorization: `Bearer ${token}` },
      });
      // Include the body in the timeout and map JSON and network errors alike.
      if (!response.ok && response.status !== allowedStatus) throw new DriveRequestError(operation, response.status);
      if (response.status === allowedStatus) return null;
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength > DOCUMENT_LIMIT_BYTES) throw new DriveRequestError(operation);
      return buffer.byteLength ? JSON.parse(new TextDecoder().decode(buffer)) : null;
    } catch (error) {
      if (error instanceof DriveRequestError) throw error;
      throw new DriveRequestError(operation, undefined, error);
    }
  }

  async function account() {
    const { user } = await request("read account", `${DRIVE_PATH}/about`, { fields: "user(permissionId,emailAddress,photoLink)" });
    if (typeof user?.permissionId !== "string" || !user.permissionId) throw new DriveRequestError("read account");
    return { id: user.permissionId, email: user.emailAddress ?? "", photoLink: user.photoLink ?? "" };
  }

  async function listDeviceFiles() {
    const files = [];
    let pageToken;
    do {
      const page = await request("list devices", `${DRIVE_PATH}/files`, {
        spaces: APP_DATA_FOLDER,
        q: `appProperties has { key='kind' and value='${RECORD_KIND}' }`,
        fields: "nextPageToken,files(id,appProperties,md5Checksum,modifiedTime)",
        ...(pageToken && { pageToken }),
      });
      files.push(...page.files);
      pageToken = page.nextPageToken;
    } while (pageToken);
    return files;
  }

  async function readDeviceFile(fileId, expectedActor) {
    const document = await request("read device", `${DRIVE_PATH}/files/${encodeURIComponent(fileId)}`, { alt: "media" });
    try {
      const data = readSyncDocument(document);
      if (data.actor !== expectedActor) throw new Error("The device document does not match its metadata");
      return { ...data, json: JSON.stringify(document) };
    } catch (error) {
      throw new DriveRequestError("validate device", undefined, error);
    }
  }

  async function readOtherDevices(files, cache) {
    const documents = [];
    for (let start = 0; start < files.length; start += READ_BATCH_SIZE) {
      const batch = files.slice(start, start + READ_BATCH_SIZE);
      documents.push(...await Promise.all(batch.map(async ({ id, appProperties, md5Checksum }) => {
        const previous = cache.get(id);
        if (md5Checksum && previous?.checksum === md5Checksum) return previous.document;
        const document = await readDeviceFile(id, appProperties?.device);
        cache.set(id, { checksum: md5Checksum, document });
        return document;
      })));
    }
    const ids = new Set(files.map((file) => file.id));
    for (const id of cache.keys()) {
      if (!ids.has(id)) cache.delete(id);
    }
    return documents;
  }

  async function allocateFileId() {
    const { ids } = await request("allocate device file", `${DRIVE_PATH}/files/generateIds`, {
      count: "1", space: APP_DATA_FOLDER,
    });
    if (!ids?.[0]) throw new DriveRequestError("allocate device file");
    return ids[0];
  }

  async function writeDeviceFile(fileId, device, json, exists) {
    if (new Blob([json]).size > DOCUMENT_LIMIT_BYTES) throw new DriveRequestError("document too large");

    if (exists) {
      return request("update device", `${UPLOAD_PATH}/${encodeURIComponent(fileId)}`, {
        uploadType: "media", fields: "id",
      }, { method: "PATCH", headers: { "Content-Type": "application/json; charset=utf-8" }, body: json });
    }

    const boundary = `next-desk-${crypto.randomUUID()}`;
    const metadata = {
      id: fileId, name: "next-desk-device.json", mimeType: "application/json",
      parents: [APP_DATA_FOLDER], appProperties: { kind: RECORD_KIND, device },
    };
    const body = [
      `--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
      `--${boundary}\r\nContent-Type: application/json; charset=utf-8\r\n\r\n${json}\r\n`,
      `--${boundary}--\r\n`,
    ].join("");
    const created = await request("create device", UPLOAD_PATH, {
      uploadType: "multipart", fields: "id",
    }, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body }, ALREADY_CREATED);
    if (created) return created;
    // A previous attempt may have created the file after the response was lost.
    const previous = await readDeviceFile(fileId, device);
    if (previous.json !== json) return writeDeviceFile(fileId, device, json, true);
    return { id: fileId };
  }

  /** Otra instalación puede haber borrado antes el mismo archivo. */
  async function deleteDeviceFile(fileId) {
    await request("delete device", `${DRIVE_PATH}/files/${encodeURIComponent(fileId)}`, {}, { method: "DELETE" }, NOT_FOUND);
  }

  return {
    account, listDeviceFiles, readDeviceFile, readOtherDevices, allocateFileId, writeDeviceFile, deleteDeviceFile,
  };
}

export function isExpiredToken(error) {
  return error instanceof DriveRequestError && error.status === AUTH_REQUIRED;
}
