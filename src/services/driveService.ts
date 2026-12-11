import { clearDriveAccessToken } from '../lib/firebase';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const APP_FOLDER_NAME = 'TitleGames';

let cachedFolderId: string | null = null;

export interface SelectedDrivePicture {
  driveFileId: string;
  imageUrl: string;
  name: string;
  isPublicReadable: boolean;
}

export interface UploadedDrivePicture {
  driveFileId: string;
  imageUrl: string;
  name: string;
}

interface GooglePickerDoc {
  id: string;
  name: string;
  mimeType?: string;
}

interface GooglePickerResponse {
  action: string;
  docs?: GooglePickerDoc[];
}

interface GooglePickerGlobal {
  picker: {
    Action: {
      PICKED: string;
      CANCEL: string;
    };
    ViewId: {
      DOCS: string;
      DOCS_IMAGES: string;
    };
    DocsView: new (viewId?: string) => {
      setIncludeFolders: (include: boolean) => GooglePickerDocsView;
      setSelectFolderEnabled: (enabled: boolean) => GooglePickerDocsView;
      setMimeTypes: (mimeTypes: string) => GooglePickerDocsView;
    };
    PickerBuilder: new () => {
      addView: (view: unknown) => GooglePickerBuilder;
      setOAuthToken: (token: string) => GooglePickerBuilder;
      setCallback: (cb: (data: GooglePickerResponse) => void) => GooglePickerBuilder;
      setOrigin: (origin: string) => GooglePickerBuilder;
      setTitle: (title: string) => GooglePickerBuilder;
      build: () => { setVisible: (visible: boolean) => void };
    };
  };
}

type GooglePickerDocsView = InstanceType<GooglePickerGlobal['picker']['DocsView']>;
type GooglePickerBuilder = InstanceType<GooglePickerGlobal['picker']['PickerBuilder']>;

declare global {
  interface Window {
    gapi?: {
      load: (
        api: string,
        options: { callback: () => void; onerror?: (err: unknown) => void } | (() => void)
      ) => void;
    };
    google?: GooglePickerGlobal;
  }
}

let pickerLoaderPromise: Promise<void> | null = null;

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

