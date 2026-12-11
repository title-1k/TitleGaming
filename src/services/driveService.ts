import { clearDriveAccessToken } from '../lib/firebase';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const APP_FOLDER_NAME = 'Cartridge Jigsaw Pictures';

let cachedFolderId: string | null = null;

export interface UploadedDrivePicture {
  driveFileId: string;
  imageUrl: string;
  name: string;
}

export function getDrivePrimaryImageUrl(fileId: string): string {
  return `https://lh3.googleusercontent.com/d/${encodeURIComponent(fileId)}=w1600`;
}

export function getDriveFallbackImageUrl(fileId: string): string {
  return `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600`;
}

async function parseDriveError(res: Response): Promise<string> {
  if (res.status === 401) {
    clearDriveAccessToken();
    return 'Google Drive session expired. Please reconnect Google Drive.';
  }
  try {
    const data = (await res.json()) as { error?: { message?: string } };
    return data.error?.message || `Google Drive request failed (${res.status}).`;
  } catch {
    return `Google Drive request failed (${res.status}).`;
  }
}

async function ensureAppFolder(accessToken: string): Promise<string> {
  if (cachedFolderId) return cachedFolderId;

  const q = encodeURIComponent(
    `name = '${APP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await fetch(
    `${DRIVE_API_BASE}/files?q=${q}&fields=files(id,name)&pageSize=1`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!searchRes.ok) {
    throw new Error(await parseDriveError(searchRes));
  }

  const searchJson = (await searchRes.json()) as { files?: { id: string; name: string }[] };
  if (searchJson.files && searchJson.files.length > 0) {
    cachedFolderId = searchJson.files[0].id;
    return cachedFolderId;
  }

  const createRes = await fetch(`${DRIVE_API_BASE}/files?fields=id`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: APP_FOLDER_NAME,
      mimeType: 'application/vnd.google-apps.folder',
    }),
  });

  if (!createRes.ok) {
    throw new Error(await parseDriveError(createRes));
  }

  const created = (await createRes.json()) as { id: string };
  cachedFolderId = created.id;
  return cachedFolderId;
}

export async function compressImageToJpegBlob(file: File): Promise<Blob> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image.'));
      el.src = objectUrl;
    });

    const maxDim = 1600;
    const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth, img.naturalHeight));
    const targetW = Math.max(1, Math.round(img.naturalWidth * ratio));
    const targetH = Math.max(1, Math.round(img.naturalHeight * ratio));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not prepare image for upload.');
    }

    ctx.drawImage(img, 0, 0, targetW, targetH);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.88)
    );
    if (!blob) {
      throw new Error('Could not encode image for Google Drive.');
    }
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function uploadPictureToDrive(
  accessToken: string,
  file: File,
  levelLabel?: string
): Promise<UploadedDrivePicture> {
  const folderId = await ensureAppFolder(accessToken);
  const jpegBlob = await compressImageToJpegBlob(file);

  const sanitizedBase = (levelLabel || file.name.replace(/\.[^.]+$/, '') || 'jigsaw-level')
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .slice(0, 50);
  const fileName = `${sanitizedBase || 'jigsaw-level'}-${Date.now()}.jpg`;

  const metadata = {
    name: fileName,
    mimeType: 'image/jpeg',
    parents: [folderId],
  };

  const form = new FormData();
  form.append(
    'metadata',
    new Blob([JSON.stringify(metadata)], { type: 'application/json' })
  );
  form.append('file', jpegBlob, fileName);

  const uploadRes = await fetch(
    `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      body: form,
    }
  );

  if (!uploadRes.ok) {
    throw new Error(await parseDriveError(uploadRes));
  }

  const uploaded = (await uploadRes.json()) as { id: string; name: string };

  // Grant unlisted reader permission so the shared player (via her Gmail login) can load the picture
  const permRes = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(uploaded.id)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    }
  );

  if (!permRes.ok) {
    throw new Error(await parseDriveError(permRes));
  }

  return {
    driveFileId: uploaded.id,
    imageUrl: getDrivePrimaryImageUrl(uploaded.id),
    name: uploaded.name,
  };
}

export async function deleteDrivePicture(accessToken: string, fileId: string): Promise<void> {
  if (!fileId) return;
  const res = await fetch(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (res.status === 404) {
    return;
  }

  if (!res.ok) {
    throw new Error(await parseDriveError(res));
  }
}
