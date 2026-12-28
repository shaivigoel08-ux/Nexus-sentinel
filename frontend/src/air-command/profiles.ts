import {
  DEFAULT_AIR_SETTINGS,
  createDefaultGestureMappings,
  type AirCommandSettings,
  type GestureProfile,
} from "./types";

const STORAGE_KEY = "nexus_air_command_profiles_v1";
const ACTIVE_KEY = "nexus_air_command_active_profile_v1";

function mergeSettings(raw: Partial<AirCommandSettings> | undefined): AirCommandSettings {
  if (!raw || typeof raw !== "object") return { ...DEFAULT_AIR_SETTINGS, gestureMappings: createDefaultGestureMappings() };
  return {
    ...DEFAULT_AIR_SETTINGS,
    ...raw,
    spatialBounds: {
      ...DEFAULT_AIR_SETTINGS.spatialBounds,
      ...(raw.spatialBounds ?? {}),
    },
    thresholds: {
      ...DEFAULT_AIR_SETTINGS.thresholds,
      ...(raw.thresholds ?? {}),
    },
    gestureMappings: {
      ...createDefaultGestureMappings(),
      ...(raw.gestureMappings ?? {}),
    },
    customTemplates: Array.isArray(raw.customTemplates) ? raw.customTemplates : [],
  };
}

export function createDefaultProfile(): GestureProfile {
  return {
    id: "default-operator",
    name: "Operator Default",
    updatedAt: new Date().toISOString(),
    settings: mergeSettings(undefined),
    calibrationHistory: [],
  };
}

/**
 * Loads non-sensitive gesture preference profiles from localStorage.
 * Never stores camera footage or biometric identities.
 */
export function loadProfiles(): { profiles: GestureProfile[]; activeId: string } {
  const fallback = createDefaultProfile();
  if (typeof window === "undefined") {
    return { profiles: [fallback], activeId: fallback.id };
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { profiles: [fallback], activeId: fallback.id };
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return { profiles: [fallback], activeId: fallback.id };
    }
    const profiles: GestureProfile[] = parsed
      .filter((p): p is GestureProfile => Boolean(p && typeof p === "object" && "id" in p && "name" in p))
      .map((p) => ({
        id: String(p.id),
        name: String(p.name).slice(0, 48),
        updatedAt: typeof p.updatedAt === "string" ? p.updatedAt : new Date().toISOString(),
        settings: mergeSettings(p.settings),
        calibrationHistory: Array.isArray(p.calibrationHistory) ? p.calibrationHistory.slice(0, 10) : [],
      }));
    if (profiles.length === 0) return { profiles: [fallback], activeId: fallback.id };
    const storedActive = window.localStorage.getItem(ACTIVE_KEY);
    const activeId = profiles.some((p) => p.id === storedActive) ? String(storedActive) : profiles[0].id;
    return { profiles, activeId };
  } catch {
    return { profiles: [fallback], activeId: fallback.id };
  }
}

export function saveProfiles(profiles: GestureProfile[], activeId: string) {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(profiles));
    window.localStorage.setItem(ACTIVE_KEY, activeId);
  } catch {
    // Gracefully ignore storage quota / privacy mode errors
  }
}

export function createProfile(name: string, baseSettings?: AirCommandSettings): GestureProfile {
  return {
    id: `profile-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: name.trim().slice(0, 48) || "Custom Profile",
    updatedAt: new Date().toISOString(),
    settings: mergeSettings(baseSettings),
    calibrationHistory: [],
  };
}
