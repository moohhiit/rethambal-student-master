/**
 * useStudentSwitcher.ts
 *
 * Manages active student + all linked students.
 * CacheService integrated — AsyncStorage + cache dono sync rehte hain.
 *
 * ─── Quick start ──────────────────────────────────────────────────────────────
 *   const { activeStudent, linkedStudents, switchStudent, loading } = useStudentSwitcher();
 *
 * ─── Switching ────────────────────────────────────────────────────────────────
 *   await switchStudent(student.studentId);   // all hook instances update instantly
 *
 * ─── React to switches ────────────────────────────────────────────────────────
 *   useEffect(() => {
 *     if (!activeStudent) return;
 *     fetchData(activeStudent.studentId);
 *   }, [activeStudent?.studentId]);
 */

import { useState, useEffect, useCallback } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import CacheService, { CacheKeys, CacheTTL } from '../services/CacheService';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface StoredStudent {
  userId: string;
  studentId: string;
  firstName: string;
  lastName: string;
  photoUrl: string | null;
  admissionNumber: string;
  rollNumber: string | null;
  classId: string | null;
  className: string | null;   // e.g. "10 - A"
  status: string;
  transportRequired: boolean;
  hostelRequired: boolean;
}

type SwitchListener = (student: StoredStudent) => void;

// ─── Module-level shared state ────────────────────────────────────────────────
// All hook instances share this → switching in one updates all instantly.

const listeners = new Set<SwitchListener>();
let _cachedActive: StoredStudent | null = null;
let _cachedLinked: StoredStudent[]      = [];

const notifyAll = (student: StoredStudent) => {
  _cachedActive = student;
  listeners.forEach((fn) => fn(student));
};

// ─── Hook ─────────────────────────────────────────────────────────────────────

interface UseStudentSwitcherReturn {
  activeStudent:    StoredStudent | null;
  linkedStudents:   StoredStudent[];
  loading:          boolean;
  switchStudent:    (studentId: string) => Promise<{ success: boolean; error?: string }>;
  refreshStudents:  () => Promise<void>;
}

export const useStudentSwitcher = (): UseStudentSwitcherReturn => {
  const [activeStudent, setActiveStudent] = useState<StoredStudent | null>(_cachedActive);
  const [linkedStudents, setLinkedStudents] = useState<StoredStudent[]>(_cachedLinked);
  const [loading, setLoading] = useState(_cachedActive === null);

  // ── Subscribe to cross-component events ────────────────────────────────
  useEffect(() => {
    const listener: SwitchListener = (student) => setActiveStudent(student);
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  }, []);

  // ── Initial load ────────────────────────────────────────────────────────
  const refreshStudents = useCallback(async () => {
    try {
      // 1. CacheService first
      let active  = await CacheService.getActiveStudent<StoredStudent>();
      let linked  = await CacheService.getLinkedStudents<StoredStudent>();

      // 2. AsyncStorage fallback + migrate
      if (!active || !linked) {
        const [[, activeRaw], [, linkedRaw]] = await AsyncStorage.multiGet([
          'activeStudent',
          'linkedStudents',
        ]);

        if (!active && activeRaw) {
          active = JSON.parse(activeRaw);
          if (active) await CacheService.saveActiveStudent<StoredStudent>(active);
        }
        if (!linked && linkedRaw) {
          linked = JSON.parse(linkedRaw);
          if (linked) {
            await CacheService.saveLinkedStudents<StoredStudent>(linked);
            // Also cache each profile individually
            for (const s of linked) {
              const exists = await CacheService.isValid(CacheKeys.studentProfile(s.studentId));
              if (!exists) {
                await CacheService.set(CacheKeys.studentProfile(s.studentId), s, CacheTTL.PROFILE);
              }
            }
          }
        }
      }

      _cachedActive = active ?? null;
      _cachedLinked = linked ?? [];

      setActiveStudent(_cachedActive);
      setLinkedStudents(_cachedLinked);
    } catch (err) {
      console.error('[useStudentSwitcher] refreshStudents error:', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (_cachedActive !== null) { setLoading(false); return; }
    refreshStudents();
  }, [refreshStudents]);

  // ── switchStudent ────────────────────────────────────────────────────────
  /**
   * Switch to a different student by studentId.
   * Updates AsyncStorage + CacheService + broadcasts to all hook instances.
   * Returns { success, error } — caller can show alerts accordingly.
   */
  const switchStudent = useCallback(
    async (studentId: string): Promise<{ success: boolean; error?: string }> => {
      // Find in cache-level list first, then state
      const target =
        _cachedLinked.find((s) => s.studentId === studentId) ??
        linkedStudents.find((s) => s.studentId === studentId);

      if (!target) {
        const msg = `Student not found: ${studentId}`;
        console.warn('[useStudentSwitcher]', msg);
        return { success: false, error: msg };
      }

      if (target.status !== 'active') {
        const msg = `Student account is inactive: ${target.firstName}`;
        console.warn('[useStudentSwitcher]', msg);
        return { success: false, error: msg };
      }

      try {
        // 1. Persist to AsyncStorage (auth keys)
        await AsyncStorage.multiSet([
          ['activeStudent',   JSON.stringify(target)],
          ['activeStudentId', target.studentId],
          ['userId',          target.userId],
        ]);

        // 2. Update CacheService
        await CacheService.saveActiveStudent<StoredStudent>(target);

        // 3. Broadcast to ALL hook instances → instant UI update everywhere
        notifyAll(target);

        console.log(`[useStudentSwitcher] ✅ Switched to ${target.firstName} ${target.lastName}`);
        return { success: true };
      } catch (err: any) {
        console.error('[useStudentSwitcher] switchStudent error:', err);
        return { success: false, error: err?.message ?? 'Switch failed' };
      }
    },
    [linkedStudents],
  );

  return { activeStudent, linkedStudents, loading, switchStudent, refreshStudents };
};

export default useStudentSwitcher;