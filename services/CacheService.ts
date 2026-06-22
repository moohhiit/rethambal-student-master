/**
 * CacheService.ts
 * ─────────────────────────────────────────────────────────────────────────
 * Local cache using AsyncStorage with TTL (Time-To-Live) support.
 * Multiple students ke saath kaam karta hai.
 *
 * Har cache entry ka format:
 *   { data, cachedAt, expiresAt }
 *
 * Usage:
 *   import CacheService, { CacheKeys, CacheTTL } from './CacheService';
 *
 *   // Store
 *   await CacheService.set(CacheKeys.studentProfile('abc123'), data, CacheTTL.PROFILE);
 *
 *   // Get
 *   const data = await CacheService.get(CacheKeys.studentProfile('abc123'));
 *
 *   // Auto fetch + cache
 *   const { data, fromCache } = await CacheService.getOrFetch(
 *     CacheKeys.studentAttendance('abc123'),
 *     () => supabase.from('student_attendance').select('*').eq('student_id', 'abc123'),
 *     CacheTTL.SHORT
 *   );
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

// ─── TTL Constants (seconds) ──────────────────────────────────────────────────
export const CacheTTL = {
  STATIC:   7 * 24 * 60 * 60,  // 7 din  — grades, sections, subjects
  PROFILE:  24 * 60 * 60,      // 24 ghante — student profile, class info
  STANDARD: 30 * 60,           // 30 min — timetable, homework, announcements
  SHORT:    5 * 60,            // 5 min  — attendance, exam marks, fees
  NEVER:    0,                 // Kabhi expire na ho
} as const;

// ─── Cache Key Factories ──────────────────────────────────────────────────────
export const CacheKeys = {
  // Session (multiple students)
  linkedStudents:   'cache:session:linkedStudents',
  activeStudent:    'cache:session:activeStudent',

  // Per-student data  (studentId pass karo)
  studentProfile:    (id: string) => `cache:s:${id}:profile`,
  studentClass:      (id: string) => `cache:s:${id}:class`,
  studentFees:       (id: string) => `cache:s:${id}:fees`,
  studentAttendance: (id: string) => `cache:s:${id}:attendance`,
  studentExamMarks:  (id: string) => `cache:s:${id}:exammarks`,
  studentHomework:   (id: string) => `cache:s:${id}:homework`,
  studentTimetable:  (id: string) => `cache:s:${id}:timetable`,
  studentHealth:     (id: string) => `cache:s:${id}:health`,
  studentDiscipline: (id: string) => `cache:s:${id}:discipline`,

  // School-wide (sab students share karte hain)
  announcements:   (classId?: string) =>
    classId ? `cache:school:announcements:${classId}` : 'cache:school:announcements:all',
  schoolSettings:  'cache:school:settings',
  grades:          'cache:school:grades',
  sections:        'cache:school:sections',
  subjects:        'cache:school:subjects',

  // Bulk invalidation ke liye prefix
  PREFIX: {
    student:       (id: string) => `cache:s:${id}:`,
    allStudents:   'cache:s:',
    school:        'cache:school:',
    session:       'cache:session:',
    all:           'cache:',
  },
} as const;

// ─── Internal entry shape ─────────────────────────────────────────────────────
interface CacheEntry<T> {
  data: T;
  cachedAt: number;   // ms timestamp
  expiresAt: number;  // ms timestamp (0 = never)
}

export interface CacheMeta {
  cachedAt: Date;
  expiresAt: Date | null;
  isExpired: boolean;
}

// ─── CacheService ─────────────────────────────────────────────────────────────
const CacheService = {

  // ── WRITE ──────────────────────────────────────────────────────────────────

  /**
   * Ek value cache mein store karo.
   * @param ttlSeconds  0 = kabhi expire na ho
   */
  async set<T>(
    key: string,
    data: T,
    ttlSeconds: number = CacheTTL.STANDARD,
  ): Promise<void> {
    try {
      const now = Date.now();
      const entry: CacheEntry<T> = {
        data,
        cachedAt: now,
        expiresAt: ttlSeconds > 0 ? now + ttlSeconds * 1000 : 0,
      };
      await AsyncStorage.setItem(key, JSON.stringify(entry));
    } catch (err) {
      console.warn(`[Cache] set("${key}") failed:`, err);
    }
  },

  // ── READ ───────────────────────────────────────────────────────────────────

  /**
   * Cache se value nikalo.
   * @returns data | null  (null = missing ya expired)
   */
  async get<T>(key: string): Promise<T | null> {
    try {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return null;

      const entry: CacheEntry<T> = JSON.parse(raw);
      const now = Date.now();

      // Expired check (0 = never expires)
      if (entry.expiresAt !== 0 && now > entry.expiresAt) {
        // Silently remove stale entry
        AsyncStorage.removeItem(key).catch(() => {});
        return null;
      }

      return entry.data;
    } catch (err) {
      console.warn(`[Cache] get("${key}") failed:`, err);
      return null;
    }
  },

  /** Key fresh hai ya nahi */
  async isValid(key: string): Promise<boolean> {
    return (await CacheService.get(key)) !== null;
  },

  /** Data ke bina sirf metadata lo (last updated, expires kab) */
  async getMeta(key: string): Promise<CacheMeta | null> {
    try {
      const raw = await AsyncStorage.getItem(key);
      if (!raw) return null;
      const entry: CacheEntry<unknown> = JSON.parse(raw);
      const now = Date.now();
      const isExpired = entry.expiresAt !== 0 && now > entry.expiresAt;
      return {
        cachedAt: new Date(entry.cachedAt),
        expiresAt: entry.expiresAt ? new Date(entry.expiresAt) : null,
        isExpired,
      };
    } catch {
      return null;
    }
  },

  // ── GET OR FETCH (main workhorse) ──────────────────────────────────────────

  /**
   * ★ Sabse important function ★
   *
   * Cache fresh hai  → cached data return karo (server hit nahi)
   * Cache stale/missing → fetcher() call karo → cache karo → return karo
   *
   * @param key           CacheKeys se lena
   * @param fetcher       Supabase query ya koi bhi async function
   * @param ttlSeconds    CacheTTL constant
   * @param forceRefresh  true = pull-to-refresh ke liye
   *
   * @example
   * const { data, fromCache } = await CacheService.getOrFetch(
   *   CacheKeys.studentAttendance(studentId),
   *   () => supabase.from('student_attendance')
   *          .select('*')
   *          .eq('student_id', studentId),
   *   CacheTTL.SHORT
   * );
   * if (fromCache) console.log('Local se aaya');
   */
  async getOrFetch<T>(
    key: string,
    fetcher: () => Promise<{ data: T; error: any } | T>,
    ttlSeconds: number = CacheTTL.STANDARD,
    forceRefresh = false,
  ): Promise<{ data: T | null; fromCache: boolean; error?: any }> {

    // 1️⃣ Cache check (jab tak force refresh na ho)
    if (!forceRefresh) {
      const cached = await CacheService.get<T>(key);
      if (cached !== null) {
        return { data: cached, fromCache: true };
      }
    }

    // 2️⃣ Server se fetch
    try {
      const result = await fetcher();

      // Supabase-style { data, error } object handle karo
      if (
        result !== null &&
        typeof result === 'object' &&
        'error' in (result as object) &&
        'data' in (result as object)
      ) {
        const { data, error } = result as { data: T; error: any };
        if (error) return { data: null, fromCache: false, error };
        if (data != null) await CacheService.set(key, data, ttlSeconds);
        return { data, fromCache: false };
      }

      // Raw data
      const raw = result as T;
      if (raw != null) await CacheService.set(key, raw, ttlSeconds);
      return { data: raw, fromCache: false };

    } catch (err: any) {
      console.warn(`[Cache] fetcher("${key}") threw:`, err);
      return { data: null, fromCache: false, error: err };
    }
  },

  // ── INVALIDATION ───────────────────────────────────────────────────────────

  /** Single key hata do */
  async invalidate(key: string): Promise<void> {
    try {
      await AsyncStorage.removeItem(key);
    } catch (err) {
      console.warn(`[Cache] invalidate("${key}") failed:`, err);
    }
  },

  /** Ek prefix se shuru hone wale saare keys hata do */
  async invalidatePrefix(prefix: string): Promise<number> {
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const toRemove = allKeys.filter((k) => k.startsWith(prefix));
      if (toRemove.length > 0) {
        await AsyncStorage.multiRemove(toRemove);
        console.log(`[Cache] Removed ${toRemove.length} keys with prefix "${prefix}"`);
      }
      return toRemove.length;
    } catch (err) {
      console.warn(`[Cache] invalidatePrefix("${prefix}") failed:`, err);
      return 0;
    }
  },

  /**
   * Ek student ka saara cache clear karo
   * (student switch ya logout pe call karo)
   */
  async invalidateStudent(studentId: string): Promise<void> {
    await CacheService.invalidatePrefix(CacheKeys.PREFIX.student(studentId));
  },

  /**
   * Saare students ka cache clear karo
   * (fresh login ya account change pe)
   */
  async invalidateAllStudents(): Promise<void> {
    await CacheService.invalidatePrefix(CacheKeys.PREFIX.allStudents);
  },

  /** Poora cache saaf karo (session/auth data safe rahega) */
  async clearAll(): Promise<void> {
    await CacheService.invalidatePrefix(CacheKeys.PREFIX.all);
  },

  // ── MULTIPLE STUDENTS HELPERS ──────────────────────────────────────────────

  /**
   * Multiple students ki list cache karo
   * Login ke baad call karo
   */
  async saveLinkedStudents<T>(students: T[]): Promise<void> {
    await CacheService.set(
      CacheKeys.linkedStudents,
      students,
      CacheTTL.NEVER, // Session expire hone tak rakho
    );
  },

  /** Cached linked students list nikalo */
  async getLinkedStudents<T>(): Promise<T[] | null> {
    return CacheService.get<T[]>(CacheKeys.linkedStudents);
  },

  /** Active student cache karo */
  async saveActiveStudent<T>(student: T): Promise<void> {
    await CacheService.set(
      CacheKeys.activeStudent,
      student,
      CacheTTL.NEVER,
    );
  },

  /** Active student nikalo */
  async getActiveStudent<T>(): Promise<T | null> {
    return CacheService.get<T>(CacheKeys.activeStudent);
  },

  /**
   * Student switch karo — active student update karo
   * Purane student ka data clear nahi hota (switch back ke liye)
   */
  async switchStudent<T>(newActiveStudent: T): Promise<void> {
    await CacheService.saveActiveStudent(newActiveStudent);
  },

  // ── DEBUG ──────────────────────────────────────────────────────────────────

  /** Saare cache keys list karo status ke saath */
  async debugListKeys(): Promise<Array<{
    key: string;
    valid: boolean;
    cachedAt: string;
    expiresAt: string;
  }>> {
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const cacheKeys = allKeys.filter((k) => k.startsWith('cache:'));
      const now = Date.now();
      const results = [];

      for (const key of cacheKeys) {
        const raw = await AsyncStorage.getItem(key);
        if (!raw) continue;
        try {
          const entry: CacheEntry<unknown> = JSON.parse(raw);
          results.push({
            key,
            valid: entry.expiresAt === 0 || now < entry.expiresAt,
            cachedAt: new Date(entry.cachedAt).toLocaleString('en-IN'),
            expiresAt: entry.expiresAt
              ? new Date(entry.expiresAt).toLocaleString('en-IN')
              : 'Never',
          });
        } catch {
          results.push({ key, valid: false, cachedAt: 'parse error', expiresAt: '-' });
        }
      }
      return results;
    } catch {
      return [];
    }
  },

  /** Cache ki total size estimate karo (bytes) */
  async debugGetSize(): Promise<{ keys: number; estimatedBytes: number }> {
    try {
      const allKeys = await AsyncStorage.getAllKeys();
      const cacheKeys = allKeys.filter((k) => k.startsWith('cache:'));
      let totalBytes = 0;
      for (const key of cacheKeys) {
        const val = await AsyncStorage.getItem(key);
        if (val) totalBytes += key.length + val.length;
      }
      return { keys: cacheKeys.length, estimatedBytes: totalBytes };
    } catch {
      return { keys: 0, estimatedBytes: 0 };
    }
  },
};

export default CacheService;