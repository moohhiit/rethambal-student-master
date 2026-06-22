/**
 * NotificationContext.tsx
 *
 * Global notification queue — har jagah se accessible.
 *
 * Features:
 *  - App start pe AsyncStorage se load hota hai
 *  - Naya notification aane pe storage + memory dono update hote hain
 *  - Mark read / mark all read → storage mein bhi persist hota hai
 *  - Delete → permanently remove from storage
 *  - unreadCount → badge ke liye
 *
 * Wrap your App with <NotificationProvider> and use
 * useNotifications() hook anywhere inside.
 */

import React, {
    createContext,
    useContext,
    useState,
    useCallback,
    useEffect,
    useRef,
} from 'react';
import NotificationStorageService, {
    AppNotification,
    NotificationType,
} from '../services/NotificationServices';

// ─── Re-export types so consumers don't need a separate import ────────────────
export type { AppNotification, NotificationType };

// ─── Context shape ────────────────────────────────────────────────────────────

interface NotificationContextType {
    /** Full FIFO queue — newest at index 0 */
    notificationQueue: AppNotification[];
    /** True while loading from AsyncStorage on first mount */
    isLoading: boolean;
    /** Number of unread notifications */
    unreadCount: number;
    /**
     * Enqueue a new notification.
     * Saves to AsyncStorage automatically.
     * Call this from your FCM onMessage handler.
     */
    enqueueNotification: (item: AppNotification) => Promise<void>;
    /** Mark one notification as read (persisted) */
    markRead: (id: string) => Promise<void>;
    /** Mark all notifications as read (persisted) */
    markAllRead: () => Promise<void>;
    /** Permanently delete one notification */
    deleteNotification: (id: string) => Promise<void>;
    /** Wipe everything */
    clearAll: () => Promise<void>;
}

// ─── Context ──────────────────────────────────────────────────────────────────

const NotificationContext = createContext<NotificationContextType | null>(null);

// ─── Provider ─────────────────────────────────────────────────────────────────

export const NotificationProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const [notificationQueue, setNotificationQueue] = useState<AppNotification[]>([]);
    const [isLoading, setIsLoading] = useState(true);

    // ── Load persisted notifications on mount ─────────────────────────────────
    useEffect(() => {
        (async () => {
            const stored = await NotificationStorageService.loadAll();
            setNotificationQueue(stored);
            setIsLoading(false);
        })();
    }, []);

    // ── Derived ───────────────────────────────────────────────────────────────
    const unreadCount = notificationQueue.filter(n => !n.read).length;

    // ── Actions ───────────────────────────────────────────────────────────────

    /**
     * Save + enqueue a new notification.
     * Storage first, then state — so even a crash between the two
     * won't lose the notification on next open.
     */
    const enqueueNotification = useCallback(async (item: AppNotification) => {
        const updated = await NotificationStorageService.save(item);
        setNotificationQueue(updated);
    }, []);

    /**
     * Mark one notification as read.
     * Updates state optimistically, then persists.
     */
    const markRead = useCallback(async (id: string) => {
        // Optimistic update
        setNotificationQueue(prev =>
            prev.map(n => (n.id === id ? { ...n, read: true } : n))
        );
        // Persist
        await NotificationStorageService.markRead(id);
    }, []);

    /**
     * Mark all as read.
     */
    const markAllRead = useCallback(async () => {
        setNotificationQueue(prev => prev.map(n => ({ ...n, read: true })));
        await NotificationStorageService.markAllRead();
    }, []);

    /**
     * Permanently delete one notification.
     */
    const deleteNotification = useCallback(async (id: string) => {
        const updated = await NotificationStorageService.delete(id);
        setNotificationQueue(updated);
    }, []);

    /**
     * Clear all notifications.
     */
    const clearAll = useCallback(async () => {
        await NotificationStorageService.clearAll();
        setNotificationQueue([]);
    }, []);

    return (
        <NotificationContext.Provider
            value={{
                notificationQueue,
                isLoading,
                unreadCount,
                enqueueNotification,
                markRead,
                markAllRead,
                deleteNotification,
                clearAll,
            }}
        >
            {children}
        </NotificationContext.Provider>
    );
};

// ─── Hook ─────────────────────────────────────────────────────────────────────

export const useNotifications = (): NotificationContextType => {
    const ctx = useContext(NotificationContext);
    if (!ctx) {
        throw new Error('useNotifications() must be used inside <NotificationProvider>');
    }
    return ctx;
};