//Intern Head Dashboard
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { API_BASE_URL } from './config';
import { formatIndianDate, formatIndianDateTime, formatIndianTime, getIndianDateTimeMs, getLatestLoginTime, getLatestLogoutTime } from './dateTime';
import logo from '../static/NNlogo.jpeg';

const isEndUserRole = (role) => {
    const normalized = String(role || '').trim().toLowerCase();
    return normalized === 'user' || normalized === 'intern';
};
const LOGS_PAGE_SIZE = 10;
const USERS_PAGE_SIZE = 10;
const LIVE_USERS_PAGE_SIZE = 2;
const LIVE_ACTIVITY_PAGE_SIZE = 5;
const LIVE_ACTIVITY_ACTIVE_WINDOW_MS = 2 * 60 * 1000;

const getDateInputValue = (value) => {
    if (!value) return "";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "";

    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

const formatIdleTime = (idleTimeInSeconds) => {
    const totalSeconds = Number(idleTimeInSeconds);

    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
        return '—';
    }

    const hours = Math.floor(totalSeconds / 3600);
    const minutes = Math.floor((totalSeconds % 3600) / 60);
    const seconds = totalSeconds % 60;

    if (hours > 0) return `${hours}h ${minutes}m ${seconds}s`;
    if (minutes > 0) return `${minutes}m ${seconds}s`;
    return `${seconds}s`;
};

const getLogPrimaryDateValue = (log) => (log ? (log.login_time || log.logout_time || log.timestamp || null) : null);
const getLogDateKey = (log) => {
    const value = getLogPrimaryDateValue(log);
    return value ? formatIndianDate(value) : '';
};
const getActivityDateKey = (activity) => {
    const value = activity?.created_at || activity?.login_time || activity?.logout_time || null;
    return value ? formatIndianDate(value) : '';
};
const mergeLogsWithActivityIdle = (logs, activities) => {
    const idleRecords = (activities || [])
        .filter((activity) => {
            const idleSeconds = Number(activity?.idle_time) || 0;
            if (idleSeconds <= 0) return false;

            const action = String(activity?.action || '').trim().toLowerCase();
            return action === 'idle' || action === 'session' || action === 'login' || action === 'logout';
        })
        .map((activity) => ({
            username: String(activity?.username || '').trim().toLowerCase(),
            dateKey: getActivityDateKey(activity),
            idleSeconds: Number(activity.idle_time) || 0,
            createdAtMs: getIndianDateTimeMs(activity.created_at || activity.login_time || activity.logout_time),
        }));

    return (logs || []).map((log) => {
        const existingIdle = Number(log?.idle_time) || 0;
        if (existingIdle > 0) return log;

        const usernameKey = String(log?.username || '').trim().toLowerCase();
        const logDateKey = getLogDateKey(log);
        if (!usernameKey || !logDateKey) return log;

        const loginMs = log.login_time ? getIndianDateTimeMs(log.login_time) : null;
        const logoutMs = log.logout_time ? getIndianDateTimeMs(log.logout_time) : null;

        let sessionIdle = 0;

        for (const record of idleRecords) {
            if (record.username !== usernameKey) continue;
            if (record.dateKey !== logDateKey) continue;

            if (loginMs && logoutMs) {
                if (record.createdAtMs >= loginMs && record.createdAtMs <= logoutMs) {
                    sessionIdle += record.idleSeconds;
                }
            } else if (loginMs) {
                if (record.createdAtMs >= loginMs) {
                    sessionIdle += record.idleSeconds;
                }
            } else {
                sessionIdle += record.idleSeconds;
            }
        }

        return {
            ...log,
            idle_time: sessionIdle,
        };
    });
};

const normalizeUsername = (username) => String(username || '').trim().toLowerCase();

const buildUserDirectory = (...collections) => {
    const directory = new Map();

    collections.flat().forEach((user) => {
        const username = normalizeUsername(user?.username);
        if (!username) return;
        directory.set(username, user);
    });

    return directory;
};

const parseActivityUrlLabel = (url) => {
    if (!url) return 'Unknown';
    const trimmed = String(url).trim();
    try {
        const parsed = new URL(trimmed);
        const path = parsed.pathname && parsed.pathname !== '/' ? parsed.pathname : '';
        return `${parsed.hostname}${path}`;
    } catch (error) {
        return trimmed.length > 40 ? `${trimmed.slice(0, 40)}...` : trimmed;
    }
};

const isWebsiteUrl = (value) => {
    if (!value) return false;
    return /^https?:\/\//i.test(String(value));
};

const formatDurationMs = (durationMs) => {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
        return 'Live';
    }

    const seconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    const remainingSeconds = seconds % 60;

    if (hours > 0) return `${hours}h ${remainingMinutes}m`;
    if (minutes > 0) return `${minutes}m ${remainingSeconds}s`;
    return `${remainingSeconds}s`;
};