async function createTitleGamesFolder(accessToken: string): Promise<string> {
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

async function ensureTitleGamesFolder(accessToken: string): Promise<string> {
  if (cachedFolderId) return cachedFolderId;

  const q = encodeURIComponent(
    `name = '${APP_FOLDER_NAME}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchRes = await fetch(
    `${DRIVE_API_BASE}/files?q=${q}&fields=files(id,name)&pageSize=5`,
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

  return createTitleGamesFolder(accessToken);
}

async function compressImageToJpegBlob(file: File): Promise<Blob> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () =>
        reject(new Error('Could not read the selected picture. Please try JPEG or PNG.'));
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
      throw new Error('Could not encode picture for Google Drive.');
    }
    return blob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function postMultipartUpload(
  accessToken: string,
  folderId: string,
  fileName: string,
  jpegBlob: Blob
): Promise<Response> {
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

  return fetch(`${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });
}

export async function uploadPictureToDrive(
  accessToken: string,
  file: File,
  levelLabel?: string
): Promise<UploadedDrivePicture> {
  let folderId = await ensureTitleGamesFolder(accessToken);
  const jpegBlob = await compressImageToJpegBlob(file);

  const sanitizedBase = (levelLabel || file.name.replace(/\.[^.]+$/, '') || 'jigsaw-level')
    .replace(/[^a-zA-Z0-9_\- ]/g, '')
    .trim()
    .slice(0, 50);
  const fileName = `${sanitizedBase || 'jigsaw-level'}-${Date.now()}.jpg`;

  let uploadRes = await postMultipartUpload(accessToken, folderId, fileName, jpegBlob);

  // If an existing folder with the same name wasn't app-created (drive.file scope), create an app-accessible TitleGames folder
  if (uploadRes.status === 403 || uploadRes.status === 404) {
    cachedFolderId = null;
    folderId = await createTitleGamesFolder(accessToken);
    uploadRes = await postMultipartUpload(accessToken, folderId, fileName, jpegBlob);
  }

  if (!uploadRes.ok) {
    throw new Error(await parseDriveError(uploadRes));
  }

  const uploaded = (await uploadRes.json()) as { id: string; name: string };

  // Grant link-reader permission on the newly uploaded picture so players can view it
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

function loadGooglePickerApi(): Promise<void> {
  if (window.google?.picker) {
    return Promise.resolve();
  }
  if (pickerLoaderPromise) {
    return pickerLoaderPromise;
  }

  pickerLoaderPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!window.gapi?.load) {
        pickerLoaderPromise = null;
        reject(new Error('Google Picker script failed to initialize.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => {
          if (window.google?.picker) {
            resolve();
          } else {
            pickerLoaderPromise = null;
            reject(new Error('Google Picker failed to load.'));
          }
        },
        onerror: () => {
          pickerLoaderPromise = null;
          reject(new Error('Could not load Google Picker.'));
        },
      });
    };

    if (window.gapi?.load) {
      loadPickerModule();
      return;
    }

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existingScript) {
      existingScript.addEventListener('load', loadPickerModule, { once: true });
      existingScript.addEventListener(
        'error',
        () => {
          pickerLoaderPromise = null;
          reject(new Error('Could not load Google API script.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerLoaderPromise = null;
      reject(new Error('Could not load Google API script.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoaderPromise;
}

export async function checkDrivePictureLinkReadable(
  accessToken: string,
  fileId: string
): Promise<{ name: string; isPublicReadable: boolean }> {
  const res = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?fields=id,name,permissions(id,type,role)`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    }
  );

  if (!res.ok) {
    throw new Error(await parseDriveError(res));
  }

  const data = (await res.json()) as {
    id: string;
    name?: string;
    permissions?: { id: string; type: string; role: string }[];
  };

  const isPublicReadable = Boolean(
    data.permissions?.some((p) => p.type === 'anyone')
  );

  return {
    name: data.name || 'Drive Picture',
    isPublicReadable,
  };
}

export async function enableDrivePictureLinkViewing(
  accessToken: string,
  fileId: string
): Promise<void> {
  const permRes = await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/permissions`,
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
}

export async function pickPictureFromGoogleDrive(
  accessToken: string
): Promise<SelectedDrivePicture | null> {
  await loadGooglePickerApi();

  const pickerGlobal = window.google?.picker;
  if (!pickerGlobal) {
    throw new Error('Google Picker is not available.');
  }

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  const pickedDoc = await new Promise<GooglePickerDoc | null>((resolve) => {
    const imagesView = new pickerGlobal.DocsView(pickerGlobal.ViewId.DOCS_IMAGES)
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);

    const driveView = new pickerGlobal.DocsView(pickerGlobal.ViewId.DOCS)
      .setMimeTypes('image/jpeg,image/png,image/webp,image/gif,image/heic,image/heif')
      .setIncludeFolders(true)
      .setSelectFolderEnabled(false);

    const picker = new pickerGlobal.PickerBuilder()
      .setTitle('Select a Picture from Google Drive')
      .addView(imagesView)
      .addView(driveView)
      .setOAuthToken(accessToken)
      .setOrigin(pickerOrigin)
      .setCallback((data: GooglePickerResponse) => {
        if (data.action === pickerGlobal.Action.PICKED && data.docs && data.docs.length > 0) {
          resolve(data.docs[0]);
        } else if (data.action === pickerGlobal.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();

    picker.setVisible(true);
  });

  if (!pickedDoc) {
    return null;
  }

  let isPublicReadable = false;
  let resolvedName = pickedDoc.name || 'Drive Picture';
  try {
    const status = await checkDrivePictureLinkReadable(accessToken, pickedDoc.id);
    isPublicReadable = status.isPublicReadable;
    resolvedName = status.name || resolvedName;
  } catch {
    isPublicReadable = false;
  }

  return {
    driveFileId: pickedDoc.id,
    imageUrl: getDrivePrimaryImageUrl(pickedDoc.id),
    name: resolvedName,
    isPublicReadable,
  };
}
