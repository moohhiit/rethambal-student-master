/**
 * NotificationStorageService.ts
 *
 * Saari notifications AsyncStorage mein persist hoti hain.
 * App restart hone ke baad bhi poori history available rehti hai.
 *
 * Key: 'app_notifications'
 * Format: JSON array of AppNotification[]
 *
 * Usage:
 *   await NotificationStorageService.save(notification);
 *   const all = await NotificationStorageService.loadAll();
 *   await NotificationStorageService.markRead(id);
 *   await NotificationStorageService.markAllRead();
 *   await NotificationStorageService.delete(id);
 *   await NotificationStorageService.clearAll();
 */

import AsyncStorage from '@react-native-async-storage/async-storage';

// ─── Types ────────────────────────────────────────────────────────────────────

export type NotificationType = 'info' | 'warning' | 'success' | 'alert';

export interface AppNotification {
    id: string;
    title: string;
    message: string;
    /** Human-readable relative time string, e.g. "Just now", "2 min ago" */
    time: string;
    /** ISO timestamp — used to re-calculate relative time on reload */
    createdAt: string;
    type: NotificationType;
    read: boolean;
    /** Optional deep-link screen to open when tapped */
    screen?: string;
    /** Any extra data from FCM payload */
    data?: Record<string, string>;
}

// ─── Storage key ─────────────────────────────────────────────────────────────

const STORAGE_KEY = 'app_notifications';

// Maximum notifications to keep in storage (oldest trimmed first)
const MAX_STORED = 100;

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** Convert ISO timestamp to human-readable relative string */
export function relativeTime(isoString: string): string {
    const now = Date.now();
    const then = new Date(isoString).getTime();
    const diffMs = now - then;

    const minutes = Math.floor(diffMs / 60_000);
    const hours   = Math.floor(diffMs / 3_600_000);
    const days    = Math.floor(diffMs / 86_400_000);

    if (diffMs < 60_000)   return 'Just now';
    if (minutes < 60)      return `${minutes} min ago`;
    if (hours < 24)        return `${hours} hr ago`;
    if (days === 1)        return 'Yesterday';
    if (days < 7)          return `${days} days ago`;
    return new Date(isoString).toLocaleDateString();
}

// ─── Service ─────────────────────────────────────────────────────────────────

const NotificationStorageService = {

    /**
     * Load all stored notifications (newest first).
     * Call this on app startup to hydrate the queue.
     */
    async loadAll(): Promise<AppNotification[]> {
        try {
            const raw = await AsyncStorage.getItem(STORAGE_KEY);
            if (!raw) return [];

            const stored: AppNotification[] = JSON.parse(raw);

            // Recalculate relative time strings on every load
            return stored.map(n => ({
                ...n,
                time: relativeTime(n.createdAt),
            }));
        } catch (err) {
            console.error('[NotificationStorage] loadAll error:', err);
            return [];
        }
    },

    /**
     * Save a single new notification to storage and return the updated list.
     * Automatically trims oldest entries beyond MAX_STORED.
     */
    async save(notification: AppNotification): Promise<AppNotification[]> {
        try {
            const raw = await AsyncStorage.getItem(STORAGE_KEY);
            const existing: AppNotification[] = raw ? JSON.parse(raw) : [];

            // Prepend new notification (newest at index 0)
            const updated = [notification, ...existing];

            // Trim if over limit
            const trimmed = updated.slice(0, MAX_STORED);

            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
            return trimmed.map(n => ({ ...n, time: relativeTime(n.createdAt) }));
        } catch (err) {
            console.error('[NotificationStorage] save error:', err);
            return [];
        }
    },

    /**
     * Mark a single notification as read in storage.
     */
    async markRead(id: string): Promise<void> {
        try {
            const raw = await AsyncStorage.getItem(STORAGE_KEY);
            if (!raw) return;

            const stored: AppNotification[] = JSON.parse(raw);
            const updated = stored.map(n => (n.id === id ? { ...n, read: true } : n));
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        } catch (err) {
            console.error('[NotificationStorage] markRead error:', err);
        }
    },

    /**
     * Mark all notifications as read in storage.
     */
    async markAllRead(): Promise<void> {
        try {
            const raw = await AsyncStorage.getItem(STORAGE_KEY);
            if (!raw) return;

            const stored: AppNotification[] = JSON.parse(raw);
            const updated = stored.map(n => ({ ...n, read: true }));
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
        } catch (err) {
            console.error('[NotificationStorage] markAllRead error:', err);
        }
    },

    /**
     * Permanently delete a single notification.
     */
    async delete(id: string): Promise<AppNotification[]> {
        try {
            const raw = await AsyncStorage.getItem(STORAGE_KEY);
            if (!raw) return [];

            const stored: AppNotification[] = JSON.parse(raw);
            const updated = stored.filter(n => n.id !== id);
            await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
            return updated.map(n => ({ ...n, time: relativeTime(n.createdAt) }));
        } catch (err) {
            console.error('[NotificationStorage] delete error:', err);
            return [];
        }
    },

    /**
     * Wipe all notifications from storage.
     */
    async clearAll(): Promise<void> {
        try {
            await AsyncStorage.removeItem(STORAGE_KEY);
        } catch (err) {
            console.error('[NotificationStorage] clearAll error:', err);
        }
    },

    /**
     * Build an AppNotification from an FCM RemoteMessage.
     * Import FirebaseMessagingTypes if you have typed FCM available.
     */
    fromFCM(remoteMessage: any): AppNotification {
        const now = new Date().toISOString();
        return {
            id: remoteMessage.messageId ?? `${Date.now()}`,
            title: remoteMessage.notification?.title ?? 'New Notification',
            message: remoteMessage.notification?.body ?? '',
            time: 'Just now',
            createdAt: now,
            type: (remoteMessage.data?.type as NotificationType) ?? 'info',
            read: false,
            screen: remoteMessage.data?.screen,
            data: remoteMessage.data ?? {},
        };
    },
};

export default NotificationStorageService;