const formatTimeAgo = (timestampMs) => {
    if (!Number.isFinite(timestampMs)) return '';

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
    if (elapsedSeconds < 60) return 'just now';

    const minutes = Math.floor(elapsedSeconds / 60);
    if (minutes < 60) return `${minutes} min ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hr ago`;

    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? '' : 's'} ago`;
};

const getOnlineUsernamesFromLogs = (logs = [], currentUserRole, currentUsername) => {
    const latestRecords = new Map();

    logs.forEach((log) => {
        const username = normalizeUsername(log.username);
        if (!username) return;

        if (currentUsername && username === normalizeUsername(currentUsername)) return;

        const logRole = String(log.role || '').toLowerCase();
        if (logRole.includes('super')) return;

        const timestamp = getIndianDateTimeMs(log.login_time || log.logout_time || log.timestamp || log.created_at);
        if (!Number.isFinite(timestamp)) return;

        const existing = latestRecords.get(username);
        if (!existing || timestamp > existing.timestamp) {
            latestRecords.set(username, { record: log, timestamp });
        }
    });

    const onlineUsers = new Set();
    latestRecords.forEach(({ record }) => {
        const loginTime = record.login_time;
        const logoutTime = record.logout_time;
        const hasLogin = loginTime && String(loginTime).trim() !== '' && String(loginTime).toLowerCase() !== 'null';
        if (!hasLogin) return;
        if (!logoutTime || String(logoutTime).trim() === '' || String(logoutTime).toLowerCase() === 'null') {
            onlineUsers.add(normalizeUsername(record.username));
            return;
        }

        const loginMs = getIndianDateTimeMs(loginTime);
        const logoutMs = getIndianDateTimeMs(logoutTime);
        if (loginMs > logoutMs) {
            onlineUsers.add(normalizeUsername(record.username));
        }
    });

    return onlineUsers;
};

const buildLiveUserSummaries = (activities = [], logs = [], currentUserRole, currentUsername, userDirectory = new Map()) => {
    const onlineUsers = getOnlineUsernamesFromLogs(logs, currentUserRole, currentUsername);
    if (onlineUsers.size === 0) return [];

    const userActivities = new Map();
    onlineUsers.forEach((username) => {
        const userRecord = userDirectory.get(username) || {};
        userActivities.set(username, {
            username: userRecord.username || username,
            rawUsername: userRecord.username || username,
            userId: userRecord.custom_id || userRecord.id || '',
            email: userRecord.email || '',
            latestSeenMs: null,
            records: [],
            uniqueUrls: new Set(),
            uniqueApps: new Set(),
            websiteHosts: new Set(),
        });
    });

    const updateLatestSeen = (username, timestampMs) => {
        if (!onlineUsers.has(username) || !Number.isFinite(timestampMs)) return;

        const items = userActivities.get(username);
        if (!items) return;
        items.latestSeenMs = Math.max(items.latestSeenMs || 0, timestampMs);
    };

    logs.forEach((record) => {
        const username = normalizeUsername(record.username);
        updateLatestSeen(username, getIndianDateTimeMs(record.timestamp || record.login_time || record.logout_time || record.created_at));
    });

    activities.forEach((record) => {
        const username = normalizeUsername(record.username);
        updateLatestSeen(username, getIndianDateTimeMs(record.created_at || record.timestamp || record.login_time || record.logout_time));
    });

    activities
        .filter((record) => {
            const appUsageAction = String(record.action || '').toLowerCase() === 'app_usage';
            const rawUsername = normalizeUsername(record.username);
            const recRole = String(record.role || '').toLowerCase();
            if (recRole.includes('super')) return false;
            if (currentUsername && rawUsername === normalizeUsername(currentUsername)) return false;
            return appUsageAction && record.app_url && onlineUsers.has(rawUsername);
        })
        .forEach((record) => {
            const username = normalizeUsername(record.username);
            const items = userActivities.get(username);
            if (!items) return;

            const rawUrl = String(record.app_url || '').trim();
            const label = parseActivityUrlLabel(rawUrl);
            const createdAtMs = getIndianDateTimeMs(record.created_at);

            items.records.push({
                rawUrl,
                label,
                isWebsite: isWebsiteUrl(rawUrl),
                createdAtMs,
                created_at: record.created_at,
            });

            if (rawUrl) {
                items.uniqueUrls.add(rawUrl.toLowerCase());
            }
            if (isWebsiteUrl(rawUrl)) {
                try {
                    const host = new URL(rawUrl).hostname.toLowerCase();
                    items.websiteHosts.add(host);
                } catch (error) {
                    // ignore
                }
            } else if (label) {
                items.uniqueApps.add(label.toLowerCase());
            }

            userActivities.set(username, items);
        });

    const userSummaries = [];
    userActivities.forEach((info) => {
        if (info.records.length > 0) {
            info.records.sort((a, b) => a.createdAtMs - b.createdAtMs);
            info.records = info.records.map((record, index) => {
                const next = info.records[index + 1];
                return {
                    ...record,
                    durationMs: next ? next.createdAtMs - record.createdAtMs : Date.now() - record.createdAtMs,
                };
            });
        }

        const latest = info.records[info.records.length - 1];
        const isSessionActive = onlineUsers.has(normalizeUsername(info.rawUsername || info.username));
        const hasRecentActivity = Number.isFinite(info.latestSeenMs) && Date.now() - info.latestSeenMs <= LIVE_ACTIVITY_ACTIVE_WINDOW_MS;
        const isActive = isSessionActive || hasRecentActivity;
        userSummaries.push({
            username: info.rawUsername || info.username,
            userId: info.userId,
            email: info.email,
            isActive,
            statusLabel: isActive ? 'Active now' : `Inactive ${formatTimeAgo(info.latestSeenMs)}`,
            latestSeenMs: info.latestSeenMs,
            totalEntries: info.records.length,
            uniqueUrls: info.uniqueUrls.size,
            uniqueApps: info.uniqueApps.size,
            websiteCount: info.websiteHosts.size,
            latestAppLabel: latest ? latest.label : 'Active now',
            latestDurationMs: latest ? latest.durationMs : 0,
            records: info.records,
        });
    });

    return userSummaries.sort((a, b) => b.totalEntries - a.totalEntries);
};

const buildLiveMonitoringSummary = (activities = [], logs = [], currentUserRole, currentUsername) => {
    const onlineUsers = getOnlineUsernamesFromLogs(logs, currentUserRole, currentUsername);
    const appUsageActions = (activities || []).filter((record) => {
        const rawUsername = normalizeUsername(record.username);
        const recRole = String(record.role || '').toLowerCase();
        if (recRole.includes('super')) return false;
        if (currentUsername && rawUsername === normalizeUsername(currentUsername)) return false;
        return String(record.action || '').toLowerCase() === 'app_usage' && record.app_url && onlineUsers.has(rawUsername);
    });

    const uniqueApps = new Set(appUsageActions.map((record) => String(record.app_url || '').trim().toLowerCase())).size;

    const websiteCounts = new Map();
    appUsageActions.forEach((record) => {
        if (isWebsiteUrl(record.app_url)) {
            try {
                const host = new URL(record.app_url).hostname.toLowerCase();
                websiteCounts.set(host, (websiteCounts.get(host) || 0) + 1);
            } catch (error) {
                // ignore invalid URL
            }
        }
    });

    const topWebsiteVisits = Array.from(websiteCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 3)
        .map(([host, count]) => `${host} (${count})`);

    return {
        activeUsers: onlineUsers.size >= 0 ? onlineUsers.size : '--',
        distinctApps: uniqueApps >= 0 ? uniqueApps : '--',
        distinctWebsites: topWebsiteVisits.length > 0 ? topWebsiteVisits.length : 0,
        topWebsiteVisits,
    };
};

const LiveMonitoringPanel = ({ liveMonitoringSummary, liveUserActivity, selectedLiveUser, setSelectedLiveUser, targetUsername = '', onTargetHandled }) => {
    const [liveUserSearchQuery, setLiveUserSearchQuery] = useState('');
    const [liveUsersPage, setLiveUsersPage] = useState(1);
    const [liveActivityDateFilter, setLiveActivityDateFilter] = useState('');
    const [liveActivityPage, setLiveActivityPage] = useState(1);
    const liveUserSearchTerm = liveUserSearchQuery.trim().toLowerCase();
    const filteredLiveUserActivity = liveUserSearchTerm
        ? liveUserActivity.filter((user) => {
            const searchableText = [
                user.username,
                user.userId,
                user.email,
            ].filter(Boolean).join(' ').toLowerCase();

            return searchableText.includes(liveUserSearchTerm);
        })
        : liveUserActivity;
    const liveUsersTotalPages = Math.max(1, Math.ceil(filteredLiveUserActivity.length / LIVE_USERS_PAGE_SIZE));
    const normalizedLiveUsersPage = Math.min(liveUsersPage, liveUsersTotalPages);
    const paginatedLiveUserActivity = filteredLiveUserActivity.slice(
        (normalizedLiveUsersPage - 1) * LIVE_USERS_PAGE_SIZE,
        normalizedLiveUsersPage * LIVE_USERS_PAGE_SIZE
    );
    const selectedLiveUserForDisplay = selectedLiveUser && filteredLiveUserActivity.some(
        (user) => normalizeUsername(user.username) === normalizeUsername(selectedLiveUser.username)
    )
        ? selectedLiveUser
        : null;
    const selectedLiveRecords = selectedLiveUserForDisplay?.records || [];
    const filteredSelectedLiveRecords = liveActivityDateFilter
        ? selectedLiveRecords.filter((record) => getDateInputValue(record.created_at) === liveActivityDateFilter)
        : selectedLiveRecords;
    const selectedLiveActivityStats = filteredSelectedLiveRecords.reduce((stats, record) => {
        const rawUrl = String(record.rawUrl || '').trim();
        const label = String(record.label || '').trim();

        if (rawUrl) {
            stats.uniqueUrls.add(rawUrl.toLowerCase());
        }
        if (record.isWebsite && rawUrl) {
            try {
                stats.websiteHosts.add(new URL(rawUrl).hostname.toLowerCase());
            } catch (error) {
                // ignore invalid URLs
            }
        } else if (label) {
            stats.uniqueApps.add(label.toLowerCase());
        }

        return stats;
    }, { uniqueUrls: new Set(), uniqueApps: new Set(), websiteHosts: new Set() });
    const orderedSelectedLiveRecords = [...filteredSelectedLiveRecords].reverse();
    const liveActivityTotalPages = Math.max(1, Math.ceil(orderedSelectedLiveRecords.length / LIVE_ACTIVITY_PAGE_SIZE));
    const normalizedLiveActivityPage = Math.min(liveActivityPage, liveActivityTotalPages);
    const paginatedSelectedLiveRecords = orderedSelectedLiveRecords.slice(
        (normalizedLiveActivityPage - 1) * LIVE_ACTIVITY_PAGE_SIZE,
        normalizedLiveActivityPage * LIVE_ACTIVITY_PAGE_SIZE
    );

    useEffect(() => {
        setLiveUsersPage(1);
    }, [liveUserSearchQuery, liveUserActivity.length]);

    useEffect(() => {
        if (liveUsersPage > liveUsersTotalPages) {
            setLiveUsersPage(liveUsersTotalPages);
        }
    }, [liveUsersPage, liveUsersTotalPages]);

    useEffect(() => {
        setLiveActivityPage(1);
    }, [liveActivityDateFilter, selectedLiveUserForDisplay?.username]);

    useEffect(() => {
        if (liveActivityPage > liveActivityTotalPages) {
            setLiveActivityPage(liveActivityTotalPages);
        }
    }, [liveActivityPage, liveActivityTotalPages]);

    useEffect(() => {
        if (!targetUsername) return;

        setLiveUserSearchQuery(targetUsername);
        setLiveUsersPage(1);
        setLiveActivityDateFilter('');
        setLiveActivityPage(1);

        const matched = liveUserActivity.find(
            (user) => normalizeUsername(user.username) === normalizeUsername(targetUsername)
        );
        setSelectedLiveUser(matched || null);
        if (matched || liveUserActivity.length > 0) {
            onTargetHandled?.();
        }
    }, [targetUsername, liveUserActivity, setSelectedLiveUser, onTargetHandled]);

    return (
    <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-1 flex flex-col">
        <div className="p-5 flex justify-between items-center bg-slate-50/50 rounded-t-xl border-b border-slate-100">
            <h3 className="font-bold text-lg text-slate-800">
                Live Monitoring
            </h3>
        </div>

        <div className="p-6">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-6">
                <div className="rounded-3xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs uppercase tracking-wider text-slate-500 mb-2">Active Users</p>
                    <p className="text-3xl font-bold text-slate-900">{liveMonitoringSummary.activeUsers}</p>
                    <p className="text-sm text-slate-500 mt-2">Users currently tracked in app/website activity.</p>
                </div>
                <div className="rounded-3xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs uppercase tracking-wider text-slate-500 mb-2">Distinct Apps/URLs</p>
                    <p className="text-3xl font-bold text-slate-900">{liveMonitoringSummary.distinctApps}</p>
                    <p className="text-sm text-slate-500 mt-2">Different applications and sites seen during sessions.</p>
                </div>
                <div className="rounded-3xl bg-slate-50 border border-slate-200 p-4">
                    <p className="text-xs uppercase tracking-wider text-slate-500 mb-2">Top Sites</p>
                    <p className="text-3xl font-bold text-slate-900">{liveMonitoringSummary.topWebsiteVisits.length || liveMonitoringSummary.distinctWebsites}</p>
                    <p className="text-sm text-slate-500 mt-2">Most visited websites right now.</p>
                </div>
            </div>

            <div className="mb-4 flex items-center justify-between gap-4">
                <div>
                    <h4 className="text-lg font-semibold text-slate-800">Live App & Website Usage</h4>
                    <p className="text-sm text-slate-500">Latest app/website entries for active users.</p>
                </div>
                
            </div>

            <div className="mb-4 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div>
                    <h4 className="text-lg font-semibold text-slate-800">Online Users</h4>
                    <p className="text-sm text-slate-500">Search by name or user ID, then click a user to view live app and URL usage.</p>
                </div>
                <div className="relative w-full lg:max-w-sm">
                    <SearchIcon size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                    <input
                        type="search"
                        value={liveUserSearchQuery}
                        onChange={(e) => setLiveUserSearchQuery(e.target.value)}
                        placeholder="Search name or ID..."
                        className="w-full rounded-2xl border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-700 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                    />
                </div>
            </div>

            {liveUserActivity.length > 0 ? (
                <>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-4">
                        {paginatedLiveUserActivity.map((user, index) => (
                            <button
                                key={`${user.username || 'unknown'}-${index}`}
                                type="button"
                                onClick={() => setSelectedLiveUser(user)}
                                className={`rounded-3xl border p-4 text-left transition-all ${selectedLiveUser && normalizeUsername(selectedLiveUser.username) === normalizeUsername(user.username) ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}
                            >
                                <div className="flex items-center justify-between gap-3">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span
                                                className={`h-2.5 w-2.5 rounded-full ${user.isActive ? 'bg-green-500 shadow-sm shadow-green-200' : 'bg-red-500 shadow-sm shadow-red-200'}`}
                                                aria-label={user.statusLabel}
                                                title={user.statusLabel}
                                            ></span>
                                            <p className="text-sm text-slate-500">{user.username || 'Unknown user'}</p>
                                        </div>
                                        <p className="font-semibold text-slate-900">{user.latestAppLabel || 'Active now'}</p>
                                        <p className={`mt-1 text-xs font-medium ${user.isActive ? 'text-green-600' : 'text-red-600'}`}>
                                            {user.statusLabel}
                                        </p>
                                        {user.userId && (
                                            <p className="mt-1 font-mono text-xs text-slate-400">ID: {user.userId}</p>
                                        )}
                                    </div>
                                    <span className="rounded-full bg-slate-100 px-2 py-1 text-xs font-semibold text-slate-600">
                                        {user.totalEntries} entries
                                    </span>
                                </div>
                                <div className="mt-3 flex flex-wrap gap-2 text-xs text-slate-500">
                                    <span className="rounded-full border border-slate-200 px-3 py-1 bg-slate-50">{user.uniqueUrls} URLs</span>
                                    <span className="rounded-full border border-slate-200 px-3 py-1 bg-slate-50">{user.uniqueApps} apps</span>
                                    <span className="rounded-full border border-slate-200 px-3 py-1 bg-slate-50">{user.websiteCount} sites</span>
                                </div>
                            </button>
                        ))}
                    </div>

                    {filteredLiveUserActivity.length === 0 && (
                        <div className="mb-4 rounded-3xl bg-slate-50 border border-dashed border-slate-200 p-6 text-center text-slate-500">
                            No online users match your search.
                        </div>
                    )}

                    {filteredLiveUserActivity.length > LIVE_USERS_PAGE_SIZE && (
                        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <p className="text-sm text-slate-500">
                                Showing {(normalizedLiveUsersPage - 1) * LIVE_USERS_PAGE_SIZE + 1}-{Math.min(normalizedLiveUsersPage * LIVE_USERS_PAGE_SIZE, filteredLiveUserActivity.length)} of {filteredLiveUserActivity.length} online users
                            </p>
                            <div className="flex items-center gap-2">
                                <button
                                    type="button"
                                    onClick={() => setLiveUsersPage((page) => Math.max(1, page - 1))}
                                    disabled={normalizedLiveUsersPage === 1}
                                    className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    Previous
                                </button>
                                <span className="rounded-xl bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700">
                                    Page {normalizedLiveUsersPage} of {liveUsersTotalPages}
                                </span>
                                <button
                                    type="button"
                                    onClick={() => setLiveUsersPage((page) => Math.min(liveUsersTotalPages, page + 1))}
                                    disabled={normalizedLiveUsersPage === liveUsersTotalPages}
                                    className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
                                >
                                    Next
                                </button>
                            </div>
                        </div>
                    )}

                    <div className="rounded-3xl bg-slate-50 border border-slate-200 p-4 max-h-[720px] overflow-hidden">
                        {selectedLiveUserForDisplay ? (
                            <>
                                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-4">
                                    <div>
                                        <div className="flex items-center gap-2">
                                            <span
                                                className={`h-2.5 w-2.5 rounded-full ${selectedLiveUserForDisplay.isActive ? 'bg-green-500 shadow-sm shadow-green-200' : 'bg-red-500 shadow-sm shadow-red-200'}`}
                                                aria-label={selectedLiveUserForDisplay.statusLabel}
                                                title={selectedLiveUserForDisplay.statusLabel}
                                            ></span>
                                            <h5 className="text-lg font-semibold text-slate-900">{selectedLiveUserForDisplay.username}</h5>
                                        </div>
                                        <p className={`text-sm font-medium ${selectedLiveUserForDisplay.isActive ? 'text-green-600' : 'text-red-600'}`}>
                                            {selectedLiveUserForDisplay.statusLabel}
                                        </p>
                                        {selectedLiveUserForDisplay.userId && (
                                            <p className="mt-1 font-mono text-xs text-slate-400">ID: {selectedLiveUserForDisplay.userId}</p>
                                        )}
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setSelectedLiveUser(null)}
                                        className="text-sm text-blue-600 hover:text-blue-800"
                                    >
                                        Clear selection
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
                                    <div className="rounded-2xl bg-white border border-slate-200 p-3">
                                        <p className="text-xs uppercase tracking-wider text-slate-500">Unique URLs</p>
                                        <p className="text-xl font-semibold text-slate-900">{selectedLiveActivityStats.uniqueUrls.size}</p>
                                    </div>
                                    <div className="rounded-2xl bg-white border border-slate-200 p-3">
                                        <p className="text-xs uppercase tracking-wider text-slate-500">Unique Apps</p>
                                        <p className="text-xl font-semibold text-slate-900">{selectedLiveActivityStats.uniqueApps.size}</p>
                                    </div>
                                    <div className="rounded-2xl bg-white border border-slate-200 p-3">
                                        <p className="text-xs uppercase tracking-wider text-slate-500">Tracked Sites</p>
                                        <p className="text-xl font-semibold text-slate-900">{selectedLiveActivityStats.websiteHosts.size}</p>
                                    </div>
                                </div>

                                <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                                    <div>
                                        <p className="text-sm font-semibold text-slate-800">Activity Entries</p>
                                        <p className="text-sm text-slate-500">Filter this user&apos;s live activity by date.</p>
                                    </div>
                                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                        <input
                                            type="date"
                                            value={liveActivityDateFilter}
                                            onChange={(e) => setLiveActivityDateFilter(e.target.value)}
                                            className="rounded-2xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                                        />
                                        {liveActivityDateFilter && (
                                            <button
                                                type="button"
                                                onClick={() => setLiveActivityDateFilter('')}
                                                className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-white"
                                            >
                                                Clear date
                                            </button>
                                        )}
                                    </div>
                                </div>

                                <div className="space-y-3 max-h-[420px] overflow-y-auto pr-2 scrollbar-thin scrollbar-thumb-slate-300 scrollbar-track-slate-100">
                                    {paginatedSelectedLiveRecords.length > 0 ? (
                                        paginatedSelectedLiveRecords.map((record, idx) => (
                                            <div
                                                key={`${record.rawUrl || 'entry'}-${idx}`}
                                                className="rounded-3xl bg-white border border-slate-200 p-3"
                                            >
                                                <div className="flex items-center justify-between gap-3">
                                                    <div>
                                                        <p className="font-semibold text-slate-900">{record.label}</p>
                                                        <p className="text-xs text-slate-500 break-words">{record.rawUrl}</p>
                                                    </div>
                                                    <span className="text-xs text-slate-500">{record.isWebsite ? 'Website' : 'App'}</span>
                                                </div>
                                                <div className="mt-2 flex flex-wrap gap-2 text-xs text-slate-500">
                                                    <span className="rounded-full bg-slate-50 border border-slate-200 px-2 py-1">{formatDurationMs(record.durationMs)}</span>
                                                    <span className="rounded-full bg-slate-50 border border-slate-200 px-2 py-1">{formatIndianDateTime(record.created_at)}</span>
                                                </div>
                                            </div>
                                        ))
                                    ) : (
                                        <div className="rounded-3xl bg-white border border-slate-200 p-6 text-center text-slate-500">
                                            {liveActivityDateFilter ? 'No app/URL entries found for this date.' : 'No app/URL entries recorded yet for this user.'}
                                        </div>
                                    )}
                                </div>

                                {orderedSelectedLiveRecords.length > LIVE_ACTIVITY_PAGE_SIZE && (
                                    <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                        <p className="text-sm text-slate-500">
                                            Showing {(normalizedLiveActivityPage - 1) * LIVE_ACTIVITY_PAGE_SIZE + 1}-{Math.min(normalizedLiveActivityPage * LIVE_ACTIVITY_PAGE_SIZE, orderedSelectedLiveRecords.length)} of {orderedSelectedLiveRecords.length} activities
                                        </p>
                                        <div className="flex items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setLiveActivityPage((page) => Math.max(1, page - 1))}
                                                disabled={normalizedLiveActivityPage === 1}
                                                className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                                Previous
                                            </button>
                                            <span className="rounded-xl bg-white px-3 py-2 text-sm font-semibold text-slate-700">
                                                Page {normalizedLiveActivityPage} of {liveActivityTotalPages}
                                            </span>
                                            <button
                                                type="button"
                                                onClick={() => setLiveActivityPage((page) => Math.min(liveActivityTotalPages, page + 1))}
                                                disabled={normalizedLiveActivityPage === liveActivityTotalPages}
                                                className="rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-50"
                                            >
                                                Next
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </>
                        ) : (
                            <div className="rounded-3xl bg-white border border-slate-200 p-8 text-center text-slate-500">
                                Select an online user above to view app and URL usage details.
                            </div>
                        )}
                    </div>
                </>
            ) : (
                <div className="rounded-3xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center text-slate-500">
                    No live app or website activity available yet.
                </div>
            )}

            {liveMonitoringSummary.topWebsiteVisits.length > 0 && (
                <div className="mt-6 rounded-3xl bg-slate-100 border border-slate-200 p-4">
                    <p className="text-xs uppercase tracking-wider text-slate-500 mb-3">Top visited domains</p>
                    <div className="flex flex-wrap gap-2">
                        {liveMonitoringSummary.topWebsiteVisits.map((site) => (
                            <span key={site} className="rounded-full bg-white border border-slate-200 px-3 py-1 text-xs text-slate-600">
                                {site}
                            </span>
                        ))}
                    </div>
                </div>
            )}
        </div>
    </div>
    );
};

