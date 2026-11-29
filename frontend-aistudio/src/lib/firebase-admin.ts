import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

function loadFirebaseProjectId(): string | undefined {
  const candidates: Array<URL | string> = [
    new URL('../../firebase-applet-config.json', import.meta.url),
    resolve(process.cwd(), 'firebase-applet-config.json'),
  ];

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(readFileSync(candidate, 'utf8')) as {
        projectId?: string;
      };
      if (parsed.projectId) {
        return parsed.projectId;
      }
    } catch {
      // Try next candidate path
    }
  }

  return process.env.GOOGLE_CLOUD_PROJECT || process.env.GCLOUD_PROJECT;
}

if (!getApps().length) {
  const projectId = loadFirebaseProjectId();
  initializeApp(projectId ? { projectId } : undefined);
}

export const adminAuth = getAuth();
