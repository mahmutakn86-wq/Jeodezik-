import type { GridConfig } from './geodesy';

export interface SavedProject {
  id: string;
  savedAt: string;
  config: GridConfig;
  pointCount: number;
  areaM2: number;
}

const STORAGE_KEY = 'akinci_geodezik_projeler_v1';

export function loadSavedProjects(): SavedProject[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedProject =>
        item &&
        typeof item.id === 'string' &&
        typeof item.savedAt === 'string' &&
        item.config &&
        typeof item.config.name === 'string'
    );
  } catch {
    return [];
  }
}

export function persistSavedProjects(projects: SavedProject[]): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(projects));
  } catch {
    // Storage quota full or blocked
  }
}

export function createSavedProject(
  config: GridConfig,
  pointCount: number,
  areaM2: number
): SavedProject {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const savedAt = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`;
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    savedAt,
    config: { ...config },
    pointCount,
    areaM2,
  };
}