const Admin = () => {
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState(null);
    const [reportsData, setReportsData] = useState([]);
    const [usersList, setUsersList] = useState([]);
    const [mentorsList, setMentorsList] = useState([]);
    const [mentorsPage, setMentorsPage] = useState(1);
    const [logsData, setLogsData] = useState([]);
    const [activityData, setActivityData] = useState([]);
    const [liveMonitoringSummary, setLiveMonitoringSummary] = useState({
        activeUsers: '--',
        distinctApps: '--',
        distinctWebsites: '--',
        topWebsiteVisits: [],
    });
    const [liveUserActivity, setLiveUserActivity] = useState([]);
    const [selectedLiveUser, setSelectedLiveUser] = useState(null);
    const [pendingLiveMonitoringUsername, setPendingLiveMonitoringUsername] = useState('');
    const [mentorPerformance, setMentorPerformance] = useState([]);
    const [selectedReport, setSelectedReport] = useState(null);
    const [selectedAuditProfile, setSelectedAuditProfile] = useState(null);
    const [selectedUserProfile, setSelectedUserProfile] = useState(null);
    const [editingData, setEditingData] = useState(null);
    const [logsPage, setLogsPage] = useState(1);
    const [usersPage, setUsersPage] = useState(1);
    const [logsDateFilter, setLogsDateFilter] = useState("");
    const [userDomainFilter, setUserDomainFilter] = useState("");
    const [taskMenuOpen, setTaskMenuOpen] = useState(false);
    const [tasks, setTasks] = useState([]);
    const [taskUsers, setTaskUsers] = useState([]);
    const [newTask, setNewTask] = useState({
        title: "",
        domain: "",
        assignedTo: "",
        userId: "",
        internEmail: "",
        deadline: new Date().toISOString().split("T")[0],
        priority: "Medium",
        description: "",
    });
    const [currentView, setCurrentView] = useState('dashboard');
    const [searchQuery, setSearchQuery] = useState("");
    const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchQuery(searchQuery);
        }, 400); // Wait 400ms after user stops typing
        return () => clearTimeout(timer);
    }, [searchQuery]);

    const pollingIntervalRef = useRef(null);
    const sessionExpiredRef = useRef(false);
    const reportsRequestInFlightRef = useRef(false);
    const navigate = useNavigate();
    const location = useLocation();
    const [currentUser, setCurrentUser] = useState(() => {
        try {
            const stored = localStorage.getItem('currentUser');
            if (stored) {
                const parsed = JSON.parse(stored);
                if (parsed) {
                    return { 
                        name: parsed.username || 'Admin', 
                        username: parsed.username || 'Admin', 
                        domain: parsed.domain || '', 
                        role: parsed.role || '',
                        designation: parsed.designation || ''
                    };
                }
            }
        } catch (e) {
            console.error('Failed to parse user', e);
        }
        return { name: 'Admin', username: 'Admin', domain: '', role: '', designation: '' };
    });
    const [dashboardStats, setDashboardStats] = useState({ dailyProductivity: '--', weeklyActivity: '--' });

    useEffect(() => {
        setLogsPage(1);
    }, [logsData.length, currentView, selectedAuditProfile, logsDateFilter]);

    useEffect(() => {
        setUsersPage(1);
    }, [usersList.length, currentView, debouncedSearchQuery, userDomainFilter]);

    useEffect(() => {
        setMentorsPage(1);
    }, [mentorsList.length, currentView]);

    const filteredLogsData = logsDateFilter
        ? logsData.filter((log) => getDateInputValue(getLogPrimaryDateValue(log)) === logsDateFilter)
        : logsData;
    const isOnlineAuditLog = (log) => {
        if (!log || log.user_status === "Deactivated") return false;

        const loginTime = log.login_time;
        const logoutTime = log.logout_time;
        const hasLoginTime = loginTime && loginTime !== "NULL" && String(loginTime).trim();
        const hasLogoutTime = logoutTime && logoutTime !== "NULL" && String(logoutTime).trim();
        const actionText = String(log.action || "").trim().toLowerCase();
        const isLoginAction =
            actionText.includes("login") ||
            actionText.includes("log in") ||
            actionText.includes("logged in");
        const isOpenLoginRow = hasLoginTime && !hasLogoutTime && (isLoginAction || !actionText);

        return log.user_status === "Online" || isOpenLoginRow;
    };
    const onlineRecentLogsData = filteredLogsData.filter(isOnlineAuditLog);
    const sortedRecentLogs = [...onlineRecentLogsData].sort((a, b) =>
        getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a))
    );

    const logsTotalPages = Math.max(1, Math.ceil(filteredLogsData.length / LOGS_PAGE_SIZE));
    const normalizedLogsPage = Math.min(logsPage, logsTotalPages);
    const paginatedLogsData = filteredLogsData.slice(
        (normalizedLogsPage - 1) * LOGS_PAGE_SIZE,
        normalizedLogsPage * LOGS_PAGE_SIZE
    );

    const recentLogsPreviewData = logsDateFilter ? sortedRecentLogs : sortedRecentLogs.slice(0, 5);

    const uniqueUserDomains = Array.from(new Set(usersList.map(u => u.domain || u.Domain).filter(Boolean))).sort();
    const displayedUsers = usersList.filter(u => {
        if (currentView === 'deactivated-users') {
            if (u.status !== 'Deactivated') return false;
        } else {
            if (u.status === 'Deactivated') return false;
        }
        if (userDomainFilter && (u.domain || u.Domain) !== userDomainFilter) {
            return false;
        }
        return true;
    });

    const filteredUsersList = displayedUsers.filter(user => {
        if (!debouncedSearchQuery) return true;
        const query = debouncedSearchQuery.toLowerCase();
        const nameMatch = (user.username || "").toLowerCase().includes(query);
        const emailMatch = (user.email || "").toLowerCase().includes(query);
        const idMatch = (user.custom_id || String(user.id) || "").toLowerCase().includes(query);
        return nameMatch || emailMatch || idMatch;
    });

    const usersTotalPages = Math.max(1, Math.ceil(filteredUsersList.length / USERS_PAGE_SIZE));
    const normalizedUsersPage = Math.min(usersPage, usersTotalPages);
    const paginatedUsersList = filteredUsersList.slice(
        (normalizedUsersPage - 1) * USERS_PAGE_SIZE,
        normalizedUsersPage * USERS_PAGE_SIZE
    );

    const mentorsTotalPages = Math.max(1, Math.ceil(mentorsList.length / USERS_PAGE_SIZE));
    const normalizedMentorsPage = Math.min(mentorsPage, mentorsTotalPages);
    const paginatedMentorsList = mentorsList.slice(
        (normalizedMentorsPage - 1) * USERS_PAGE_SIZE,
        normalizedMentorsPage * USERS_PAGE_SIZE
    );

    const USERS_POLL_MS = 15000;
    const LOGS_POLL_MS = 15000;
    const MENTORS_POLL_MS = 30000;
    const DASHBOARD_POLL_MS = 30000;

    const clearPolling = () => {
        if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
        }
    };

    const handleUnauthorized = () => {
        clearPolling();
        if (sessionExpiredRef.current) return;

        sessionExpiredRef.current = true;
        localStorage.removeItem("currentUser");
        localStorage.removeItem("token");
        setError("Session expired. Please log in again.");
        navigate("/");
    };

    const handleLogout = async () => {
        try {
            if (!currentUser?.username) return;

            // Call logout API to record logout time
            const response = await fetch(`${API_BASE_URL}/api/logout`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({
                    username: currentUser.username
                }),
            });

            if (response.ok) {
                console.log("Logout recorded successfully");
            }
        } catch (error) {
            console.error("Error recording logout:", error);
        } finally {
            // Clear localStorage and redirect
            localStorage.removeItem("currentUser");
            localStorage.removeItem("token");
            navigate("/");
        }
    };

    const updateLiveActivityState = (activities, logs, currentUserRole, currentUsername, userDirectory = new Map()) => {
        const normalizedActivities = Array.isArray(activities) ? activities : [];
        const normalizedLogs = Array.isArray(logs) ? logs : [];
        const userSummaries = buildLiveUserSummaries(normalizedActivities, normalizedLogs, currentUserRole, currentUsername, userDirectory);
        setLiveMonitoringSummary(buildLiveMonitoringSummary(normalizedActivities, normalizedLogs, currentUserRole, currentUsername));
        setLiveUserActivity(userSummaries);

        if (selectedLiveUser) {
            const matched = userSummaries.find((user) => normalizeUsername(user.username) === normalizeUsername(selectedLiveUser.username));
            setSelectedLiveUser(matched || null);
        }
    };

    const fetchMonitoringData = async () => {
        try {
            const [activityResponse, logsResponse, usersResponse, mentorsResponse] = await Promise.all([
                fetch(`${API_BASE_URL}/api/activity`, { credentials: 'include' }),
                fetch(`${API_BASE_URL}/api/logs?latest=1`, { credentials: 'include' }),
                fetch(`${API_BASE_URL}/api/users`, { credentials: 'include' }),
                fetch(`${API_BASE_URL}/api/admins?role=mentor`, { credentials: 'include' })
            ]);

            if (!activityResponse.ok || !logsResponse.ok) {
                throw new Error('Failed to load monitoring data');
            }

            const activitiesRaw = await activityResponse.json();
            const logsRaw = await logsResponse.json();
            const usersRaw = usersResponse.ok ? await usersResponse.json() : [];
            const mentorsRaw = mentorsResponse.ok ? await mentorsResponse.json() : [];
            const activities = Array.isArray(activitiesRaw) ? activitiesRaw : [];
            const logs = Array.isArray(logsRaw) ? logsRaw : [];
            const users = Array.isArray(usersRaw) ? usersRaw : [];
            const mentors = Array.isArray(mentorsRaw) ? mentorsRaw : [];
            const userDirectory = buildUserDirectory(users, mentors);

            setActivityData(activities);
            setLogsData(logs);
            updateLiveActivityState(activities, logs, currentUser.role, currentUser.username, userDirectory);
        } catch (err) {
            console.warn('Failed to fetch monitoring data:', err);
            setActivityData([]);
            setLogsData([]);
            setLiveMonitoringSummary({ activeUsers: '--', distinctApps: '--', distinctWebsites: '--', topWebsiteVisits: [] });
            setLiveUserActivity([]);
        }
    };

    const handleToggleDeactivate = async (userId, username, currentStatus) => {
        const newStatus = currentStatus === "Deactivated" ? "Offline" : "Deactivated";
        if (!window.confirm(`Are you sure you want to ${newStatus === "Deactivated" ? "deactivate" : "activate"} user "${username}"?`)) {
            return;
        }

        try {
            const response = await fetch(`${API_BASE_URL}/api/users/${userId}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify({ status: newStatus }),
            });

            if (response.ok) {
                alert(`User ${newStatus === "Deactivated" ? "deactivated" : "activated"} successfully!`);
                fetchUsers();
            } else {
                const errorData = await response.json();
                alert(`Error: ${errorData.error || "Failed to update user status"}`);
            }
        } catch (error) {
            console.error("Error updating user status:", error);
            alert("Failed to connect to the server. Please try again later.");
        }
    };

    // Sidebar navigation handlers
    const handleSidebarNav = (label) => {
        // Stop polling when switching views
        if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
        }

        switch (label) {
            case 'Dashboard':
                navigate('/admin');
                break;
            case 'Daily Reports':
                navigate('/admin/daily-reports');
                break;
            case 'Weekly Reports':
                navigate('/admin/weekly-reports');
                break;
            case 'Users':
                navigate('/admin/users');
                break;
            case 'Create User':
                navigate('/admin/create-user');
                break;
            case 'Domain Management':
                navigate('/admin/domains');
                break;
            case 'Live Monitoring':
                navigate('/admin/monitoring');
                break;
            case 'Mentors Overview':
                navigate('/admin/mentors');
                break;
            case 'Logs':
                navigate('/admin/logs');
                break;
        }
    };

    // Report folder handlers with SuperAdmin data fetching and real-time updates
    const fetchReports = async (reportType, { showLoader = false } = {}) => {
        if (reportsRequestInFlightRef.current) return;

        try {
            reportsRequestInFlightRef.current = true;
            if (showLoader) setIsLoading(true);
            setError(null);

            const endpoint = reportType.toLowerCase().includes('daily') ? 'daily-reports' : 'weekly-reports';
            const response = await fetch(`${API_BASE_URL}/api/${endpoint}`, {
                method: 'GET',
                headers: {
                    'Content-Type': 'application/json',
                },
                credentials: 'include'
            });

            if (response.status === 401) {
                handleUnauthorized();
                return;
            }

            if (!response.ok) {
                throw new Error(`Failed to fetch ${reportType} reports`);
            }

            const data = await response.json();
            setReportsData(Array.isArray(data) ? data : []);
        } catch (err) {
            console.error(`Error fetching reports:`, err);
            setError(`Failed to load reports: ${err.message}`);
        } finally {
            reportsRequestInFlightRef.current = false;
            if (showLoader) setIsLoading(false);
        }
    };

    const handleReportFolderClick = async (reportType) => {
        setCurrentView(reportType.toLowerCase().includes('daily') ? 'daily-reports' : 'weekly-reports');
        await fetchReports(reportType, { showLoader: true });
    };

    const fetchMentors = async () => {
        try {
            const [mRes, uRes] = await Promise.all([
                fetch(`${API_BASE_URL}/api/admins?role=mentor`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/users`, { credentials: "include" })
            ]);
            if (mRes.ok) {
                const mentorsRaw = await mRes.json();
                const mentors = Array.isArray(mentorsRaw) ? mentorsRaw : [];
                const usersRaw = uRes.ok ? await uRes.json() : [];
                const allUsers = Array.isArray(usersRaw) ? usersRaw : [];
                // Attach assignedStudents count: users whose domain matches the mentor's domain
                const mentorsWithCount = mentors.map(m => ({
                    ...m,
                    assignedStudents: allUsers.filter(u =>
                        (u.domain || '').toLowerCase() === (m.domain || '').toLowerCase()
                    ).length
                }));
                setMentorsList(mentorsWithCount);
            }
        } catch (err) {
            console.warn('Failed to fetch mentors:', err);
        }
    };

    const fetchUsers = async () => {
        try {
            const [uRes, lRes] = await Promise.all([
                fetch(`${API_BASE_URL}/api/users`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/logs`, { credentials: "include" })
            ]);

            if (uRes.ok && lRes.ok) {
                const dataRaw = await uRes.json();
                const data = Array.isArray(dataRaw) ? dataRaw : [];
                const logsRaw = await lRes.json();
                const allLogs = Array.isArray(logsRaw) ? logsRaw : [];

                const usersWithActivity = data.map(user => {
                    const userLogs = allLogs.filter(log => log.username?.trim().toLowerCase() === user.username?.trim().toLowerCase());
                    const loginTime = getLatestLoginTime(userLogs);
                    const logoutTime = getLatestLogoutTime(userLogs);
                    
                    // Determine status: if user has login but no logout, they're online
                    let computedStatus = user.status;
                    if (user.status !== 'Deactivated') {
                        const hasLogin = loginTime && String(loginTime).trim() && String(loginTime).toLowerCase() !== 'null';
                        const hasLogout = logoutTime && String(logoutTime).trim() && String(logoutTime).toLowerCase() !== 'null';
                        const loginMs = hasLogin ? getIndianDateTimeMs(loginTime) : Number.NEGATIVE_INFINITY;
                        const logoutMs = hasLogout ? getIndianDateTimeMs(logoutTime) : Number.NEGATIVE_INFINITY;
                        
                        computedStatus = (hasLogin && (!hasLogout || loginMs > logoutMs)) ? 'Online' : 'Offline';
                    }

                    return {
                        ...user,
                        status: computedStatus,
                        login_time: loginTime,
                        logout_time: logoutTime
                    };
                });

                setUsersList(usersWithActivity);

                const activeUsers = usersWithActivity.filter(u => u.status === 'Online').length;
                const activeTotal = usersWithActivity.filter(u => u.status !== 'Deactivated').length;
                const productivity = activeTotal > 0 ? Math.round((activeUsers / activeTotal) * 100) : 0;
                setDashboardStats({
                    dailyProductivity: `${productivity}%`,
                    weeklyActivity: `${productivity}%`
                });
            }
        } catch (err) {
            console.warn("Real-time polling error for users:", err);
        }
    };

    const fetchLogs = async () => {
        try {
            const [logsResponse, activityResponse] = await Promise.all([
                fetch(`${API_BASE_URL}/api/logs`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/activity`, { credentials: "include" })
            ]);

            if (logsResponse.ok) {
                const dataRaw = await logsResponse.json();
                const data = Array.isArray(dataRaw) ? dataRaw : [];
                const activitiesRaw = activityResponse.ok ? await activityResponse.json() : [];
                const activities = Array.isArray(activitiesRaw) ? activitiesRaw : [];
                const mergedLogs = mergeLogsWithActivityIdle(data, activities);
                setLogsData(mergedLogs);
                return mergedLogs;
            }

            return [];
        } catch (err) {
            console.warn("Real-time polling error for logs:", err);
            return [];
        }
    };

    const fetchDashboardData = async () => {
        try {
            const [uRes, rRes, lRes, aRes, mRes, mentorsRes] = await Promise.all([
                fetch(`${API_BASE_URL}/api/users`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/daily-reports`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/logs`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/activity`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/mentors/performance`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/admins?role=mentor`, { credentials: "include" })
            ]);

            const usersRaw = uRes.ok ? await uRes.json() : [];
            const users = Array.isArray(usersRaw) ? usersRaw : [];
            const reportsRaw = rRes.ok ? await rRes.json() : [];
            const reports = Array.isArray(reportsRaw) ? reportsRaw : [];
            const logsRaw = lRes.ok ? await lRes.json() : [];
            const logs = Array.isArray(logsRaw) ? logsRaw : [];
            const activitiesRaw = aRes.ok ? await aRes.json() : [];
            const activities = Array.isArray(activitiesRaw) ? activitiesRaw : [];
            const performanceRaw = mRes.ok ? await mRes.json() : [];
            const performance = Array.isArray(performanceRaw) ? performanceRaw : [];
            const mentorsRaw = mentorsRes?.ok ? await mentorsRes.json() : [];
            const mentorsData = Array.isArray(mentorsRaw) ? mentorsRaw : [];

            if (uRes.ok && lRes.ok) {
                const usersWithActivity = users.map(user => {
                    const userLogs = logs.filter(log => log.username?.trim().toLowerCase() === user.username?.trim().toLowerCase());
                    const latestLog = userLogs.length > 0 ? userLogs[0] : null;
                    const loginTime = getLatestLoginTime(userLogs);
                    const logoutTime = getLatestLogoutTime(userLogs);
                    
                    // Determine status: if user has login but no logout, they're online
                    let computedStatus = user.status;
                    if (user.status !== 'Deactivated') {
                        const hasLogin = loginTime && String(loginTime).trim() && String(loginTime).toLowerCase() !== 'null';
                        const hasLogout = logoutTime && String(logoutTime).trim() && String(logoutTime).toLowerCase() !== 'null';
                        const loginMs = hasLogin ? getIndianDateTimeMs(loginTime) : Number.NEGATIVE_INFINITY;
                        const logoutMs = hasLogout ? getIndianDateTimeMs(logoutTime) : Number.NEGATIVE_INFINITY;
                        
                        computedStatus = (hasLogin && (!hasLogout || loginMs > logoutMs)) ? 'Online' : 'Offline';
                    }

                    return {
                        ...user,
                        status: computedStatus,
                        login_time: loginTime,
                        logout_time: logoutTime
                    };
                });

                setUsersList(usersWithActivity);
                const activeUsers = usersWithActivity.filter(u => u.status === 'Online').length;
                const activeTotal = usersWithActivity.filter(u => u.status !== 'Deactivated').length;
                const productivity = activeTotal > 0 ? Math.round((activeUsers / activeTotal) * 100) : 0;
                setDashboardStats({
                    dailyProductivity: `${productivity}%`,
                    weeklyActivity: `${productivity}%`
                });
            }
                    if (rRes.ok) {
                setReportsData(reports); // All reports, no domain filter
            }
            if (lRes.ok) {
                setLogsData(mergeLogsWithActivityIdle(logs, activities));
                setActivityData(activities);
                updateLiveActivityState(activities, logs, currentUser.role, currentUser.username, buildUserDirectory(users, mentorsData));
            }
            if (mRes.ok) {
                setMentorPerformance(performance); // All mentor performance, no domain filter
            }
            if (mentorsRes && mentorsRes.ok) {
                setMentorsList(mentorsData);
            }
        } catch (err) {
            console.error("Failed to fetch dashboard data:", err);
        }
    };

    const handleUsersNav = async (view = 'users') => {
        try {
            setIsLoading(true);
            setError(null);
            setUserDomainFilter("");
            await fetchUsers();
            setCurrentView(view);
        } catch (err) {
            console.error(err);
            setError(err.message);
        } finally {
            setIsLoading(false);
        }
    };

    const handleDashboardNav = async () => {
        try {
            setIsLoading(true);
            setError(null);
            await fetchDashboardData();
            setCurrentView('dashboard');
        } catch (err) {
            console.error(err);
            setError(err.message);
        } finally {
            setIsLoading(false);
        }
    };

    const handleOpenUserProfile = async (user) => {
        if (!user?.username) return;

        let availableLogs = logsData;
        if (availableLogs.length === 0) {
            availableLogs = await fetchLogs();
        }

        const userLogs = availableLogs.filter(log =>
            log.username?.trim().toLowerCase() === user.username?.trim().toLowerCase()
        );
        const recentLog = userLogs
            .slice()
            .sort((a, b) => getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a)))[0];
        const dateKey = recentLog ? getLogDateKey(recentLog) : formatIndianDate(new Date());

        setSelectedUserProfile({
            username: user.username,
            dateKey,
            dateLabel: dateKey || 'N/A',
            email: user.email || '—',
            domain: user.domain || user.Domain || '—',
            designation: user.designation || 'N/A',
            role: user.role || 'User',
            custom_id: user.custom_id,
            id: user.id
        });

        setSelectedAuditProfile(null);
        navigate('/admin/user-activity');
    };

    const handleCloseUserProfile = () => {
        setSelectedUserProfile(null);
        navigate('/admin/users');
    };

    const handleOpenAuditProfile = (log) => {
        if (!log?.username) return;

        const usernameKey = String(log.username || '').trim().toLowerCase();
        const emailKey = String(log.email || '').trim().toLowerCase();
        const matchedUser = [...usersList, ...taskUsers, ...mentorsList].find((user) => {
            const userUsername = String(user.username || '').trim().toLowerCase();
            const userEmail = String(user.email || '').trim().toLowerCase();
            return userUsername === usernameKey || (!!emailKey && userEmail === emailKey);
        });

        setSelectedAuditProfile({
            username: log.username,
            dateKey: getLogDateKey(log),
            dateLabel: getLogDateKey(log) || 'N/A',
            email: matchedUser?.email || log.email || 'â€”',
            domain: matchedUser?.domain || matchedUser?.Domain || log.domain || 'â€”',
            designation: matchedUser?.designation || log.designation || 'N/A',
            email: matchedUser?.email || log.email || 'N/A',
            domain: matchedUser?.domain || matchedUser?.Domain || log.domain || 'N/A',
            role: matchedUser?.role || log.role || 'User',
            custom_id: matchedUser?.custom_id || log.custom_id || '',
            id: matchedUser?.id || ''
        });
        setSelectedUserProfile(null);
        setLogsDateFilter("");
        setCurrentView('logs');
    };

    const handleOpenLiveMonitoringProfile = (person) => {
        const username = person?.username;
        if (!username) return;

        setPendingLiveMonitoringUsername(username);
        setSelectedLiveUser(null);
        setCurrentView('monitoring');
        navigate('/admin/monitoring');
    };

    const handleCloseAuditProfile = () => {
        setSelectedAuditProfile(null);
    };

    const fetchTaskUsers = async () => {
        try {
            const res = await fetch(`${API_BASE_URL}/api/users`, { credentials: "include" });
            if (!res.ok) return;
            const data = await res.json();
            setTaskUsers(Array.isArray(data) ? data : []);
        } catch (err) {
            console.warn("Failed to fetch task users:", err);
            setTaskUsers([]);
        }
    };

    const fetchTasks = async () => {
        try {
            const res = await fetch(`${API_BASE_URL}/api/tasks`, { credentials: "include" });
            if (!res.ok) return;
            const data = await res.json();
            setTasks(Array.isArray(data) ? data : []);
        } catch (err) {
            console.warn("Failed to fetch tasks:", err);
            setTasks([]);
        }
    };

    const handleCreateTask = async (e) => {
        e.preventDefault();
        try {
            const payload = {
                title: newTask.title,
                description: newTask.description,
                domain: newTask.domain,
                assignedTo: newTask.assignedTo,
                userId: newTask.userId.trim(),
                username: newTask.userId.trim(),
                internEmail: newTask.internEmail,
                deadline: newTask.deadline,
                priority: newTask.priority,
                status: "Pending",
                assignedBy: currentUser.username || currentUser.name || "Admin",
            };

            const res = await fetch(`${API_BASE_URL}/api/tasks`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                credentials: "include",
                body: JSON.stringify(payload),
            });

            if (res.ok) {
                alert(`Task assigned successfully!`);
                setNewTask({ title: "", domain: "", assignedTo: "", userId: "", internEmail: "", deadline: new Date().toISOString().split("T")[0], priority: "Medium", description: "" });
                setCurrentView('assigned-tasks');
                navigate("/admin/assigned-tasks");
            } else {
                const err = await res.json();
                alert(`Error: ${err.error || "Failed to assign task"}`);
            }
        } catch (err) {
            console.error("Failed to create task:", err);
            alert("Failed to connect to the server. Please try again later.");
        }
    };

    // URL-based view management
    useEffect(() => {
        const path = location.pathname;
        clearPolling();

        if (path.endsWith('/users')) {
            handleUsersNav('users');
            pollingIntervalRef.current = setInterval(fetchUsers, USERS_POLL_MS);
        } else if (path.endsWith('/create-user')) {
            setCurrentView('create-user');
        } else if (path.endsWith('/daily-reports')) {
            handleReportFolderClick('Daily Reports');
        } else if (path.endsWith('/weekly-reports')) {
            handleReportFolderClick('Weekly Reports');
        } else if (path.endsWith('/domains')) {
            setCurrentView('domains');
            if (usersList.length === 0) {
                fetch(`${API_BASE_URL}/api/users`, { credentials: "include" })
                    .then(res => res.ok ? res.json() : [])
                    .then(data => setUsersList(data))
                    .catch(err => console.error("Failed to fetch users for domains", err));
            }
        } else if (path.endsWith('/monitoring')) {
            setCurrentView('monitoring');
            fetchMonitoringData();
            pollingIntervalRef.current = setInterval(fetchMonitoringData, DASHBOARD_POLL_MS);
        } else if (path.endsWith('/assign-task')) {
            setCurrentView('assign-task');
            fetchTaskUsers();
        } else if (path.endsWith('/assigned-tasks')) {
            setCurrentView('assigned-tasks');
            fetchTasks();
        } else if (path.endsWith('/mentors')) {
            setCurrentView('mentors');
            fetchMentors();
            pollingIntervalRef.current = setInterval(fetchMentors, MENTORS_POLL_MS);
        } else if (path.endsWith('/user-activity')) {
            setCurrentView('user-activity');
            fetchLogs();
            pollingIntervalRef.current = setInterval(fetchLogs, LOGS_POLL_MS);
        } else if (path.endsWith('/logs')) {
            setCurrentView('logs');
            setSelectedAuditProfile(null);
            fetchLogs();
            pollingIntervalRef.current = setInterval(fetchLogs, LOGS_POLL_MS);
        } else {
            setSelectedAuditProfile(null);
            handleDashboardNav();
            pollingIntervalRef.current = setInterval(fetchDashboardData, DASHBOARD_POLL_MS);
        }

        return () => {
            clearPolling();
        };
    }, [location.pathname]);

    useEffect(() => {
        try {
            const storedUser = localStorage.getItem('currentUser');
            if (storedUser) {
                const parsedUser = JSON.parse(storedUser);
                if (parsedUser) {
                    setCurrentUser(prev => ({
                        ...prev,
                        name: parsedUser.username || prev.name,
                        domain: parsedUser.domain || prev.domain,
                        role: parsedUser.role || prev.role,
                        designation: parsedUser.designation || prev.designation
                    }));
                }
            }
        } catch (e) {
            console.error(e);
        }
    }, []);

    useEffect(() => {
        if (selectedUserProfile?.username && logsData.length > 0) {
            const userLogs = logsData
                .filter((log) => log.username?.trim().toLowerCase() === selectedUserProfile.username?.trim().toLowerCase())
                .sort((a, b) => getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a)));

            if (userLogs.length > 0) {
                const latestDateKey = getLogDateKey(userLogs[0]);
                if (latestDateKey && latestDateKey !== selectedUserProfile.dateKey) {
                    setSelectedUserProfile((prev) => prev ? ({
                        ...prev,
                        dateKey: latestDateKey,
                        dateLabel: latestDateKey,
                    }) : prev);
                }
            }
        }

        if (selectedAuditProfile?.username && logsData.length > 0) {
            const auditLogs = logsData
                .filter((log) => log.username?.trim().toLowerCase() === selectedAuditProfile.username?.trim().toLowerCase())
                .sort((a, b) => getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a)));

            if (auditLogs.length > 0) {
                const latestDateKey = getLogDateKey(auditLogs[0]);
                if (latestDateKey && latestDateKey !== selectedAuditProfile.dateKey) {
                    setSelectedAuditProfile((prev) => prev ? ({
                        ...prev,
                        dateKey: latestDateKey,
                        dateLabel: latestDateKey,
                    }) : prev);
                }
            }
        }
    }, [logsData, selectedUserProfile, selectedAuditProfile]);

    return (
        <div className="flex h-screen bg-[#F8F9FA] font-sans text-slate-800">
            {/* Logout Modal */}
            {/* Loading Overlay */}
            {isLoading && (
                <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
                    <div className="bg-white rounded-lg p-6 flex flex-col items-center gap-3">
                        <div className="w-8 h-8 border-4 border-orange-200 border-t-orange-500 rounded-full animate-spin"></div>
                        <p className="text-slate-700 font-medium">Loading...</p>
                    </div>
                </div>
            )}

            {/* Error Toast */}
            {error && (
                <div className="fixed top-4 right-4 bg-red-500 text-white px-4 py-3 rounded-lg shadow-lg z-50 flex items-center gap-2">
                    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <circle cx="12" cy="12" r="10"></circle>
                        <line x1="12" y1="8" x2="12" y2="12"></line>
                        <line x1="12" y1="16" x2="12.01" y2="16"></line>
                    </svg>
                    {error}
                </div>
            )}

            {/* Sidebar */}
            <aside className={`w-64 bg-white flex flex-col border-r border-slate-200 shrink-0 transition-transition duration-300 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0 fixed md:relative z-30 h-full`}>
                {/* Brand */}
                <div className="h-16 flex items-center px-6 bg-orange-500 text-white font-bold text-xl tracking-wide shadow-md z-10">
                    <span className="mr-2">⚡</span> Intern Head
                </div>

                {/* User Card */}
                <div className="p-4 border-b border-slate-100 bg-orange-50/30">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full border-2 border-white shadow-sm overflow-hidden">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=John" alt="Admin" className="w-full h-full bg-orange-100" />
                        </div>
                        <div>
                            <p className="text-sm font-bold text-slate-700">Hello, {currentUser.name}!</p>
                            <p className="text-xs text-slate-500">{currentUser.designation}</p>
                            
                        </div>
                    </div>
                </div>

                {/* Navigation in sidebar */}
                <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
                    <SidebarItem icon={<HomeIcon />} label="Dashboard" active={currentView === 'dashboard'} onClick={() => handleSidebarNav('Dashboard')} />
                    <SidebarItem icon={<GlobeIcon />} label="Domain Management" active={currentView === 'domains'} onClick={() => handleSidebarNav('Domain Management')} />
                    <SidebarItem icon={<UserPlusIcon />} label="Create User" active={currentView === 'create-user'} onClick={() => { setEditingData(null); handleSidebarNav('Create User'); }} />
                    <SidebarItem icon={<UsersIcon />} label="Users" active={currentView === 'users'} onClick={() => handleSidebarNav('Users')} />
                    <SidebarItem icon={<FileTextIcon />} label="Daily Reports" active={currentView === 'daily-reports'} onClick={() => handleSidebarNav('Daily Reports')} />
                    <SidebarItem icon={<FileTextIcon />} label="Weekly Reports" active={currentView === 'weekly-reports'} onClick={() => handleSidebarNav('Weekly Reports')} />
                    <SidebarItem icon={<MonitorIcon />} label="Live Monitoring" active={currentView === 'monitoring'} onClick={() => handleSidebarNav('Live Monitoring')} />
                    
                    <SidebarItem 
                        icon={<TaskIcon />} 
                        label="Task Assigning" 
                        active={currentView === 'assign-task' || currentView === 'assigned-tasks'} 
                        hasSubmenu
                        isOpen={taskMenuOpen}
                        onClick={() => setTaskMenuOpen(!taskMenuOpen)} 
                    >
                        <div className="ml-9 mt-1 space-y-1 border-l-2 border-orange-200 pl-2">
                            <button onClick={(e) => { e.stopPropagation(); setCurrentView('assign-task'); navigate('/admin/assign-task'); }} className={`block w-full text-left px-3 py-2 text-sm transition-colors ${currentView === 'assign-task' ? "text-orange-600 font-medium" : "text-slate-600 hover:text-orange-600"}`}>
                                Assign New Task
                            </button>
                            <button onClick={(e) => { e.stopPropagation(); setCurrentView('assigned-tasks'); navigate('/admin/assigned-tasks'); }} className={`block w-full text-left px-3 py-2 text-sm transition-colors ${currentView === 'assigned-tasks' ? "text-orange-600 font-medium" : "text-slate-600 hover:text-orange-600"}`}>
                                Assigned Tasks
                            </button>
                        </div>
                    </SidebarItem>

                    <SidebarItem icon={<UserCheckIcon />} label="Mentors Overview" active={currentView === 'mentors'} onClick={() => handleSidebarNav('Mentors Overview')} />
                    <SidebarItem icon={<ActivityIcon />} label="System Logs" active={currentView === 'logs'} onClick={() => handleSidebarNav('Logs')} />
                </nav>

                {/* Bottom User Info */}
                <div className="p-4 bg-slate-50 border-t border-slate-200">
                    <div className="flex items-center gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                        <div className="w-8 h-8 rounded-full bg-orange-100 flex items-center justify-center text-orange-600 font-bold text-xs overflow-hidden">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=John" alt="User" />
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-slate-700 truncate">{currentUser.name}</p>
                            <p className="text-xs text-slate-500 truncate">{currentUser.domain}</p>
                        </div>
                    </div>

                    <div className="mt-3 space-y-1">
                        <button
                            onClick={handleLogout}
                            className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
                        >
                            <LogOutIcon size={16} /> Logout
                        </button>
                    </div>
                </div>
            </aside>

            {/* Main Content */}
            <div className="flex-1 flex flex-col min-w-0 overflow-hidden">

                {/* Top Header */}
                <header className="h-16 bg-orange-500 text-white flex items-center justify-between px-4 sm:px-6 lg:px-8 shadow-sm">
                    <div className="flex items-center flex-1">
                        <button onClick={() => setSidebarOpen(!sidebarOpen)} className="md:hidden mr-4 p-2 text-white/80 hover:bg-white/10 rounded-lg">
                            <MenuIcon />
                        </button>
                        <div className="relative w-full max-w-md">
                            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                                <SearchIcon className="h-5 w-5 text-orange-300" />
                            </div>
                            <input
                                type="text"
                                className="block w-full pl-10 pr-3 py-2 border border-transparent rounded-lg leading-5 bg-white/20 text-white placeholder-orange-100 focus:outline-none focus:bg-white/30 focus:ring-0 transition-all sm:text-sm"
                                placeholder="Search Admin..."
                            />
                        </div>
                    </div>

                    <div className="flex items-center gap-4">
                        <button className="p-2 text-white/80 hover:text-white transition-colors relative">
                            <HomeIcon size={20} />
                        </button>
                        <button className="p-2 text-white/80 hover:text-white transition-colors">
                            <ClockIcon size={20} />
                        </button>
                        <div className="h-8 w-8 rounded-full border border-white/50 overflow-hidden bg-white">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=John" alt="Profile" />
                        </div>
                    </div>
                </header>

                {/* Scrollable Content */}
                <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">

                    {currentView === 'dashboard' ? (
                        <>
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
                                <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                                    <span>Hello, <span className="text-orange-600">{currentUser.name}</span>!</span>
                                    {currentUser.designation && (
                                        <span className="px-3 py-1 bg-orange-50 text-orange-600 text-xs rounded-full border border-orange-100 uppercase tracking-wider shadow-sm">
                                            {currentUser.designation}
                                        </span>
                                    )}
                                </h1>
                                <button
                                    onClick={handleLogout}
                                    className="inline-flex items-center px-4 py-2 bg-white border border-slate-300 rounded-lg shadow-sm text-sm font-medium text-slate-700 hover:bg-slate-50"
                                >
                                    <LogOutIcon size={16} className="mr-2 text-slate-500" /> Logout
                                </button>
                            </div>

                            {/* Domain Overview Cards */}
                            <div className="mb-8">
                                <div className="flex justify-between items-center mb-4">
                                    <h2 className="text-xl font-bold text-slate-800">Domain Overview</h2>
                                    <button className="text-slate-400 hover:text-slate-600"><HelpCircleIcon size={20} /></button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                    {/* Total Users */}
                                    <div
                                        onClick={() => handleSidebarNav('Users')}
                                        className="bg-orange-500 rounded-xl p-4 text-white shadow-lg shadow-orange-200 cursor-pointer hover:scale-[1.02] transition-transform"
                                    >
                                        <div className="flex justify-between items-start">
                                            <div className="flex gap-3">
                                                <div className="p-2 bg-white/20 rounded-lg h-fit"><UsersIcon size={24} /></div>
                                                <div>
                                                    <p className="font-semibold text-white/90">Total Users</p>
                                                    <p className="text-xs text-white/70">Total Starters</p>
                                                </div>
                                            </div>
                                            <div className="bg-orange-600 text-white font-bold px-3 py-1 rounded-lg">{usersList.filter(u => u.status !== 'Deactivated').length}</div>
                                        </div>
                                    </div>

                                    {/* Total Mentors */}
                                    <div
                                        onClick={() => handleSidebarNav('Mentors Overview')}
                                        className="bg-orange-500 rounded-xl p-4 text-white shadow-lg shadow-orange-200 cursor-pointer hover:scale-[1.02] transition-transform"
                                    >
                                        <div className="flex justify-between items-start">
                                            <div className="flex gap-3">
                                                <div className="p-2 bg-white/20 rounded-lg h-fit"><UserCheckIcon size={24} /></div>
                                                <div>
                                                    <p className="font-semibold text-white/90">Total Mentors</p>
                                                    <p className="text-xs text-white/70">Team Leads</p>
                                                </div>
                                            </div>
                                            <div className="bg-orange-600 text-white font-bold px-3 py-1 rounded-lg">
                                                {mentorsList.length}
                                            </div>
                                        </div>
                                    </div>

                                    {/* Weekly Activity */}
                                    <div className="bg-orange-500 rounded-xl p-4 text-white shadow-md">
                                        <div className="flex justify-between items-center">
                                            <div className="flex gap-3">
                                                <div className="p-2 bg-white/20 rounded-lg"><FileTextIcon size={24} /></div>
                                                <div>
                                                    <p className="font-semibold">Weekly</p>
                                                    <p className="text-xs text-white/70">Activity</p>
                                                </div>
                                            </div>
                                            <span className="font-bold text-xl bg-orange-600 text-white px-3 py-1 rounded-lg">{dashboardStats.weeklyActivity}</span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Middle Section: Live Monitoring */}
                            <div className="mb-8">
                                    <LiveMonitoringPanel
                                        liveMonitoringSummary={liveMonitoringSummary}
                                        liveUserActivity={liveUserActivity}
                                        selectedLiveUser={selectedLiveUser}
                                        setSelectedLiveUser={setSelectedLiveUser}
                                        targetUsername={pendingLiveMonitoringUsername}
                                        onTargetHandled={() => setPendingLiveMonitoringUsername('')}
                                    />
                            </div>

                            {/* Reports Folders */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                                <div onClick={() => navigate('/admin/daily-reports')} className="cursor-pointer hover:shadow-md transition-shadow">
                                    <ReportFolder title="Daily Reports" count="View All" color="text-orange-500" />
                                </div>
                                <div onClick={() => navigate('/admin/weekly-reports')} className="cursor-pointer hover:shadow-md transition-shadow">
                                    <ReportFolder title="Weekly Reports" count="View All" color="text-amber-500" />
                                </div>
                            </div>

                            {/* Recent Log Activity */}
                            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                                <div className="p-6 border-b border-slate-100 flex flex-col gap-4 lg:flex-row lg:justify-between lg:items-center bg-white">
                                    <h3 className="font-bold text-lg text-slate-800">Recent Log Activity</h3>
                                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                                        <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                                            DATE
                                            <input
                                                type="date"
                                                value={logsDateFilter}
                                                onChange={(e) => setLogsDateFilter(e.target.value)}
                                                className="h-10 w-48 px-4 border border-slate-200 rounded-lg text-base font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                                            />
                                        </label>
                                        {logsDateFilter && (
                                            <button
                                                type="button"
                                                onClick={() => setLogsDateFilter("")}
                                                className="h-10 px-4 border border-slate-200 rounded-lg text-xs text-slate-500 hover:bg-slate-50 font-bold uppercase tracking-wider"
                                            >
                                                Clear
                                            </button>
                                        )}
                                        <button onClick={() => handleSidebarNav('Logs')} className="h-10 px-5 border border-slate-200 rounded-lg text-sm text-orange-600 flex items-center gap-2 hover:bg-slate-50 font-bold uppercase tracking-wide">
                                            View All
                                        </button>
                                    </div>
                                </div>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left">
                                        <thead className="text-xs text-slate-500 uppercase bg-slate-50/50">
                                            <tr>
                                                <th className="px-6 py-3 font-medium text-xs">ID</th>
                                                <th className="px-6 py-3 font-medium text-xs">Date</th>
                                                <th className="px-6 py-3 font-medium text-xs">Login Time</th>
                                                <th className="px-6 py-3 font-medium text-xs">Logout Time</th>
                                                <th className="px-6 py-3 font-medium text-xs">Username</th>
                                                <th className="px-6 py-3 font-medium text-xs">Designation</th>
                                                <th className="px-6 py-3 font-medium text-xs">Email</th>
                                                <th className="px-6 py-3 font-medium text-xs">Domain</th>
                                                    <th className="px-6 py-3 font-medium text-xs">Role Type</th>
                                                <th className="px-6 py-3 font-medium text-xs">Status</th>
                                                <th className="px-6 py-3 font-medium text-xs">Action</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100 italic">
                                            {logsData.length === 0 ? (
                                                <tr>
                                                    <td colSpan="11" className="px-6 py-10 text-center text-slate-400 text-sm">
                                                        No recent log activities recorded.
                                                    </td>
                                                </tr>
                                            ) : recentLogsPreviewData.length === 0 ? (
                                                <tr>
                                                    <td colSpan="11" className="px-6 py-10 text-center text-slate-400 text-sm">
                                                        {logsDateFilter ? "No online log activities found for the selected date." : "No online user or admin log activities right now."}
                                                    </td>
                                                </tr>
                                            ) : (
                                                recentLogsPreviewData.map((log) => (
                                                    <LogStartRow
                                                        key={log.id}
                                                        {...log}
                                                        onSelectUser={() => handleOpenAuditProfile(log)}
                                                        onSelectStatus={() => handleOpenLiveMonitoringProfile(log)}
                                                    />
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </>
                        // Users Management View
                    ) : currentView === 'users' ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="p-6 border-b border-slate-100 flex flex-col gap-4 lg:flex-row lg:justify-between lg:items-center bg-slate-50/50">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={() => setCurrentView('dashboard')} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        System Users
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1">Viewing all registered users in the system</p>
                                </div>
                                <div className="flex flex-wrap items-center gap-3">
                                    <select
                                        value={userDomainFilter}
                                        onChange={(e) => setUserDomainFilter(e.target.value)}
                                        className="px-3 py-1.5 bg-white border border-slate-200 rounded-lg text-sm font-semibold text-slate-600 focus:outline-none focus:ring-2 focus:ring-orange-500"
                                    >
                                        <option value="">All Domains</option>
                                        {uniqueUserDomains.map(d => (
                                            <option key={d} value={d}>{d}</option>
                                        ))}
                                    </select>
                                    <div className="relative w-full sm:w-64">
                                        <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                                            <SearchIcon size={16} className="text-slate-400" />
                                        </div>
                                        <input
                                            type="text"
                                            placeholder="Search name, email, or ID..."
                                            value={searchQuery}
                                            onChange={(e) => setSearchQuery(e.target.value)}
                                            className="block w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg leading-5 bg-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-500 sm:text-sm shadow-sm"
                                        />
                                    </div>
                                    <button
                                        onClick={() => { setEditingData(null); setCurrentView('create-user'); navigate('/admin/create-user'); }}
                                        className="px-4 py-2 bg-orange-500 text-white rounded-lg hover:bg-orange-600 transition-colors flex items-center gap-2 shadow-sm text-sm font-bold"
                                    >
                                        <UserPlusIcon size={18} /> Add New User
                                    </button>
                                    <span className="px-3 py-1 bg-orange-100 text-orange-600 rounded-full text-xs font-bold flex items-center">
                                        {filteredUsersList.length} Total Users
                                    </span>
                                </div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                        <tr>
                                            <th className="px-6 py-4 text-xs">ID</th>
                                            <th className="px-6 py-4">Username</th>
                                            <th className="px-6 py-4">Email</th>
                                            <th className="px-6 py-4">Domain</th>
                                            <th className="px-6 py-4">Designation</th>
                                            <th className="px-6 py-4">Login Time</th>
                                            <th className="px-6 py-4">Logout Time</th>
                                            <th className="px-6 py-4">Status</th>
                                            <th className="px-6 py-4 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {filteredUsersList.length === 0 ? (
                                            <tr>
                                                <td colSpan="7" className="p-12 text-center text-slate-400">
                                                    {searchQuery ? "No matching users found." : "No users found in the system."}
                                                </td>
                                            </tr>
                                        ) : (
                                            paginatedUsersList.map((user) => (
                                                <tr key={user.id} className="hover:bg-slate-50 transition-colors">
                                                     <td className="px-6 py-4 text-slate-500 font-mono text-xs">{user.custom_id || user.id}</td>
                                                     <td className="px-6 py-4">
                                                         <div className="flex items-center gap-3">
                                                             <div className="w-9 h-9 rounded-full bg-orange-100 flex items-center justify-center text-orange-600 font-bold text-sm shrink-0">
                                                                 {(user.username || 'U').charAt(0).toUpperCase()}
                                                             </div>
                                                             <div>
                                                                 <p className="font-bold text-slate-800 whitespace-nowrap">{user.username}</p>
                                                             </div>
                                                         </div>
                                                     </td>
                                                     <td className="px-6 py-4 text-slate-600 text-sm">{user.email || 'No email'}</td>
                                                     <td className="px-6 py-4">
                                                         <span className="px-2 py-1 bg-slate-100 text-slate-600 rounded text-[10px] font-bold uppercase">{user.domain || 'N/A'}</span>
                                                     </td>
                                                     <td className="px-6 py-4">
                                                         <span className="font-bold text-slate-700 text-sm">{user.designation || 'N/A'}</span>
                                                     </td>
                                                     <td className="px-6 py-4 text-slate-600 text-xs font-medium whitespace-nowrap">
                                                         {user.login_time ? formatIndianDateTime(user.login_time) : '—'}
                                                     </td>
                                                     <td className="px-6 py-4 text-slate-600 text-xs font-medium whitespace-nowrap">
                                                         {user.logout_time ? formatIndianDateTime(user.logout_time) : '—'}
                                                     </td>
                                                     <td className="px-6 py-4">
                                                         <span className={`px-2 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${user.status === 'Online' ? 'bg-green-100 text-green-700' : user.status === 'Deactivated' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>
                                                             {user.status === 'Online' ? 'Online' : user.status === 'Deactivated' ? 'Deactivated' : 'Offline'}
                                                         </span>
                                                     </td>
                                                     <td className="px-6 py-4 text-right">
                                                         <div className="flex items-center justify-end gap-2">
                                                             <button className="text-blue-600 hover:text-blue-800 font-medium text-xs px-3 py-1 bg-blue-50 rounded hover:bg-blue-100 transition-colors">
                                                                 Edit
                                                             </button>
                                                             <button
                                                                 onClick={() => handleOpenUserProfile(user)}
                                                                 className="text-amber-600 hover:text-amber-800 font-medium text-xs px-3 py-1 bg-amber-50 rounded hover:bg-amber-100 transition-colors"
                                                             >
                                                                 Activity
                                                             </button>
                                                             <button
                                                                 onClick={() => handleToggleDeactivate(user.id, user.username, user.status)}
                                                                 className={`font-medium text-xs px-3 py-1 rounded transition-colors ${user.status === "Deactivated" ? "bg-emerald-50 text-emerald-600 hover:bg-emerald-100" : "bg-orange-50 text-orange-600 hover:bg-orange-100"}`}
                                                             >
                                                                 {user.status === "Deactivated" ? "Activate" : "Deactivate"}
                                                             </button>
                                                         </div>
                                                     </td>
                                                 </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                            <PaginationControls
                                currentPage={normalizedUsersPage}
                                totalItems={filteredUsersList.length}
                                pageSize={USERS_PAGE_SIZE}
                                onPageChange={setUsersPage}
                            />
                        </div>
                        // User Activity View
                    ) : currentView === 'user-activity' ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={handleCloseUserProfile} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        User Activity Profile
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1">
                                        {selectedUserProfile
                                            ? `Daily activity summary for ${selectedUserProfile.username} on ${selectedUserProfile.dateLabel}`
                                            : 'Select a user from System Users to view activity details.'}
                                    </p>
                                </div>
                            </div>
                            {selectedUserProfile ? (
                                <UserAuditProfile
                                    profile={selectedUserProfile}
                                    logs={logsData}
                                    onBack={handleCloseUserProfile}
                                />
                            ) : (
                                <div className="p-12 text-center text-slate-400 italic">
                                    No user selected.
                                </div>
                            )}
                        </div>
                        // Mentors Overview
                    ) : currentView === 'mentors' ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={() => setCurrentView('dashboard')} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        Mentors Overview
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1">Manage and view all mentors</p>
                                </div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                        <tr>
                                            <th className="px-6 py-4">Mentor Name</th>
                                            <th className="px-6 py-4">Domain</th>
                                            <th className="px-6 py-4">ID</th>
                                            <th className="px-6 py-4">Assigned Students</th>
                                            <th className="px-6 py-4">Status</th>
                                            <th className="px-6 py-4 text-right">Actions</th>
                                            {/* <th className="px-6 py-4"></th>
                                            <th className="px-6 py-4"></th> */}
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {mentorsList.length === 0 ? (
                                            <tr>
                                                <td colSpan="6" className="p-12 text-center text-slate-400">
                                                    No mentors found.
                                                </td>
                                            </tr>
                                        ) : (
                                    paginatedMentorsList.map((mentor) => (
                                                <tr key={mentor.id} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-6 py-4 font-bold text-slate-800">{mentor.username}</td>
                                                    <td className="px-6 py-4 text-slate-600">{mentor.domain}</td>
                                                    <td className="px-6 py-4 text-slate-500 font-mono text-xs">{mentor.custom_id || mentor.id}</td>
                                                    <td className="px-6 py-4 font-semibold text-slate-700">
                                                        {usersList.filter(u => u.domain === mentor.domain && u.id !== mentor.id && u.status !== 'Deactivated').length}
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <span className={`px-2 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${mentor.status === 'Online' ? 'bg-green-100 text-green-700' : mentor.status === 'Deactivated' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>
                                                            {mentor.status === 'Online' ? 'Online' : mentor.status === 'Deactivated' ? 'Deactivated' : 'Offline'}
                                                        </span>
                                                    </td>
                                                    <td className="px-6 py-4 text-right">
                                                        <div className="flex items-center justify-end gap-2">
                                                            <button className="text-blue-600 hover:text-blue-800 font-medium text-xs px-3 py-1 bg-blue-50 rounded hover:bg-blue-100 transition-colors">
                                                                Edit
                                                            </button>
                                                        </div>
                                                    </td>
                                                    {/* <td className="px-6 py-4"></td>
                                                    <td className="px-6 py-4"></td> */}
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                        <PaginationControls
                            currentPage={normalizedMentorsPage}
                            totalItems={mentorsList.length}
                            pageSize={USERS_PAGE_SIZE}
                            onPageChange={setMentorsPage}
                        />
                            </div>
                        </div>
                        // Domain Management View
                    ) : currentView === 'domains' ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={() => setCurrentView('dashboard')} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        Domain Management
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1">Overview of active domains and assigned users</p>
                                </div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                        <tr>
                                            <th className="px-6 py-4">ID</th>
                                            <th className="px-6 py-4">Domains</th>
                                            <th className="px-6 py-4">Active Users</th>
                                            <th className="px-6 py-4">Status</th>
                                            <th className="px-6 py-4"></th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {[...new Set(usersList.map(u => u.domain).filter(Boolean))].length === 0 ? (
                                            <tr>
                                                <td colSpan="5" className="p-12 text-center text-slate-400">
                                                    No domains found.
                                                </td>
                                            </tr>
                                        ) : (
                                            [...new Set(usersList.map(u => u.domain).filter(Boolean))].map((domain, index) => (
                                                <tr key={index} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-6 py-4 text-slate-500 font-mono text-xs">#{index + 1}</td>
                                                    <td className="px-6 py-4 font-bold text-slate-800">{domain}</td>
                                                    <td className="px-6 py-4">
                                                        <div className="flex flex-col gap-1">
                                                            {usersList.filter(u => u.domain === domain && u.status === 'Online').map(u => (
                                                                <span key={u.id} className="text-xs text-slate-600 bg-slate-100 px-2 py-1 rounded inline-block w-fit">
                                                                    {u.username} <span className="text-slate-400">({u.custom_id || u.id})</span>
                                                                </span>
                                                            ))}
                                                            {usersList.filter(u => u.domain === domain && u.status === 'Online').length === 0 && (
                                                                <span className="text-slate-400 italic text-xs">No active users</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td className="px-6 py-4"></td>
                                                    <td className="px-6 py-4"></td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                        // Live Monitoring View
                    ) : currentView === 'monitoring' ? (
                        <LiveMonitoringPanel
                            liveMonitoringSummary={liveMonitoringSummary}
                            liveUserActivity={liveUserActivity}
                            selectedLiveUser={selectedLiveUser}
                            setSelectedLiveUser={setSelectedLiveUser}
                            targetUsername={pendingLiveMonitoringUsername}
                            onTargetHandled={() => setPendingLiveMonitoringUsername('')}
                        />
                        // Logs View
                    ) : currentView === 'logs' ? (
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button
                                            onClick={() => {
                                                if (selectedAuditProfile) {
                                                    handleCloseAuditProfile();
                                                    return;
                                                }
                                                setCurrentView('dashboard');
                                            }}
                                            className="p-1 hover:bg-slate-200 rounded-full transition-colors"
                                        >
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        {selectedAuditProfile ? 'User Activity Profile' : 'System Audit Logs'}
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1">
                                        {selectedAuditProfile
                                            ? `Complete activity history for ${selectedAuditProfile.username}`
                                            : 'Viewing all system activities and audit logs'}
                                    </p>
                                </div>
                                {!selectedAuditProfile && (
                                    <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                                        <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                                            DATE
                                            <input
                                                type="date"
                                                value={logsDateFilter}
                                                onChange={(e) => setLogsDateFilter(e.target.value)}
                                                className="h-10 w-40 px-3 border border-slate-200 rounded-lg text-sm font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-orange-500"
                                            />
                                        </label>
                                        {logsDateFilter && (
                                            <button
                                                type="button"
                                                onClick={() => setLogsDateFilter("")}
                                                className="h-10 px-3 border border-slate-200 rounded-lg text-xs text-slate-500 hover:bg-slate-50 font-bold uppercase tracking-wider"
                                            >
                                                Clear
                                            </button>
                                        )}
                                        <span className="px-3 py-1 bg-slate-100 text-slate-600 rounded-full text-xs font-bold ml-2 whitespace-nowrap">
                                            {filteredLogsData.length} Total Logs
                                        </span>
                                    </div>
                                )}
                            </div>
                            {selectedAuditProfile ? (
                                <UserAuditProfile
                                    profile={selectedAuditProfile}
                                    logs={logsData}
                                    onBack={handleCloseAuditProfile}
                                />
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left border-collapse">
                                        <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                            <tr>
                                                <th className="px-6 py-4">ID</th>
                                                <th className="px-6 py-4">Date</th>
                                                <th className="px-6 py-4">Login Time</th>
                                                <th className="px-6 py-4">Logout Time</th>
                                                <th className="px-6 py-4">Username</th>
                                                <th className="px-6 py-4">Designation</th>
                                                <th className="px-6 py-4">Email</th>
                                                <th className="px-6 py-4">Domain</th>
                                                <th className="px-6 py-4">Role Type</th>
                                                <th className="px-6 py-4">Status</th>
                                                <th className="px-6 py-4">Action</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                        {filteredLogsData.length === 0 ? (
                                                <tr>
                                                    <td colSpan="11" className="p-12 text-center text-slate-400 italic">
                                                        No audit logs found.
                                                    </td>
                                                </tr>
                                            ) : (
                                                paginatedLogsData.map((log) => (
                                                    <LogStartRow
                                                        key={log.id}
                                                        {...log}
                                                        onSelectUser={() => handleOpenAuditProfile(log)}
                                                        onSelectStatus={() => handleOpenLiveMonitoringProfile(log)}
                                                    />
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                    <PaginationControls
                                        currentPage={normalizedLogsPage}
                                        totalItems={filteredLogsData.length}
                                        pageSize={LOGS_PAGE_SIZE}
                                        onPageChange={setLogsPage}
                                    />
                                </div>
                            )}
                        </div>

                    ) : currentView === 'create-user' ? (
                        <CreateUserForm
                            onViewList={() => { setEditingData(null); handleSidebarNav('Users'); }}
                            initialData={editingData}
                        />
                    ) : currentView === 'assign-task' ? (
                        <div className="max-w-3xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
                            <div className="flex items-center justify-between mb-6">
                                <div>
                                    <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                                        <TaskIcon size={24} className="text-orange-600" /> Assign New Task
                                    </h2>
                                    <p className="text-slate-500 mt-1">Fill in the details to assign a task to a user.</p>
                                </div>
                                <button
                                    onClick={() => { setCurrentView('assigned-tasks'); navigate('/admin/assigned-tasks'); }}
                                    className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-50 shadow-sm flex items-center gap-2"
                                >
                                    <TaskIcon size={16} /> View Assigned Tasks
                                </button>
                            </div>

                            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8">
                                <form onSubmit={handleCreateTask} className="space-y-6">
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <div className="md:col-span-2">
                                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                                Task Title <span className="text-red-500">*</span>
                                            </label>
                                            <input
                                                type="text"
                                                required
                                                value={newTask.title}
                                                onChange={(e) => setNewTask((prev) => ({ ...prev, title: e.target.value }))}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                                placeholder="e.g. Build Login Page"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                                User ID <span className="text-red-500">*</span>
                                            </label>
                                            <select
                                                required
                                                value={newTask.userId}
                                                onChange={(e) => {
                                                    const selected = taskUsers.find(u => u.username === e.target.value);
                                                    setNewTask(prev => ({
                                                        ...prev,
                                                        userId: selected ? selected.username : e.target.value,
                                                        assignedTo: selected ? selected.username : prev.assignedTo,
                                                        domain: selected ? (selected.domain || selected.Domain || "") : prev.domain,
                                                        internEmail: selected ? (selected.email || "") : prev.internEmail,
                                                    }));
                                                }}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                            >
                                                <option value="">Select User ID</option>
                                                {taskUsers.map((u) => (
                                                    <option key={u.id} value={u.username}>{u.custom_id || u.id} — {u.username}</option>
                                                ))}
                                            </select>
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                                Assign To <span className="text-red-500">*</span>
                                            </label>
                                            <select
                                                required
                                                value={newTask.assignedTo}
                                                onChange={(e) => {
                                                    const selected = taskUsers.find(u => u.username === e.target.value);
                                                    setNewTask(prev => ({
                                                        ...prev,
                                                        assignedTo: e.target.value,
                                                        userId: selected ? selected.username : prev.userId,
                                                        domain: selected ? (selected.domain || selected.Domain || "") : prev.domain,
                                                        internEmail: selected ? (selected.email || "") : prev.internEmail,
                                                    }));
                                                }}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                            >
                                                <option value="">Select User</option>
                                                {taskUsers.map((u) => (
                                                    <option key={u.id} value={u.username}>{u.username}</option>
                                                ))}
                                            </select>
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">Intern Email</label>
                                            <input
                                                type="email"
                                                readOnly
                                                value={newTask.internEmail}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-500 cursor-not-allowed"
                                                placeholder="Auto-filled from user"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">Domain</label>
                                            <input
                                                type="text"
                                                readOnly
                                                value={newTask.domain}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-500 cursor-not-allowed"
                                                placeholder="Auto-filled from user"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                                Deadline <span className="text-red-500">*</span>
                                            </label>
                                            <input
                                                type="date"
                                                required
                                                value={newTask.deadline}
                                                onChange={(e) => setNewTask((prev) => ({ ...prev, deadline: e.target.value }))}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                            />
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                                Priority <span className="text-red-500">*</span>
                                            </label>
                                            <select
                                                required
                                                value={newTask.priority}
                                                onChange={(e) => setNewTask((prev) => ({ ...prev, priority: e.target.value }))}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                            >
                                                <option value="Low">Low</option>
                                                <option value="Medium">Medium</option>
                                                <option value="High">High</option>
                                                <option value="Urgent">Urgent</option>
                                            </select>
                                        </div>

                                        <div className="md:col-span-2">
                                            <label className="block text-sm font-medium text-slate-700 mb-1">Task Description</label>
                                            <textarea
                                                rows={4}
                                                value={newTask.description}
                                                onChange={(e) => setNewTask((prev) => ({ ...prev, description: e.target.value }))}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50 resize-y"
                                                placeholder="Describe the task in detail..."
                                            />
                                        </div>
                                    </div>

                                    <div className="flex gap-4 pt-2">
                                        <button type="submit" className="px-6 py-2.5 bg-orange-500 text-white font-semibold rounded-lg hover:bg-orange-600 transition-colors shadow-lg shadow-orange-200 flex items-center gap-2">
                                            <TaskIcon size={16} /> Assign Task
                                        </button>
                                        <button type="button" onClick={() => { setCurrentView('assigned-tasks'); navigate('/admin/assigned-tasks'); }} className="px-6 py-2.5 bg-white border border-slate-200 text-slate-700 font-semibold rounded-lg hover:bg-slate-50 transition-colors">
                                            View Assigned Tasks
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    ) : currentView === 'assigned-tasks' ? (
                        <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
                            <div className="flex items-center justify-between mb-6">
                                <div>
                                    <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                                        <TaskIcon size={24} className="text-orange-600" /> Assigned Tasks
                                    </h2>
                                    <p className="text-slate-500 mt-1">All tasks assigned to users.</p>
                                </div>
                                <button
                                    onClick={() => { setCurrentView('assign-task'); navigate('/admin/assign-task'); }}
                                    className="px-4 py-2 bg-orange-500 text-white rounded-lg hover:bg-orange-600 transition-colors flex items-center gap-2 shadow-sm font-semibold text-sm"
                                >
                                    <TaskIcon size={16} /> Assign New Task
                                </button>
                            </div>

                            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left border-collapse">
                                        <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                            <tr>
                                                <th className="px-6 py-4">Title</th>
                                                <th className="px-6 py-4">Assigned To</th>
                                                <th className="px-6 py-4">Email</th>
                                                <th className="px-6 py-4">Domain</th>
                                                <th className="px-6 py-4 whitespace-nowrap">Assigned By</th>
                                                <th className="px-6 py-4 whitespace-nowrap">Assigned On</th>
                                                <th className="px-6 py-4">Priority</th>
                                                <th className="px-6 py-4">Deadline</th>
                                                <th className="px-6 py-4">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {tasks.length === 0 ? (
                                                <tr>
                                                    <td colSpan="9" className="p-12 text-center text-slate-400 italic">No assigned tasks found.</td>
                                                </tr>
                                            ) : (
                                                tasks.map((task, idx) => (
                                                    <tr key={task.id || idx} className="hover:bg-slate-50 transition-colors">
                                                        <td className="px-6 py-4 font-semibold text-slate-800">{task.title}</td>
                                                    <td className="px-6 py-4 text-slate-700">{task.assigned_to || task.assignedTo}</td>
                                                    <td className="px-6 py-4 text-slate-500 text-xs">{task.intern_email || task.internEmail || task.email || "—"}</td>
                                                        <td className="px-6 py-4"><span className="text-slate-600 text-xs font-medium bg-slate-50 px-2 py-1 rounded border border-slate-100 whitespace-nowrap">{task.domain || "—"}</span></td>
                                                    <td className="px-6 py-4 text-slate-700">{task.assigned_by || task.assignedBy || "—"}</td>
                                                    <td className="px-6 py-4 text-slate-600 text-sm whitespace-nowrap">{task.created_at || task.assigned_at || task.createdAt ? formatIndianDateTime(task.created_at || task.assigned_at || task.createdAt) : "—"}</td>
                                                        <td className="px-6 py-4"><span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${task.priority === "Urgent" ? "bg-red-100 text-red-700 border-red-200" : task.priority === "High" ? "bg-orange-100 text-orange-700 border-orange-200" : task.priority === "Medium" ? "bg-yellow-100 text-yellow-700 border-yellow-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>{task.priority}</span></td>
                                                        <td className="px-6 py-4 text-slate-600 text-sm">{task.deadline ? task.deadline.split("T")[0] : "—"}</td>
                                                        <td className="px-6 py-4">
                                                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap ${task.status === "Completed" ? "bg-green-50 text-green-700 border-green-100" : task.status === "In Progress" ? "bg-blue-50 text-blue-700 border-blue-100" : "bg-yellow-50 text-yellow-700 border-yellow-100"}`}>
                                                                <span className={`w-1.5 h-1.5 rounded-full ${task.status === "Completed" ? "bg-green-500" : task.status === "In Progress" ? "bg-blue-500" : "bg-yellow-500"}`}></span>
                                                                {task.status || "Pending"}
                                                            </span>
                                                        </td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    ) : currentView === 'create-user' ? (
                        <CreateUserForm
                            onViewList={() => { setEditingData(null); handleSidebarNav('Users'); }}
                            initialData={editingData}
                        />
                    ) : (
                        // Reports View (Daily/Weekly)
                        <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={() => navigate('/admin')} className="p-1 hover:bg-slate-200 rounded-full transition-colors">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        {currentView === 'daily-reports' ? 'Daily Reports' : 'Weekly Reports'}
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1">Viewing reports submitted by Super Admin</p>
                                </div>
                                <div className="flex gap-2">
                                    <span className="px-3 py-1 bg-orange-100 text-orange-600 rounded-full text-xs font-bold">
                                        {reportsData.length} Reports
                                    </span>
                                </div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                        <tr>
                                            <th className="px-6 py-4">ID</th>
                                            <th className="px-6 py-4">Title / Project</th>
                                            <th className="px-6 py-4">Designation</th>
                                            <th className="px-6 py-4">Submitted By</th>
                                            <th className="px-6 py-4">{currentView === 'weekly-reports' ? 'Week' : 'Date'}</th>
                                            <th className="px-6 py-4">Day</th>
                                            <th className="px-6 py-4">Status</th>
                                            <th className="px-6 py-4 text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {reportsData.length === 0 ? (
                                            <tr>
                                                <td colSpan="8" className="p-12 text-center text-slate-400">
                                                    No reports found for this category.
                                                </td>
                                            </tr>
                                        ) : (
                                            reportsData.map((report) => (
                                                <tr key={report.id} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-6 py-4 font-medium text-slate-400 font-mono text-[10px]">
                                                        #{report.id}
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <p className="font-bold text-slate-800">{report.title || report.projectName}</p>
                                                    </td>
                                                    <td className="px-6 py-4 text-slate-600">
                                                        {report.designation || 'N/A'}
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <p className="text-slate-700 font-medium">{report.createdBy || report.name}</p>
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <div className="text-slate-600">{currentView === 'weekly-reports' ? getWeekOfMonth(report.date) : (report.date ? (report.date.includes('-') && report.date.split('-').length === 3 ? report.date.split('-').reverse().join('/') : report.date) : 'N/A')}</div>
                                                    </td>
                                                    <td className="px-6 py-4 text-slate-400 italic">
                                                        {report.day}
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <span className={`px-2 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${report.status === 'Completed' ? 'bg-green-100 text-green-700' :
                                                            report.status === 'Pending' ? 'bg-yellow-100 text-yellow-700' : 'bg-slate-100 text-slate-600'
                                                            }`}>
                                                            {report.status}
                                                        </span>
                                                    </td>
                                                    <td className="px-6 py-4 text-right">
                                                        <button
                                                            onClick={() => setSelectedReport(report)}
                                                            className="text-orange-500 hover:text-orange-700 font-bold text-xs"
                                                        >
                                                            VIEW DETAILS
                                                        </button>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    {selectedReport && (
                        <WeeklyReportDetailsModal 
                            report={selectedReport} 
                            onClose={() => setSelectedReport(null)} 
                        />
                    )}

                </main>
            </div >
        </div >
    );
};

// Active Components in sidebar 
const SidebarItem = ({ icon, label, active, activeBgColor, onClick, hasSubmenu, isOpen, children }) => {
    const baseClasses = "flex items-center justify-between px-4 py-3 rounded-lg transition-all duration-200 cursor-pointer font-medium group";
    const activeClasses = active
        ? "bg-orange-500 text-white shadow-md shadow-orange-200"
        : activeBgColor || "text-slate-600 hover:bg-orange-50 hover:text-orange-600";

    return (
        <div>
            <div className={`${baseClasses} ${activeClasses} mb-1`} onClick={onClick}>
                <div className="flex items-center gap-3">
                    <span className={active ? "text-white" : "text-slate-500 group-hover:text-orange-600 transition-colors"}>{icon}</span>
                    <span className="text-sm">{label}</span>
                </div>
                {hasSubmenu && (
                    <ChevronDownIcon size={14} className={`transition-transform ${isOpen ? "rotate-180" : ""} ${active ? 'text-white' : 'text-slate-400'}`} />
                )}
            </div>
            {isOpen && children}
        </div>
    );
};

//
const MentorItem = ({ name, activity, avatarSeed }) => (
    <div className="flex items-center gap-3 p-3 bg-white rounded-xl border border-slate-100 shadow-sm">
        <div className="w-10 h-10 rounded-full bg-slate-100 overflow-hidden">
            <img src={`https://api.dicebear.com/7.x/avataaars/svg?seed=${avatarSeed}`} alt={name} />
        </div>
        <div className="flex-1">
            <h4 className="font-bold text-sm text-slate-800">{name}</h4>
            <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Activity</span>
                <span className="w-1 h-1 rounded-full bg-slate-300"></span>
                <span>{activity}</span>
            </div>
        </div>
    </div>
);

// Report Folder Component
const ReportFolder = ({ title, count, color = "text-orange-500" }) => (
    <div className="bg-slate-50 border border-slate-200 rounded-2xl p-5 flex flex-col gap-4 relative overflow-hidden">
        <div className="flex items-center gap-3">
            <div className={`p-3 bg-white rounded-xl shadow-sm border border-slate-100 ${color}`}>
                <FolderIcon size={24} fill="currentColor" className="opacity-90" />
            </div>
            <h4 className="font-bold text-lg text-slate-800">{title}</h4>
        </div>
        <div className="mt-2 bg-white border border-slate-200 rounded-lg py-2 px-3 self-start flex items-center gap-2 shadow-sm">
            <div className="w-5 h-5 bg-blue-500 rounded flex items-center justify-center text-white text-xs">
                <ChevronDownIcon size={14} />
            </div>
            <span className="text-sm font-semibold text-slate-700">{count}</span>
        </div>
    </div>
);

// Log Row Component(used in Recent Log Activity table)
const LogStartRow = ({ id, timestamp, login_time, logout_time, username, designation, email, domain, role, action, user_status, onSelectUser, onSelectStatus, idle_time }) => {
    const hasLoginTime = login_time && login_time !== 'NULL' && String(login_time).trim();
    const hasLogoutTime = logout_time && logout_time !== 'NULL' && String(logout_time).trim();
    const actionText = String(action || '').trim().toLowerCase();
    const isLoginAction =
        actionText.includes('login') ||
        actionText.includes('log in') ||
        actionText.includes('logged in');
    const isLogoutAction =
        actionText.includes('logout') ||
        actionText.includes('log out') ||
        actionText.includes('logged out') ||
        actionText.includes('session completed') ||
        actionText.includes('session end');
    const isOpenLoginRow = hasLoginTime && !hasLogoutTime && (isLoginAction || !actionText);
    const status = user_status === 'Deactivated'
        ? 'Deactivated'
        : user_status === 'Online' || isOpenLoginRow
            ? 'Online'
            : 'Offline';
    const displayAction = hasLogoutTime || isLogoutAction
        ? 'logout'
        : isOpenLoginRow || isLoginAction
            ? 'login'
            : (action || 'activity');
    const displayLoginTime = hasLoginTime ? formatIndianTime(login_time) : null;
    const displayLogoutTime = hasLogoutTime ? formatIndianTime(logout_time) : null;
    const displayDate = formatIndianDate(login_time || logout_time || timestamp);

    return (
      <tr className="bg-white hover:bg-slate-50 transition-colors border-b border-slate-100 last:border-0 group">
        <td className="px-6 py-4 font-mono text-xs text-slate-400 group-hover:text-slate-600 transition-colors">#{id}</td>
        <td className="px-6 py-4 text-sm text-slate-600">{displayDate}</td>
        <td className="px-6 py-4">
            {displayLoginTime ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-green-50 text-green-700 text-xs font-bold border border-green-100 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>
                    {displayLoginTime}
                </span>
            ) : (
                <span className="text-slate-300 text-xs">-</span>
            )}
        </td>
        <td className="px-6 py-4">
            {displayLogoutTime ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-red-50 text-red-700 text-xs font-bold border border-red-100 whitespace-nowrap">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                    {displayLogoutTime}
                </span>
            ) : (
                <span className="text-slate-300 text-xs">-</span>
            )}
        </td>
        <td className="px-6 py-4">
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={onSelectUser}
                    disabled={!onSelectUser}
                    className={`font-bold text-xs whitespace-nowrap transition-colors ${
                        onSelectUser ? 'text-slate-800 hover:text-orange-600 hover:underline cursor-pointer' : 'text-slate-800 cursor-default'
                    }`}
                >
                    {username || 'N/A'}
                </button>
            </div>
        </td>
        <td className="px-6 py-4 text-slate-600 text-xs font-medium">{designation || 'N/A'}</td>
        <td className="px-6 py-4 text-slate-500 text-xs">{email || 'system@isms.com'}</td>
        <td className="px-6 py-4">
             <span className="text-slate-600 text-xs font-medium bg-slate-50 px-2 py-1 rounded border border-slate-100 whitespace-nowrap">{domain}</span>
        </td>
        <td className="px-6 py-4">
            <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
                role === 'Admin' ? 'bg-blue-50 text-blue-700 border-blue-100' : 
                role === 'Mentor' ? 'bg-orange-50 text-orange-700 border-orange-100' : 
                'bg-slate-50 text-slate-600 border-slate-100'
            }`}>
                {role}
            </span>
        </td>
        <td className="px-6 py-4">
            <button
                type="button"
                onClick={onSelectStatus}
                disabled={!onSelectStatus}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap transition-colors ${
                status === 'Online' ? 'bg-green-50 text-green-700 border-green-100' :
                'bg-red-50 text-red-700 border-red-100'
            } ${onSelectStatus ? 'hover:ring-2 hover:ring-orange-100 cursor-pointer' : 'cursor-default'}`}
            >
                <span className={`w-1.5 h-1.5 rounded-full ${
                    status === 'Online' ? 'bg-green-500' :
                    'bg-red-500'
                }`}></span>
                {status}
            </button>
        </td>
        <td className="px-6 py-4">
             <span className="text-slate-700 text-xs font-semibold bg-slate-100 px-2 py-1 rounded border border-slate-200 whitespace-nowrap">
                {displayAction}
            </span>
        </td>
      </tr>
    );
};

const UserAuditProfile = ({ profile, logs, onBack }) => {
    const [timelinePage, setTimelinePage] = useState(1);
    const [auditDateFilter, setAuditDateFilter] = useState("");
    const internId = profile.custom_id || profile.userId || '—';
    const userLogs = (logs || [])
        .filter((log) =>
            log.username?.trim().toLowerCase() === profile.username?.trim().toLowerCase()
        )
        .sort((a, b) => getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a)));
    const filteredHistoryLogs = auditDateFilter
        ? userLogs.filter((log) => getDateInputValue(getLogPrimaryDateValue(log)) === auditDateFilter)
        : userLogs;
    const resolvedInternId =
        profile.custom_id ||
        profile.userId ||
        userLogs.find((log) => log.custom_id)?.custom_id ||
        internId;
    const selectedDateLabel = auditDateFilter
        ? (filteredHistoryLogs[0] ? getLogDateKey(filteredHistoryLogs[0]) : auditDateFilter)
        : "All dates";
    const availableDateKeys = Array.from(
        new Set(
            userLogs
                .map((log) => getLogDateKey(log))
                .filter((value) => value && value !== 'N/A')
        )
    ).sort((a, b) => {
        const aLog = userLogs.find((log) => getLogDateKey(log) === a);
        const bLog = userLogs.find((log) => getLogDateKey(log) === b);
        return getIndianDateTimeMs(getLogPrimaryDateValue(bLog)) - getIndianDateTimeMs(getLogPrimaryDateValue(aLog));
    });
    const effectiveDateKey = availableDateKeys.includes(profile.dateKey)
        ? profile.dateKey
        : (availableDateKeys[0] || profile.dateKey);
    const effectiveDateLabel = effectiveDateKey || profile.dateLabel || 'N/A';
    const dailyLogs = userLogs
        .filter((log) => getLogDateKey(log) === effectiveDateKey);

    const uniqueDailyLogs = Array.from(
        dailyLogs.reduce((map, log) => {
            const sessionKey = [
                String(log.username || '').trim().toLowerCase(),
                log.login_time || '',
                log.logout_time || '',
                getLogDateKey(log) || '',
            ].join('__');

            const existing = map.get(sessionKey);
            if (!existing) {
                map.set(sessionKey, log);
                return map;
            }

            map.set(sessionKey, {
                ...existing,
                idle_time: Math.max(Number(existing.idle_time) || 0, Number(log.idle_time) || 0),
                logout_time: existing.logout_time || log.logout_time,
                timestamp: existing.timestamp || log.timestamp,
            });
            return map;
        }, new Map()).values()
    );

    const loginCandidates = filteredHistoryLogs
        .map((log) => log.login_time)
        .filter((value) => value && value !== 'NULL');
    const logoutCandidates = filteredHistoryLogs
        .map((log) => log.logout_time || ((log.action || '').toLowerCase().includes('logout') ? (log.timestamp || log.login_time) : null))
        .filter((value) => value && value !== 'NULL');
    const totalIdleSeconds = filteredHistoryLogs.reduce((sum, log) => sum + (Number(log.idle_time) || 0), 0);

    const firstLogin = loginCandidates.length
        ? loginCandidates.sort((a, b) => getIndianDateTimeMs(a) - getIndianDateTimeMs(b))[0]
        : null;
    const lastLogout = logoutCandidates.length
        ? logoutCandidates.sort((a, b) => getIndianDateTimeMs(b) - getIndianDateTimeMs(a))[0]
        : null;

    const timelineTotalPages = Math.max(1, Math.ceil(filteredHistoryLogs.length / LOGS_PAGE_SIZE));
    const normalizedTimelinePage = Math.min(timelinePage, timelineTotalPages);
    const paginatedHistoryLogs = filteredHistoryLogs.slice(
        (normalizedTimelinePage - 1) * LOGS_PAGE_SIZE,
        normalizedTimelinePage * LOGS_PAGE_SIZE
    );

    useEffect(() => {
        setTimelinePage(1);
    }, [profile.username, auditDateFilter, logs?.length]);

    useEffect(() => {
        setAuditDateFilter("");
    }, [profile.username]);

    return (
        <div className="p-6 space-y-6">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                    <h3 className="text-2xl font-bold text-slate-800">{profile.username}</h3>
                    <p className="text-sm text-slate-500">{profile.email}</p>
                    <p className="text-sm text-slate-500 mt-1">{profile.domain} • {profile.designation}</p>
                    <p className="text-sm text-slate-500">Intern ID: {resolvedInternId}</p>
                </div>
                <button
                    type="button"
                    onClick={onBack}
                    className="px-4 py-2 border border-slate-200 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-50"
                >
                    Back To Logs
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-5 gap-4">
                <AuditSummaryCard title="Intern ID" value={resolvedInternId} tone="slate" />
                <AuditSummaryCard title="History" value={selectedDateLabel} tone="slate" />
                <AuditSummaryCard title="First Login" value={firstLogin ? formatIndianDateTime(firstLogin) : '—'} tone="green" />
                <AuditSummaryCard title="Last Logout" value={lastLogout ? formatIndianDateTime(lastLogout) : '—'} tone="red" />
                <AuditSummaryCard title="Total Idle Time" value={formatIdleTime(totalIdleSeconds)} tone="amber" />
            </div>

            <div className="bg-slate-50 rounded-2xl border border-slate-200 overflow-hidden">
                <div className="px-6 py-4 border-b border-slate-200 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div>
                        <h4 className="font-bold text-slate-800">Activity Timeline</h4>
                        <p className="text-xs text-slate-500 mt-1">Filter this user's audit history by date.</p>
                    </div>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                        <input
                            type="date"
                            value={auditDateFilter}
                            onChange={(event) => setAuditDateFilter(event.target.value)}
                            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none transition focus:border-blue-400 focus:ring-2 focus:ring-blue-100"
                        />
                        {auditDateFilter && (
                            <button
                                type="button"
                                onClick={() => setAuditDateFilter("")}
                                className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-semibold text-slate-600 transition hover:bg-slate-50"
                            >
                                Clear date
                            </button>
                        )}
                        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide sm:ml-2">
                            {filteredHistoryLogs.length} Records
                        </span>
                    </div>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left border-collapse">
                        <thead className="bg-white text-slate-500 uppercase text-xs font-semibold">
                            <tr>
                                <th className="px-6 py-4">Log ID</th>
                                <th className="px-6 py-4">Date</th>
                                <th className="px-6 py-4">Login Time</th>
                                <th className="px-6 py-4">Logout Time</th>
                                <th className="px-6 py-4">Action</th>
                                <th className="px-6 py-4">Idle Time</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 bg-white">
                            {filteredHistoryLogs.length === 0 ? (
                                <tr>
                                    <td colSpan="6" className="px-6 py-12 text-center text-slate-400 italic">
                                        {auditDateFilter ? "No activity history found for this date." : "No activity history found for this user."}
                                    </td>
                                </tr>
                            ) : (
                                paginatedHistoryLogs.map((log) => (
                                    <tr key={log.id} className="hover:bg-slate-50 transition-colors">
                                        <td className="px-6 py-4 font-mono text-xs text-slate-400">#{log.id}</td>
                                        <td className="px-6 py-4 text-xs font-semibold text-slate-600">
                                            {getLogDateKey(log) || 'â€”'}
                                        </td>
                                        <td className="px-6 py-4 text-xs font-semibold text-green-700">
                                            {log.login_time ? formatIndianDateTime(log.login_time) : '—'}
                                        </td>
                                        <td className="px-6 py-4 text-xs font-semibold text-red-700">
                                            {log.logout_time ? formatIndianDateTime(log.logout_time) : '—'}
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className="text-slate-700 text-xs font-semibold bg-slate-100 px-2 py-1 rounded border border-slate-200 whitespace-nowrap">
                                                {log.action || '—'}
                                            </span>
                                        </td>
                                        <td className="px-6 py-4">
                                            <span className="text-slate-700 text-xs font-semibold bg-amber-50 px-2 py-1 rounded border border-amber-100 whitespace-nowrap">
                                                {formatIdleTime(log.idle_time)}
                                            </span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
                <PaginationControls
                    currentPage={normalizedTimelinePage}
                    totalItems={filteredHistoryLogs.length}
                    pageSize={LOGS_PAGE_SIZE}
                    onPageChange={setTimelinePage}
                />
            </div>
        </div>
    );
};

const PaginationControls = ({ currentPage, totalItems, pageSize, onPageChange }) => {
    if (totalItems <= pageSize) return null;

    const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
    const startItem = (currentPage - 1) * pageSize + 1;
    const endItem = Math.min(currentPage * pageSize, totalItems);
    const goToPage = (page) => onPageChange(Math.min(Math.max(page, 1), totalPages));

    return (
        <div className="px-6 py-4 border-t border-slate-100 bg-white flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-xs font-semibold text-slate-500">
                Showing {startItem}-{endItem} of {totalItems}
            </p>
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    onClick={() => goToPage(currentPage - 1)}
                    disabled={currentPage === 1}
                    className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                >
                    Previous
                </button>
                <span className="px-3 py-1.5 rounded-lg bg-slate-100 text-xs font-bold text-slate-700">
                    Page {currentPage} of {totalPages}
                </span>
                <button
                    type="button"
                    onClick={() => goToPage(currentPage + 1)}
                    disabled={currentPage === totalPages}
                    className="px-3 py-1.5 border border-slate-200 rounded-lg text-xs font-semibold text-slate-600 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-slate-50"
                >
                    Next
                </button>
            </div>
        </div>
    );
};

const AuditSummaryCard = ({ title, value, tone }) => {
    const toneClass =
        tone === 'green'
            ? 'bg-green-50 border-green-100 text-green-700'
            : tone === 'red'
                ? 'bg-red-50 border-red-100 text-red-700'
                : tone === 'amber'
                    ? 'bg-amber-50 border-amber-100 text-amber-700'
                    : 'bg-slate-50 border-slate-200 text-slate-700';

    return (
        <div className={`rounded-2xl border p-4 ${toneClass}`}>
            <p className="text-xs font-bold uppercase tracking-wide opacity-80">{title}</p>
            <p className="mt-2 text-sm font-bold break-words">{value}</p>
        </div>
    );
};

// --- Icons (Inline SVGs) ---
const HomeIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
);
const UsersIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
);
const GlobeIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><circle cx="12" cy="12" r="10"></circle><line x1="2" y1="12" x2="22" y2="12"></line><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>
);
const FileTextIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
);
const MonitorIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
);
const UserCheckIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><polyline points="17 11 19 13 23 9"></polyline></svg>
);
const ShieldIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
);
const LogOutIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
);
const SearchIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
);
const MenuIcon = ({ size = 24, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>
);
const ClockIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
);
const HelpCircleIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><circle cx="12" cy="12" r="10"></circle><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path><line x1="12" y1="17" x2="12.01" y2="17"></line></svg>
);
const FolderIcon = ({ size = 20, className = "", fill = "none" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
);
const ChevronDownIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><polyline points="6 9 12 15 18 9"></polyline></svg>
);

const UserPlusIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="8.5" cy="7" r="4"></circle><line x1="20" y1="8" x2="20" y2="14"></line><line x1="17" y1="11" x2="23" y2="11"></line></svg>
);
const ActivityIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
);
const TaskIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path><rect x="9" y="3" width="6" height="4" rx="2"></rect><path d="M9 14l2 2 4-4"></path></svg>
);

//User Form (For Creating New User)
const CreateUserForm = ({ onViewList, initialData }) => {
    const [formData, setFormData] = useState({
        fullName: "",
        email: "",
        password: "",
        userId: "",
        role: "",
        domain: "",
        designation: "",
    });
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [showPassword, setShowPassword] = useState(false);

    useEffect(() => {
        if (initialData) {
            setFormData({
                fullName: initialData.username || "",
                email: initialData.email || `${initialData.username.replace(" ", ".").toLowerCase()}@isms.com`,
                password: "",
                userId: initialData.custom_id || "",
                role: initialData.role || "",
                domain: initialData.domain || "",
                designation: initialData.designation || "",
            });
        } else {
            setFormData({
                fullName: "",
                email: "",
                password: "",
                userId: "",
                role: "",
                domain: "",
                designation: "",
            });
        }
    }, [initialData]);

    const handleChange = (e) => {
        const { name, value } = e.target;
        setFormData((prev) => ({
            ...prev,
            [name]: value,
        }));
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        setIsSubmitting(true);

        try {
            const response = await fetch(`${API_BASE_URL}/api/users${initialData ? `/${initialData.id}` : ''}`, {
                method: initialData ? "PUT" : "POST",
                headers: {
                    "Content-Type": "application/json",
                },
                credentials: "include",
                body: JSON.stringify({
                    ...formData,
                    Domain: formData.domain,
                }),
            });

            if (response.ok) {
                alert(`User ${initialData ? 'updated' : 'created'} successfully!`);
                onViewList();
            } else {
                const errorData = await response.json();
                alert(`Error: ${errorData.error || `Failed to ${initialData ? 'update' : 'create'} user`}`);
            }
        } catch (error) {
            console.error(`Error ${initialData ? 'updating' : 'creating'} user:`, error);
            onViewList();
            alert("Failed to connect to the server. Please try again later.");
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="max-w-4xl mx-auto">
            <div className="flex items-center justify-between mb-6">
                <div>
                    <h2 className="text-2xl font-bold text-slate-800">{initialData ? "Edit User" : "Create New User"}</h2>
                    <p className="text-slate-500">{initialData ? "Update user details." : "Add a new user to the system."}</p>
                </div>
                <button
                    onClick={onViewList}
                    className="text-orange-600 hover:text-orange-700 font-medium flex items-center gap-2"
                >
                    <UsersIcon size={18} /> View All Users
                </button>
            </div>

            <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-8">
                <form className="space-y-6" onSubmit={handleSubmit}>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                Full Name
                            </label>
                            <input
                                type="text"
                                name="fullName"
                                value={formData.fullName}
                                onChange={handleChange}
                                required
                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                placeholder="e.g. Jane Doe"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                Email Address
                            </label>
                            <input
                                type="email"
                                name="email"
                                value={formData.email}
                                onChange={handleChange}
                                required
                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                placeholder="e.g. jane@company.com"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                ID
                            </label>
                            <input
                                type="text"
                                name="userId"
                                value={formData.userId}
                                onChange={handleChange}
                                required
                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                placeholder="e.g. NN/IN/XX/XXXX"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                Employement Type
                            </label>
                            <select
                                name="designation"
                                value={formData.designation}
                                onChange={handleChange}
                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                            >
                                <option value="">Select Designation</option>
                                <option>Intern</option>
                                <option>Trainee</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                Domain
                            </label>
                            <input
                                type="text"
                                name="domain"
                                value={formData.domain}
                                onChange={handleChange}
                                required
                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                placeholder="e.g. Marketing"
                            />
                        </div>
                        <div>
                            <label className="block text-sm font-medium text-slate-700 mb-1">
                                Password {initialData && "(Leave blank to keep current)"}
                            </label>
                        <div className="relative">
                            <input
                                type={showPassword ? "text" : "password"}
                                name="password"
                                value={formData.password}
                                onChange={handleChange}
                                required={!initialData}
                                className="w-full px-4 py-2 pr-10 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                placeholder="••••••••"
                            />
                            <button
                                type="button"
                                onClick={() => setShowPassword(!showPassword)}
                                className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
                            >
                                {showPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                            </button>
                        </div>
                        </div>
                    </div>

                    <div className="pt-4 flex gap-4">
                        <button
                            type="submit"
                            disabled={isSubmitting}
                            className={`px-6 py-2.5 bg-orange-500 text-white font-medium rounded-lg hover:bg-orange-600 transition-colors shadow-lg shadow-orange-200 ${isSubmitting ? "opacity-70 cursor-not-allowed" : ""}`}
                        >
                            {isSubmitting ? (initialData ? "Updating..." : "Creating...") : (initialData ? "Update User" : "Create User")}
                        </button>
                        <button
                            type="button"
                            onClick={onViewList}
                            className="px-6 py-2.5 bg-white border border-slate-200 text-slate-700 font-medium rounded-lg hover:bg-slate-50 transition-colors"
                        >
                            Cancel
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};

// Weekly Report Details Modal matching requested format
const WeeklyReportDetailsModal = ({ report, onClose }) => {
    if (!report) return null;

    const currentYear = new Date().getFullYear();
    const currentMonth = new Date().toLocaleString('default', { month: 'long' });

    let parsedTasks = null;
    try {
        if (report.reportContent && report.reportContent.startsWith('[')) {
            parsedTasks = JSON.parse(report.reportContent);
        }
    } catch (e) {
        console.error("Failed to parse weekly tasks");
    }

    // Default fallback mapping if not JSON
    const reportDataMappings = parsedTasks || [1, 2, 3, 4, 5, 6].map((dayCode) => ({
         day: dayCode,
         dayName: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][dayCode-1],
         date: 'dd/mm/yy',
         tasks: dayCode === 1 ? report.reportContent : "Task 1: \nTask 2: \nTask 3: "
    }));

    return (
        <div className="fixed inset-0 z-100 flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="bg-white w-full max-w-[210mm] min-h-[297mm] shadow-2xl rounded-xl relative flex flex-col my-8 origin-top scale-95 animate-in zoom-in-95 duration-300">
                
                {/* Header - Non Printable Actions */}
                <div className="flex justify-between items-center p-4 border-b border-slate-100 sticky top-0 bg-white/80 backdrop-blur-md z-20 print:hidden rounded-t-xl">
                    <div className="flex items-center gap-2">
                        <img src={logo} alt="Novanectar Logo" className="h-8" />
                    </div>
                    <div className="flex items-center gap-2">
                        <h4 className="font-bold text-slate-800">Report Preview</h4>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            onClick={() => window.print()}
                            className="flex items-center gap-2 px-4 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all font-semibold shadow-md shadow-blue-200"
                        >
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="6 9 6 2 18 2 18 9"></polyline><path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path><rect x="6" y="14" width="12" height="8"></rect></svg> Print Report
                        </button>
                        <button
                            onClick={onClose}
                            className="p-1.5 bg-slate-100 text-slate-500 rounded-lg hover:bg-slate-200 transition-all font-bold"
                        >
                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg> Back
                        </button>
                    </div>
                </div>

                {/* Paper Container - Specific Image Format */}
                <div className="flex-1 p-[20mm] bg-white print:p-0 text-slate-800 text-sm font-sans mx-auto w-full max-w-[190mm]">
                    
                    {/* Header Image */}
                    <div className="flex justify-center mb-6 mt-4">
                        <img src={logo} alt="Novanectar Logo" className="h-16 object-contain" />
                    </div>

                    <h1 className="text-center text-2xl font-normal mb-8 text-black">
                        Weekly Report Year ({currentYear})
                    </h1>

                    {/* Report Information Grid */}
                    <div className="space-y-4 mb-6">
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Name:</span> <span className="flex-1">{report.name || report.createdBy}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Position:</span> <span className="flex-1">{report.designation}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Project Name:</span> <span className="flex-1">{report.title || report.projectName}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Contact No:</span> <span className="flex-1">{report.mobileNumber || "N/A"}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Mail:</span> <span className="flex-1">{report.email || "N/A"}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Project Name:</span> <span className="flex-1">{report.title || report.projectName}</span></div>
                    </div>

                    {/* Introduction */}
                    <div className="mb-6">
                        <h2 className="font-bold mb-2">Introduction:</h2>
                        <p className="text-justify mb-4">
                            This report provides a comprehensive overview of the activities, performance, and
                            progress for the Week of <span className="font-semibold px-2 border-b border-black">{currentMonth}</span>, {currentYear}. It highlights key achievements,
                            challenges faced, and areas for improvement while analyzing key performance indicators
                            (KPIs) relevant to our operations.
                        </p>
                        <p className="text-justify mb-6">
                            The purpose of this report is to assess our monthly performance against set goals,
                            ensure transparency in operations, and facilitate data-driven decision-making.
                            Additionally, it outlines strategic plans for the upcoming month to enhance efficiency
                            and productivity.
                        </p>
                    </div>

                    {/* Executive Summary Table */}
                    <div className="mb-6">
                        <h2 className="font-bold mb-2">Executive Summary:</h2>
                        <div className="border border-black flex flex-col">
                            <div className="grid grid-cols-2 border-b border-black font-semibold text-[13px]">
                                <div className="p-2 border-r border-black">WEEKS/ DATES</div>
                                <div className="p-2">PROJECTS/TASKS (Time Slot)</div>
                            </div>
                            
                            {reportDataMappings.map((taskItem, index) => {
                                return (
                                    <div key={index} className={`grid grid-cols-2 text-[13px] ${index < 5 ? 'border-b border-black' : ''}`}>
                                        <div className="p-2 border-r border-black text-slate-700 min-w-0">
                                            Day {taskItem.day}, Date: {taskItem.date || 'dd/mm/yy'} ({taskItem.dayName})
                                        </div>
                                        <div className="p-2 whitespace-pre-wrap wrap-break-word min-w-0">
                                            {taskItem.tasks ? (
                                                <div className="italic text-blue-900 font-medium wrap-break-word">{taskItem.tasks}</div>
                                            ) : (
                                                <>
                                                    <div>Task 1:</div>
                                                    <div>Task 2:</div>
                                                    <div>Task 3:</div>
                                                </>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* Future Aims */}
                    <div className="mb-6 mt-8">
                         <h2 className="font-bold mb-2">Future Aims:</h2>
                         <div className="grid grid-cols-2 items-stretch min-h-10 border border-black text-[13px]">
                             <div className="p-2 font-semibold min-w-0">Aim 1:</div>
                             <div className="border-l border-black p-2 whitespace-pre-wrap wrap-break-word   min-w-0 flex items-center">
                                 {report.weeklySummary || ''}
                             </div>
                         </div>
                    </div>

                    {/* Challenges */}
                    <div className="mb-10">
                         <h2 className="font-bold mb-2">Challenges:</h2>
                         <div className="min-h-10 whitespace-pre-wrap wrap-break-word text-[13px]">
                            {report.challenges || ''}
                         </div>
                    </div>

                    {/* Conclusion & Signatures */}
                    <div className="mt-8 mb-4">
                        <h2 className="font-bold mb-20">Conclusion:</h2>
                        
                        <div className="grid grid-cols-3 gap-6 text-[13px]">
                            <div className="text-left font-semibold">Mentore Sign</div>
                            <div className="text-center font-semibold">Department Approved Signature</div>
                            <div className="text-right font-semibold">HR Department Signature</div>
                        </div>
                    </div>
                </div>
            </div>

            {/* Global CSS for Print */}
            <style dangerouslySetInnerHTML={{
                __html: `
                @media print {
                  body * { visibility: hidden; }
                  .print\\:hidden { display: none !important; }
                  .fixed { position: static !important; }
                  .inset-0 { position: static !important; }
                  .bg-white { background: transparent !important; }
                  .shadow-2xl { box-shadow: none !important; }
                  .p-4 { padding: 0 !important; }
                  .bg-slate-900\\/60 { background: transparent !important; }
                  .modal-container, .modal-container * { visibility: visible; }
                  .modal-container { position: absolute; left: 0; top: 0; width: 100%; }
                  @page { margin: 0; size: auto; }
                }
            `}} />
        </div>
    );
};

// Helper function to calculate week of month from date
const getWeekOfMonth = (dateString) => {
  if (!dateString) return 'N/A';
  
  try {
    let date;
    // Handle different date formats
    if (dateString.includes('-') && dateString.split('-').length === 3) {
      // Format: YYYY-MM-DD
      const [year, month, day] = dateString.split('-');
      date = new Date(year, month - 1, day);
    } else {
      date = new Date(dateString);
    }
    
    if (isNaN(date.getTime())) return 'N/A';
    
    const firstDay = new Date(date.getFullYear(), date.getMonth(), 1);
    const weekNumber = Math.ceil((date.getDate() + firstDay.getDay()) / 7);
    
    return `Week ${weekNumber}`;
  } catch (error) {
    console.warn('Failed to calculate week of month:', error);
    return 'N/A';
  }
};

export default Admin;
