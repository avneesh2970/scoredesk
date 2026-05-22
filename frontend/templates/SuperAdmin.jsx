//Super Admin Dashboard 
import React, { useState, useEffect, useRef } from "react";
import { useNavigate, useLocation } from "react-router-dom";
import { API_BASE_URL } from "./config";
import { formatIndianDate, formatIndianDateTime, getIndianDateTimeMs } from "./dateTime";
import logo from "../static/NNlogo.jpeg";

const DEFAULT_CURRENT_USER = { name: "Super Admin", username: "Super Admin", domain: "xyz" };
const DASHBOARD_REFRESH_MS = 30000;
const LOGS_PAGE_SIZE = 10;
const USERS_PAGE_SIZE = 10;
const LIVE_USERS_PAGE_SIZE = 2;
const LIVE_ACTIVITY_PAGE_SIZE = 5;
const LIVE_ACTIVITY_ACTIVE_WINDOW_MS = 2 * 60 * 1000;

function getStoredCurrentUser() {
  try {
    const raw = localStorage.getItem("currentUser");
    if (!raw) return DEFAULT_CURRENT_USER;

    const parsed = JSON.parse(raw);
    if (!parsed) return DEFAULT_CURRENT_USER;
    return {
      ...DEFAULT_CURRENT_USER,
      id: parsed.id || null,
      custom_id: parsed.custom_id || "",
      username: parsed.username || DEFAULT_CURRENT_USER.username,
      name: parsed.username || parsed.name || DEFAULT_CURRENT_USER.name,
      email: parsed.email || "",
      role: parsed.role || "",
      domain: parsed.domain || DEFAULT_CURRENT_USER.domain,
      designation: parsed.designation || "",
    };
  } catch (error) {
    console.warn("Failed to parse currentUser from storage:", error);
    return DEFAULT_CURRENT_USER;
  }
}

function fetchWithSession(url, options = {}) {
  return fetch(url, {
    credentials: "include",
    ...options,
    headers: {
      ...(options.headers || {}),
    },
  });
}

function buildLogoutPayload(user) {
  const storedUser = getStoredCurrentUser();
  const resolvedUser = {
    ...storedUser,
    ...(user || {}),
  };

  const payload = {
    username: resolvedUser?.username || resolvedUser?.name,
    role: resolvedUser?.role,
    logout_time: new Date().toISOString(),
  };

  if (
    payload.username === DEFAULT_CURRENT_USER.username &&
    !resolvedUser?.id &&
    !resolvedUser?.email
  ) {
    return {};
  }

  return Object.fromEntries(
    Object.entries(payload).filter(([, value]) => value !== undefined && value !== null && value !== "")
  );
}

function sendLogoutBeacon(user) {
  const payload = buildLogoutPayload(user);
  if (!payload.username || typeof navigator === "undefined" || !navigator.sendBeacon) {
    return false;
  }

  const body = new URLSearchParams(payload).toString();
  const blob = new Blob([body], { type: "application/x-www-form-urlencoded" });
  return navigator.sendBeacon(`${API_BASE_URL}/api/session/close`, blob);
}

function getUserAccessScope(currentUser) {
  const storedUser = getStoredCurrentUser();
  const adminDomain = currentUser?.domain || storedUser?.domain || DEFAULT_CURRENT_USER.domain;
  const adminRole = currentUser?.role || storedUser?.role || "";
  const isSpecialDomain =
    !adminDomain ||
    adminDomain === "xyz" ||
    adminDomain === "Admin" ||
    adminDomain === "Super Admin" ||
    adminDomain === "Management" ||
    adminRole.toLowerCase().includes("super");

  return { adminDomain, isSpecialDomain };
}

function isEndUserRole(role) {
  const normalized = String(role || "").trim().toLowerCase();
  return normalized === "user" || normalized === "intern";
}

function formatIdleTime(idleTimeInSeconds) {
  const totalSeconds = Math.max(0, Math.round(Number(idleTimeInSeconds) || 0));

  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) {
    return "—";
  }

  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  if (hours > 0) {
    return `${hours} h ${minutes} m ${seconds} sec`;
  }

  if (minutes > 0) {
    return `${minutes} m ${seconds} sec`;
  }

  return `${seconds} sec`;
}

function getLogPrimaryDateValue(log) {
  if (!log) return null;
  return log.login_time || log.logout_time || log.timestamp || null;
}

function getLogDateKey(log) {
  const value = getLogPrimaryDateValue(log);
  return value ? formatIndianDate(value) : "";
}

function getDateInputValue(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getActivityDateKey(activity) {
  const value = activity?.created_at || activity?.login_time || activity?.logout_time || null;
  return value ? formatIndianDate(value) : "";
}

function mergeLogsWithActivityIdle(logs, activities) {
  const idleRecords = (activities || [])
    .filter((a) => {
      const idleSeconds = Number(a?.idle_time) || 0;
      if (idleSeconds <= 0) return false;
      const action = String(a?.action || "").trim().toLowerCase();
      return action === "idle" || action === "session" || action === "login" || action === "logout";
    })
    .map((a) => ({
      username: String(a?.username || "").trim().toLowerCase(),
      dateKey: getActivityDateKey(a),
      idleSeconds: Number(a.idle_time) || 0,
      createdAtMs: getIndianDateTimeMs(a.created_at || a.login_time || a.logout_time),
    }));

  return (logs || []).map((log) => {
    const existingIdle = Number(log?.idle_time) || 0;
    if (existingIdle > 0) return log;

    const usernameKey = String(log?.username || "").trim().toLowerCase();
    const logDateKey = getLogDateKey(log);
    if (!usernameKey || !logDateKey) return log;

    const loginMs = log.login_time ? getIndianDateTimeMs(log.login_time) : null;
    const logoutMs = log.logout_time ? getIndianDateTimeMs(log.logout_time) : null;

    let sessionIdle = 0;

    for (const rec of idleRecords) {
      if (rec.username !== usernameKey) continue;
      if (rec.dateKey !== logDateKey) continue;

      if (loginMs && logoutMs) {
        if (rec.createdAtMs >= loginMs && rec.createdAtMs <= logoutMs) {
          sessionIdle += rec.idleSeconds;
        }
      } else if (loginMs) {
        if (rec.createdAtMs >= loginMs) {
          sessionIdle += rec.idleSeconds;
        }
      } else {
        sessionIdle += rec.idleSeconds;
      }
    }

    return {
      ...log,
      idle_time: sessionIdle,
    };
  });
}

// Session verification on app mount
const verifySession = async () => {
  try {
    const response = await fetchWithSession(`${API_BASE_URL}/api/session`);
    if (!response.ok) {
      console.warn("⚠️ Session check failed");
      return false;
    }
    const data = await response.json().catch(() => ({}));
    
    if (!response.ok || !data.authenticated) {
      console.warn("⚠️ Session check failed (LOGIN ISSUE FIXED):", data);
      return false;
    }
    console.log("✅ Session verified:", data.user);
    return true;
  } catch (err) {
    console.error("Session verification failed:", err);
    return true;
  }
};

// ─── NEW: TaskIcon SVG component ───────────────────────────────────────────
const TaskIcon = ({ size = 20, className = "" }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
  >
    <path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path>
    <rect x="9" y="3" width="6" height="4" rx="2"></rect>
    <path d="M9 14l2 2 4-4"></path>
  </svg>
);
// ───────────────────────────────────────────────────────────────────────────

const SuperAdmin = () => {
  const location = useLocation();
  const [activeView, setActiveView] = useState("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [reportsMenuOpen, setReportsMenuOpen] = useState(false);
  // ─── NEW: Task submenu open state ──────────────────────────────────────
  const [taskMenuOpen, setTaskMenuOpen] = useState(false);
  // ───────────────────────────────────────────────────────────────────────
  const navigate = useNavigate();
  const [dailyReports, setDailyReports] = useState([]);
  const [weeklyReports, setWeeklyReports] = useState([]);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [reportsError, setReportsError] = useState(null);
  const [showReportForm, setShowReportForm] = useState(null); // 'daily' or 'weekly'
  const [currentUser, setCurrentUser] = useState(getStoredCurrentUser);
  const [editingData, setEditingData] = useState(null);
  const [monthlyReportData, setMonthlyReportData] = useState([]);
  const [showMonthlyReportTable, setShowMonthlyReportTable] = useState(false);
  const [logsData, setLogsData] = useState([]);
  const pollingIntervalRef = useRef(null);
  const liveMonitoringSectionRef = useRef(null);
  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState(true);
  const [selectedReport, setSelectedReport] = useState(null);
  const [selectedAuditProfile, setSelectedAuditProfile] = useState(null);
  const [selectedUserProfile, setSelectedUserProfile] = useState(null);
  const [logsAuditPage, setLogsAuditPage] = useState(1);
  const [recentLogsDateFilter, setRecentLogsDateFilter] = useState("");
  const reportMode = new URLSearchParams(location.search).get("mode");

  // ─── NEW: Task state ────────────────────────────────────────────────────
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
  // ────────────────────────────────────────────────────────────────────────

  // Report form state
  const [reportFormData, setReportFormData] = useState({
    id: "",
    name: "",
    reportContent: "",
    date: new Date().toISOString().split('T')[0],
    day: new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date()),
    designation: "",
    projectName: "",
    mobileNumber: "",
    email: "",
    attachment: null,
    weeklySummary: "",
    challenges: "",
    weeklyTasks: [
      { day: 1, dayName: 'Saturday', date: '', tasks: '' },
      { day: 2, dayName: 'Monday', date: '', tasks: '' },
      { day: 3, dayName: 'Tuesday', date: '', tasks: '' },
      { day: 4, dayName: 'Wednesday', date: '', tasks: '' },
      { day: 5, dayName: 'Thursday', date: '', tasks: '' },
      { day: 6, dayName: 'Friday', date: '', tasks: '' },
    ]
  });
  
  // Logout state
  const [showLogoutModal, setShowLogoutModal] = useState(false);
  const [logoutTime, setLogoutTime] = useState(null);
  const [showPreviousLogoutModal, setShowPreviousLogoutModal] = useState(false);
  const [previousLogoutTime, setPreviousLogoutTime] = useState(null);
  const [settingsForm, setSettingsForm] = useState({
    fullName: "",
    email: "",
    Domain: "",
    designation: "",
  });
  const [passwordForm, setPasswordForm] = useState({
    newPassword: "",
    confirmPassword: "",
  });
  const [isSavingProfile, setIsSavingProfile] = useState(false);
  const [isSavingPassword, setIsSavingPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // ─── NEW: Task API functions ─────────────────────────────────────────────
  const fetchTaskUsers = async () => {
    try {
      const res = await fetchWithSession(`${API_BASE_URL}/api/users`);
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
      const res = await fetchWithSession(`${API_BASE_URL}/api/tasks`);
      if (!res.ok) return;
      const data = await res.json();
      setTasks(Array.isArray(data) ? data : []);
    } catch (err) {
      console.warn("Failed to fetch tasks:", err);
      setTasks([]);
    }
  };

  const formatDateForBackend = (dateStr) => {
    if (!dateStr) return dateStr;
    return dateStr; // already in YYYY-MM-DD from date input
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
        deadline: formatDateForBackend(newTask.deadline),
        priority: newTask.priority,
        status: "Pending",
        assignedBy: currentUser.username || currentUser.name || "Super Admin",
      };

      console.log("Payload being sent:", payload);

      const res = await fetchWithSession(`${API_BASE_URL}/api/tasks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      if (res.ok) {
        alert(`Task assigned successfully!`);
        setNewTask({
          title: "",
          domain: "",
          assignedTo: "",
          userId: "",
          internEmail: "",
          deadline: new Date().toISOString().split("T")[0],
          priority: "Medium",
          description: "",
        });
        navigate("/superadmin/assigned-tasks");
      } else {
        const err = await res.json();
        alert(`Error: ${err.error || "Failed to assign task"}`);
      }
    } catch (err) {
      console.error("Failed to create task:", err);
      alert("Failed to connect to the server. Please try again later.");
    }
  };
  // ────────────────────────────────────────────────────────────────────────

 const handleLogout = async () => {
  const logoutUser = {
    ...getStoredCurrentUser(),
    ...(currentUser || {}),
  };

  try {
    const payload = buildLogoutPayload(logoutUser);
    if (!payload.username) return;

    sendLogoutBeacon(logoutUser);

    const response = await fetchWithSession(`${API_BASE_URL}/api/logout`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    });

    if (response.ok) {
      console.log("Logout  successfully");
    }
  } catch (error) {
    console.error("Error recording logout:", error);
  } finally {
    localStorage.removeItem("currentUser");
    localStorage.removeItem("token");
    navigate("/");
  }
};

  const handleSetActiveView = (view) => {
    navigate(`/superadmin/${view === 'dashboard' ? '' : view}`);
  };

  const syncCurrentUser = (user) => {
    if (!user) return;

    const normalizedUser = {
      id: user.id ?? currentUser.id ?? null,
      custom_id: user.custom_id ?? currentUser.custom_id ?? "",
      username: user.username || currentUser.username,
      name: user.username || user.name || currentUser.name,
      email: user.email ?? currentUser.email ?? "",
      role: user.role || currentUser.role,
      domain: user.domain ?? user.Domain ?? currentUser.domain,
      designation: user.designation ?? currentUser.designation ?? "",
    };

    setCurrentUser(normalizedUser);
    localStorage.setItem("currentUser", JSON.stringify(normalizedUser));
  };

  const handleSettingsFieldChange = (e) => {
    const { name, value } = e.target;
    setSettingsForm((prev) => ({ ...prev, [name]: value }));
  };

  const handlePasswordFieldChange = (e) => {
    const { name, value } = e.target;
    setPasswordForm((prev) => ({ ...prev, [name]: value }));
  };

  const handleProfileSave = async (e) => {
    e.preventDefault();

    if (!currentUser?.id) {
      alert("Unable to identify the logged-in superadmin.");
      return;
    }

    setIsSavingProfile(true);
    try {
      const payload = {
        fullName: toTitleCase(settingsForm.fullName),
        email: settingsForm.email.trim(),
        Domain: toTitleCase(settingsForm.Domain),
        designation: settingsForm.designation.trim(),
        role: currentUser.role || "superadmin",
      };

      const response = await fetchWithSession(`${API_BASE_URL}/api/admins/${currentUser.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        const updatedUser = await response.json();
        syncCurrentUser(updatedUser);
        alert("Profile updated successfully!");
      } else {
        const errorData = await response.json();
        alert(`Error: ${errorData.error || "Failed to update profile"}`);
      }
    } catch (error) {
      console.error("Failed to update superadmin profile:", error);
      alert("Failed to connect to the server. Please try again later.");
    } finally {
      setIsSavingProfile(false);
    }
  };

  const handlePasswordSave = async (e) => {
    e.preventDefault();

    if (!currentUser?.id) {
      alert("Unable to identify the logged-in superadmin.");
      return;
    }

    if (!passwordForm.newPassword || passwordForm.newPassword.length < 6) {
      alert("Password must be at least 6 characters.");
      return;
    }

    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      alert("New password and confirm password do not match.");
      return;
    }

    setIsSavingPassword(true);
    try {
      const response = await fetchWithSession(`${API_BASE_URL}/api/admins/${currentUser.id}`, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          password: passwordForm.newPassword,
        }),
      });

      if (response.ok) {
        setPasswordForm({
          newPassword: "",
          confirmPassword: "",
        });
        alert("Password updated successfully!");
      } else {
        const errorData = await response.json();
        alert(`Error: ${errorData.error || "Failed to update password"}`);
      }
    } catch (error) {
      console.error("Failed to update superadmin password:", error);
      alert("Failed to connect to the server. Please try again later.");
    } finally {
      setIsSavingPassword(false);
    }
  };

  const [dashboardStats, setDashboardStats] = useState({
    totalUsers: "--",
    totalAdmins: "--",
    averageActivity: "--",
    topDomain: "--",
    overallProductivity: "--",
    monthYear: new Date().toLocaleString("default", {
      month: "long",
      year: "numeric",
    }),
  });

  const [activityData, setActivityData] = useState([]);
  const [liveMonitoringSummary, setLiveMonitoringSummary] = useState({
    activeUsers: "--",
    distinctApps: "--",
    distinctWebsites: "--",
    topWebsiteVisits: [],
  });
  const [liveUserActivity, setLiveUserActivity] = useState([]);
  const [selectedLiveUser, setSelectedLiveUser] = useState(null);
  const [pendingLiveMonitoringUsername, setPendingLiveMonitoringUsername] = useState("");
  const [liveUserSearchQuery, setLiveUserSearchQuery] = useState("");
  const [liveUsersPage, setLiveUsersPage] = useState(1);
  const [liveActivityDateFilter, setLiveActivityDateFilter] = useState("");
  const [liveActivityPage, setLiveActivityPage] = useState(1);

  const normalizeUsername = (username) => String(username || "").trim().toLowerCase();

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
    if (!url) return "Unknown";
    const trimmed = String(url).trim();
    try {
      const parsed = new URL(trimmed);
      const path = parsed.pathname && parsed.pathname !== "/" ? parsed.pathname : "";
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
      return "Live";
    }

    const seconds = Math.round(durationMs / 1000);
    const minutes = Math.floor(seconds / 60);
    const hours = Math.floor(minutes / 60);
    const remainingMinutes = minutes % 60;
    const remainingSeconds = seconds % 60;

    if (hours > 0) {
      return `${hours}h ${remainingMinutes}m`;
    }
    if (minutes > 0) {
      return `${minutes}m ${remainingSeconds}s`;
    }
    return `${remainingSeconds}s`;
  };

  const formatTimeAgo = (timestampMs) => {
    if (!Number.isFinite(timestampMs)) return "";

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
    if (elapsedSeconds < 60) return "just now";

    const minutes = Math.floor(elapsedSeconds / 60);
    if (minutes < 60) return `${minutes} min ago`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} hr ago`;

    const days = Math.floor(hours / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  };

  const getLoginTimestampFromLog = (log) => {
    const loginTime = log.login_time && String(log.login_time).trim() && String(log.login_time).toLowerCase() !== "null"
      ? getIndianDateTimeMs(log.login_time)
      : null;

    if (Number.isFinite(loginTime)) {
      return loginTime;
    }

    const action = String(log.action || "").toLowerCase();
    if (action.includes("login") || action.includes("logged in")) {
      const fallbackTime = getIndianDateTimeMs(log.timestamp || log.created_at || log.login_time);
      return Number.isFinite(fallbackTime) ? fallbackTime : null;
    }
    return null;
  };

  const getLogoutTimestampFromLog = (log) => {
    const logoutTime = log.logout_time && String(log.logout_time).trim() && String(log.logout_time).toLowerCase() !== "null"
      ? getIndianDateTimeMs(log.logout_time)
      : null;

    if (Number.isFinite(logoutTime)) {
      return logoutTime;
    }

    const action = String(log.action || "").toLowerCase();
    if (action.includes("logout") || action.includes("logged out") || action.includes("session end") || action.includes("session completed")) {
      const fallbackTime = getIndianDateTimeMs(log.timestamp || log.login_time || log.created_at);
      return Number.isFinite(fallbackTime) ? fallbackTime : null;
    }
    return null;
  };

  const getOnlineUsernamesFromLogs = (logs = []) => {
    const latestRecords = new Map();

    logs.forEach((log) => {
      const username = normalizeUsername(log.username);
      if (!username) return;

      // Exclude the currently logged-in superadmin from online set
      if (normalizeUsername(currentUser?.username) && username === normalizeUsername(currentUser.username)) return;

      // Exclude any entries that belong to a super-admin role
      const logRole = String(log.role || "").toLowerCase();
      if (logRole.includes("super")) return;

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
      const hasLogin = loginTime && String(loginTime).trim() !== "" && String(loginTime).toLowerCase() !== "null";
      const hasLogout = logoutTime && String(logoutTime).trim() !== "" && String(logoutTime).toLowerCase() !== "null";

      if (!hasLogin) return;
      if (!hasLogout) {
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

  const buildLiveUserSummaries = (activities = [], logs = [], userDirectory = new Map()) => {
    const onlineUsers = getOnlineUsernamesFromLogs(logs);
    if (onlineUsers.size === 0) return [];

    const userActivities = new Map();
    onlineUsers.forEach((username) => {
      const userRecord = userDirectory.get(username) || {};
      userActivities.set(username, {
        username: userRecord.username || username,
        rawUsername: userRecord.username || username,
        userId: userRecord.custom_id || userRecord.id || "",
        email: userRecord.email || "",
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
      .filter(
        (record) => {
          const isAppUsage = String(record.action || "").toLowerCase() === "app_usage";
          const hasUrl = !!record.app_url;
          const isOnline = onlineUsers.has(normalizeUsername(record.username));

          // Exclude the current superadmin user from activity listings
          if (normalizeUsername(currentUser?.username) && normalizeUsername(record.username) === normalizeUsername(currentUser.username)) return false;

          // Exclude any activity where role indicates super admin
          const recRole = String(record.role || "").toLowerCase();
          if (recRole.includes("super")) return false;

          return isAppUsage && hasUrl && isOnline;
        }
      )
      .forEach((record) => {
        const username = normalizeUsername(record.username);
        const items = userActivities.get(username) || {
          username: record.username,
          rawUsername: record.username,
          userId: "",
          email: "",
          latestSeenMs: null,
          records: [],
          uniqueUrls: new Set(),
          uniqueApps: new Set(),
          websiteHosts: new Set(),
        };

        const rawUrl = String(record.app_url || "").trim();
        const label = parseActivityUrlLabel(rawUrl);
        const isWebsite = isWebsiteUrl(rawUrl);
        const createdAtMs = getIndianDateTimeMs(record.created_at);

        items.records.push({
          rawUrl,
          label,
          isWebsite,
          createdAtMs,
          created_at: record.created_at,
        });

        if (rawUrl) {
          items.uniqueUrls.add(rawUrl.toLowerCase());
        }

        if (isWebsite) {
          try {
            const host = new URL(rawUrl).hostname.toLowerCase();
            items.websiteHosts.add(host);
          } catch (error) {
            // ignore invalid URLs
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
        statusLabel: isActive ? "Active now" : `Inactive ${formatTimeAgo(info.latestSeenMs)}`,
        latestSeenMs: info.latestSeenMs,
        totalEntries: info.records.length,
        uniqueUrls: info.uniqueUrls.size,
        uniqueApps: info.uniqueApps.size,
        websiteCount: info.websiteHosts.size,
        latestAppLabel: latest ? latest.label : "Active now",
        latestDurationMs: latest ? latest.durationMs : 0,
        records: info.records,
      });
    });

    return userSummaries.sort((a, b) => b.totalEntries - a.totalEntries);
  };

  const buildLiveMonitoringSummary = (activities = [], logs = []) => {
    const onlineUsers = getOnlineUsernamesFromLogs(logs);
    const appUsageActions = (activities || []).filter(
      (record) =>
        String(record.action || "").toLowerCase() === "app_usage" &&
        record.app_url &&
        onlineUsers.has(normalizeUsername(record.username))
    );

    const uniqueUsers = onlineUsers.size;
    const uniqueApps = new Set(
      appUsageActions.map((record) => String(record.app_url || "").trim().toLowerCase())
    ).size;

    const websiteCounts = new Map();
    appUsageActions.forEach((record) => {
      if (isWebsiteUrl(record.app_url)) {
        try {
          const host = new URL(record.app_url).hostname.toLowerCase();
          websiteCounts.set(host, (websiteCounts.get(host) || 0) + 1);
        } catch (error) {
          // ignore invalid URLs
        }
      }
    });

    const topWebsiteVisits = Array.from(websiteCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([host, count]) => `${host} (${count})`);

    return {
      activeUsers: uniqueUsers >= 0 ? uniqueUsers : "--",
      distinctApps: uniqueApps >= 0 ? uniqueApps : "--",
      distinctWebsites: topWebsiteVisits.length > 0 ? topWebsiteVisits.length : 0,
      topWebsiteVisits,
    };
  };

  const updateLiveActivityState = (activities, logs, userDirectory = new Map()) => {
    const normalizedActivities = Array.isArray(activities) ? activities : [];
    const normalizedLogs = Array.isArray(logs) ? logs : [];
    const userSummaries = buildLiveUserSummaries(normalizedActivities, normalizedLogs, userDirectory);
    setLiveMonitoringSummary(buildLiveMonitoringSummary(normalizedActivities, normalizedLogs));
    setLiveUserActivity(userSummaries);

    if (selectedLiveUser) {
      const matched = userSummaries.find(
        (user) => normalizeUsername(user.username) === normalizeUsername(selectedLiveUser.username)
      );
      setSelectedLiveUser(matched || null);
    }
  };

  const fetchMonitoringData = async () => {
    try {
      const [activityResponse, logsResponse, usersResponse, adminsResponse] = await Promise.all([
        fetchWithSession(`${API_BASE_URL}/api/activity`),
        fetchWithSession(`${API_BASE_URL}/api/logs?latest=1`),
        fetchWithSession(`${API_BASE_URL}/api/users`),
        fetchWithSession(`${API_BASE_URL}/api/admins`),
      ]);

      if (!activityResponse.ok || !logsResponse.ok) {
        throw new Error("Failed to load monitoring data");
      }

      const activitiesRaw = await activityResponse.json();
      const logsRaw = await logsResponse.json();
      const usersRaw = usersResponse.ok ? await usersResponse.json() : [];
      const adminsRaw = adminsResponse.ok ? await adminsResponse.json() : [];
      const activities = Array.isArray(activitiesRaw) ? activitiesRaw : [];
      const logs = Array.isArray(logsRaw) ? logsRaw : [];
      const users = Array.isArray(usersRaw) ? usersRaw : [];
      const admins = Array.isArray(adminsRaw) ? adminsRaw : [];
      const userDirectory = buildUserDirectory(users, admins);

      setActivityData(activities);
      setLogsData(logs);
      updateLiveActivityState(activities, logs, userDirectory);
    } catch (err) {
      console.warn("Failed to fetch monitoring data:", err);
      setActivityData([]);
      setLogsData([]);
      setLiveMonitoringSummary({
        activeUsers: "--",
        distinctApps: "--",
        distinctWebsites: "--",
        topWebsiteVisits: [],
      });
      setLiveUserActivity([]);
    }
  };

  const fetchActivityData = async () => {
    await fetchMonitoringData();
  };

  const fetchPreviousLogoutTime = async () => {
    try {
      if (!currentUser?.username) return;

      const response = await fetchWithSession(`${API_BASE_URL}/api/activity`);
      if (response.ok) {
        const allLogs = await response.json() || [];
        
        const userLogoutLogs = allLogs
          .filter(log => 
            log.username?.trim().toLowerCase() === currentUser.username?.trim().toLowerCase() &&
            log.logout_time
          )
          .sort((a, b) => getIndianDateTimeMs(b.logout_time) - getIndianDateTimeMs(a.logout_time));

        if (userLogoutLogs.length > 0) {
          const lastLogout = userLogoutLogs[0];
          setPreviousLogoutTime(formatIndianDateTime(lastLogout.logout_time));
          setShowPreviousLogoutModal(true);
          
          setTimeout(() => {
            setShowPreviousLogoutModal(false);
          }, 5000);
        }
      }
    } catch (err) {
      console.warn('Failed to fetch previous logout time:', err);
    }
  };

  const fetchLogsData = async () => {
    try {
      const [logsResponse, usersResponse, adminsResponse] = await Promise.all([
        fetchWithSession(`${API_BASE_URL}/api/logs`),
        fetchWithSession(`${API_BASE_URL}/api/users`),
        fetchWithSession(`${API_BASE_URL}/api/admins`),
      ]);

      if (!logsResponse.ok) {
        throw new Error("Failed to fetch logs");
      }

      const logsPayload = await logsResponse.json();
      const logsArray = Array.isArray(logsPayload) ? logsPayload : [];
      const usersPayload = usersResponse.ok ? await usersResponse.json() : [];
      const adminsPayload = adminsResponse.ok ? await adminsResponse.json() : [];
      const usersArray = Array.isArray(usersPayload) ? usersPayload : [];
      const adminsArray = Array.isArray(adminsPayload) ? adminsPayload : [];
      const { adminDomain, isSpecialDomain } = getUserAccessScope(currentUser);
      const scopedLogs = isSpecialDomain
        ? logsArray
        : logsArray.filter((log) => (log.domain || "") === adminDomain);
      const scopedUsers = isSpecialDomain
        ? usersArray
        : usersArray.filter((user) => (user.domain || user.Domain || "") === adminDomain);
      const scopedAdmins = isSpecialDomain
        ? adminsArray
        : adminsArray.filter((admin) => (admin.domain || admin.Domain || "") === adminDomain);
      // Build a map of users/admins by username for quick lookup
      const userByNameMap = new Map(
        [...scopedUsers, ...scopedAdmins].map((user) => [
          String(user.username || "").trim().toLowerCase(),
          user,
        ])
      );
      const userDirectory = buildUserDirectory(scopedUsers, scopedAdmins);

      const sessionStatusByUsername = new Map();
      scopedLogs.forEach((log) => {
        const username = normalizeUsername(log.username);
        if (!username) return;

        const loginMs = getLoginTimestampFromLog(log);
        const logoutMs = getLogoutTimestampFromLog(log);
        const existing = sessionStatusByUsername.get(username) || { lastLoginMs: Number.NEGATIVE_INFINITY, lastLogoutMs: Number.NEGATIVE_INFINITY };

        if (loginMs !== null && loginMs > existing.lastLoginMs) {
          existing.lastLoginMs = loginMs;
        }
        if (logoutMs !== null && logoutMs > existing.lastLogoutMs) {
          existing.lastLogoutMs = logoutMs;
        }
        sessionStatusByUsername.set(username, existing);
      });

      const getStatusForUsername = (username, rawStatus) => {
        if (String(rawStatus).trim().toLowerCase() === "deactivated") {
          return "Deactivated";
        }
        if (String(rawStatus).trim().toLowerCase() === "online") {
          return "Online";
        }

        const sessionState = sessionStatusByUsername.get(username);
        if (sessionState && sessionState.lastLoginMs > sessionState.lastLogoutMs) {
          return "Online";
        }
        return "Offline";
      };

      const filteredLogs = scopedLogs.map((log) => {
        const username = normalizeUsername(log.username);
        const user = userByNameMap.get(username);
        const rawStatus = String(user?.status || "").trim().toLowerCase();
        const user_status = getStatusForUsername(username, rawStatus);

        return {
          ...log,
          custom_id: user?.custom_id || log.custom_id || "",
          user_status,
        };
      });

      setLogsData(filteredLogs);
      updateLiveActivityState(activityData, filteredLogs, userDirectory);
      return filteredLogs;
    } catch (err) {
      console.warn("Failed to fetch logs:", err);
      setLogsData([]);
      setLiveUserActivity([]);
      setLiveMonitoringSummary((prev) => ({
        ...prev,
        activeUsers: "--",
        distinctApps: "--",
        distinctWebsites: "--",
        topWebsiteVisits: [],
      }));
      return [];
    }
  };

const handleOpenUserProfile = (user) => {
  if (!user?.username) return;

  const userLogs = logsData.filter(log =>
    log.username?.trim().toLowerCase() === user.username?.trim().toLowerCase()
  );

  const recentLog = userLogs[0];
  const dateKey = recentLog ? getLogDateKey(recentLog) : formatIndianDate(new Date());

  setSelectedUserProfile({
    username: user.username,
    dateKey,
    dateLabel: dateKey || "N/A",
    email: user.email || "—",
    domain: user.domain || user.Domain || "—",
    designation: user.designation || "N/A",
    role: user.role || "User",
    custom_id: user.custom_id,
    id: user.id
  });

  handleSetActiveView("user-activity");
};

const handleOpenLiveMonitoringProfile = (person) => {
  const username = person?.username;
  if (!username) return;

  setPendingLiveMonitoringUsername(username);
  setLiveUserSearchQuery(username);
  setLiveUsersPage(1);
  setLiveActivityDateFilter("");
  setLiveActivityPage(1);
  handleSetActiveView("monitoring");

  setTimeout(() => {
    liveMonitoringSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, 150);
};

const handleCloseUserProfile = () => {
  setSelectedUserProfile(null);
  handleSetActiveView("view-users");
};

const handleOpenAuditProfile = (log) => {
  if (!log?.username) return;

  const usernameKey = String(log.username || "").trim().toLowerCase();
  const emailKey = String(log.email || "").trim().toLowerCase();
  const matchedUser = [...monthlyReportData, ...taskUsers].find((user) => {
    const userUsername = String(user.username || "").trim().toLowerCase();
    const userEmail = String(user.email || "").trim().toLowerCase();
    return userUsername === usernameKey || (!!emailKey && userEmail === emailKey);
  });

  setSelectedAuditProfile({
    username: log.username,
    dateKey: getLogDateKey(log),
    dateLabel: getLogDateKey(log) || "N/A",
    email: log.email || "—",
    domain: log.domain || "—",
    designation: log.designation || "N/A",
    role: matchedUser?.role || log.role || "User",
    custom_id: matchedUser?.custom_id || log.custom_id || "",
    id: matchedUser?.id || "",
  });
  handleSetActiveView("logs-audit");
};

  const handleCloseAuditProfile = () => {
    setSelectedAuditProfile(null);
  };

  const fetchDashboardData = () => {
    Promise.all([
      fetchWithSession(`${API_BASE_URL}/api/admins`).then((res) => {
        if (!res.ok) return [];
        return res.json();
      }),
      fetchWithSession(`${API_BASE_URL}/api/users`).then((res) => {
        if (!res.ok) return [];
        return res.json();
      }),
    ])
      .then(([adminsData, usersData]) => {
        const adminsArray = Array.isArray(adminsData) ? adminsData : [];
        const usersArray = Array.isArray(usersData) ? usersData : [];
        const { adminDomain, isSpecialDomain } = getUserAccessScope(currentUser);
        const filteredAdmins = isSpecialDomain ? adminsArray : adminsArray.filter(a => (a.domain || a.Domain) === adminDomain);
        const filteredUsers = isSpecialDomain ? usersArray : usersArray.filter(u => (u.domain || u.Domain) === adminDomain);

        setMonthlyReportData(filteredUsers);
        const activeEmployees = filteredUsers.filter((e) => e.status === "Online").length;
        const avgActivity = filteredUsers.length > 0
          ? Math.round((activeEmployees / filteredUsers.length) * 100)
          : 0;

        setDashboardStats((prev) => ({
          ...prev,
          totalUsers: filteredUsers.length,
          totalAdmins: filteredAdmins.length,
          averageActivity: `${avgActivity}%`,
          topDomain: filteredUsers.length > 0
            ? [...filteredUsers].sort((a, b) => (b.department || "").localeCompare(a.department || ""))[0]?.department
            : "--",
          overallProductivity: activeEmployees > 0 ? "Good" : "Pending",
        }));
      })
      .catch((err) => console.warn("Failed to update dashboard stats:", err));
  };

  useEffect(() => {
    const path = location.pathname;
    let view = "dashboard";

    if (pollingIntervalRef.current) clearInterval(pollingIntervalRef.current);

    verifySession();

    if (path.endsWith("/create-admin")) view = "create-admin";
    else if (path.endsWith("/view-admins")) view = "view-admins";
    else if (path.endsWith("/deactivated-admins")) view = "deactivated-admins";
    else if (path.endsWith("/create-user")) view = "create-user";
    else if (path.endsWith("/view-users")) view = "view-users";
    else if (path.endsWith("/deactivated-users")) view = "deactivated-users";
    else if (path.endsWith("/user-activity")) view = "user-activity";
    else if (path.endsWith("/daily-reports")) view = "daily-reports";
    else if (path.endsWith("/weekly-reports")) view = "weekly-reports";
    else if (path.endsWith("/system-settings")) view = "system-settings";
    else if (path.endsWith("/monitoring")) view = "monitoring";
    else if (path.endsWith("/logs-audit")) view = "logs-audit";
    // ─── NEW: Task route detection ──────────────────────────────────────
    else if (path.endsWith("/assign-task")) view = "assign-task";
    else if (path.endsWith("/assigned-tasks")) view = "assigned-tasks";
    // ────────────────────────────────────────────────────────────────────

    setActiveView(view);
    if (view !== "logs-audit") {
      setSelectedAuditProfile(null);
    }

    if (view === "dashboard") {
      setDashboardStats((prev) => ({
        ...prev,
        monthYear: new Date().toLocaleString("default", {
          month: "long",
          year: "numeric",
        }),
      }));
      fetchDashboardData();
      fetchPreviousLogoutTime();
    }

    if (view === "dashboard" || view === "monitoring") {
      fetchMonitoringData();
      if (autoRefreshEnabled) {
        pollingIntervalRef.current = setInterval(() => {
          if (document.visibilityState === "visible") {
            if (view === "dashboard") {
              fetchDashboardData();
            }
            fetchMonitoringData();
          }
        }, DASHBOARD_REFRESH_MS);
      }
    }

    if (view === "daily-reports") {
      fetchReports("daily");
      setShowReportForm(reportMode === "list" ? null : "daily");
    } else if (view === "weekly-reports") {
      fetchReports("weekly");
      setShowReportForm(reportMode === "list" ? null : "weekly");
    } else if (view === "logs-audit") {
      fetchLogsData();
    }

    // ─── NEW: Fetch task data on view ────────────────────────────────────
    if (view === "assign-task") {
      fetchTaskUsers();
    }
    if (view === "assigned-tasks") {
      fetchTasks();
    }
    // ────────────────────────────────────────────────────────────────────

    return () => { if (pollingIntervalRef.current) clearInterval(pollingIntervalRef.current); };
  }, [location.pathname, reportMode, autoRefreshEnabled]);

  useEffect(() => {
    const heartbeatInterval = setInterval(() => {
      fetchWithSession(`${API_BASE_URL}/api/session/heartbeat`, { method: "POST" })
        .catch(err => console.warn("Heartbeat failed:", err));
    }, 60000);

    return () => clearInterval(heartbeatInterval);
  }, []);

  useEffect(() => {
    setSettingsForm({
      fullName: currentUser?.username || currentUser?.name || "",
      email: currentUser?.email || "",
      Domain: currentUser?.domain || "",
      designation: currentUser?.designation || "",
    });
  }, [currentUser]);

  useEffect(() => {
    setLogsAuditPage(1);
  }, [logsData.length, activeView, selectedAuditProfile]);

  const fetchReports = async (reportType) => {
    try {
      setReportsLoading(true);
      setReportsError(null);
      const endpoint = reportType === "daily" ? "daily-reports" : "weekly-reports";
      const response = await fetchWithSession(`${API_BASE_URL}/api/${endpoint}`);

      if (!response.ok) {
        throw new Error(`Failed to fetch ${reportType} reports`);
      }

      const data = await response.json();
      const reportsData = Array.isArray(data) ? data : [];
      const adminDomain = currentUser?.domain || "";
      const adminRole = currentUser.role;
      const isSpecialDomain = !adminDomain || adminDomain === 'xyz' || adminDomain === 'Admin' || adminDomain === 'Super Admin' || adminDomain === 'Management' || (adminRole && adminRole.toLowerCase().includes('super'));
      const filteredData = isSpecialDomain ? reportsData : reportsData.filter(r => r.domain === adminDomain);

      if (reportType === "daily") {
        setDailyReports(filteredData);
      } else if (reportType === "weekly") {
        setWeeklyReports(filteredData);
      }
    } catch (error) {
      console.error(`Error fetching ${reportType} reports: `, error);
      setReportsError(error.message);
    } finally {
      setReportsLoading(false);
    }
  };

  const handleReportSubmit = async (e) => {
    e.preventDefault();

    try {
      setReportsLoading(true);
      setReportsError(null);

      const reportData = {
        id: reportFormData.id || `REP-${Date.now()}`,
        title: toTitleCase(reportFormData.projectName) || "New Report",
        projectName: toTitleCase(reportFormData.projectName) || "N/A",
        designation: toTitleCase(reportFormData.designation) || "Staff",
        name: toTitleCase(reportFormData.name) || "Unknown",
        createdBy: toTitleCase(reportFormData.name) || "superadmin",
        status: "Pending",
        date: reportFormData.date || new Date().toISOString().split('T')[0],
        day: reportFormData.day || new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date()),
        reportContent: showReportForm === "weekly" ? JSON.stringify(reportFormData.weeklyTasks) : (reportFormData.reportContent || ""),
        weeklySummary: reportFormData.weeklySummary || "",
        challenges: reportFormData.challenges || "",
        attachmentName: reportFormData.attachment ? reportFormData.attachment.name : null,
        mobileNumber: reportFormData.mobileNumber || "",
        email: reportFormData.email || "",
        type: showReportForm.charAt(0).toUpperCase() + showReportForm.slice(1),
        domain: currentUser.domain !== 'xyz' ? currentUser.domain : "All",
        Designation: toTitleCase(reportFormData.designation) || "Staff",
      };

      const endpoint = showReportForm === "daily" ? "daily-reports" : "weekly-reports";
      const response = await fetchWithSession(`${API_BASE_URL}/api/${endpoint}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(reportData),
      });

      if (!response.ok) {
        throw new Error("Failed to create report");
      }

      const newReport = await response.json();

      const updateFn = (prev) => [...prev, newReport];
      if (showReportForm === "daily") {
        setDailyReports(updateFn);
      } else if (showReportForm === "weekly") {
        setWeeklyReports(updateFn);
      }

      setReportFormData({
        name: "",
        id: "",
        reportContent: "",
        date: new Date().toISOString().split('T')[0],
        day: new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(new Date()),
        designation: "",
        projectName: "",
        mobileNumber: "",
        email: "",
        attachment: null,
        weeklySummary: "",
        challenges: "",
        weeklyTasks: [
          { day: 1, dayName: 'Mon', date: '', tasks: '' },
          { day: 2, dayName: 'Tue', date: '', tasks: '' },
          { day: 3, dayName: 'Wed', date: '', tasks: '' },
          { day: 4, dayName: 'Thu', date: '', tasks: '' },
          { day: 5, dayName: 'Fri', date: '', tasks: '' },
          { day: 6, dayName: 'Sat', date: '', tasks: '' },
        ]
      });

      setShowReportForm(null);
      if (showReportForm === "daily") {
        navigate("/superadmin/daily-reports?mode=list");
      } else if (showReportForm === "weekly") {
        navigate("/superadmin/weekly-reports?mode=list");
      }
      alert("Report created successfully!");
    } catch (error) {
      console.error("Error creating report:", error);
      setReportsError(error.message);
    } finally {
      setReportsLoading(false);
    }
  };

  const handleDeleteReport = async (reportType, reportId) => {
    try {
      setReportsLoading(true);
      const endpoint = reportType === "daily" ? "daily-reports" : "weekly-reports";
      const response = await fetchWithSession(`${API_BASE_URL}/api/${endpoint}/${reportId}`, {
        method: "DELETE",
      });

      if (!response.ok) {
        throw new Error("Failed to delete report");
      }

      if (reportType === "daily") {
        setDailyReports(dailyReports.filter(r => r.id !== reportId));
      } else if (reportType === "weekly") {
        setWeeklyReports(weeklyReports.filter(r => r.id !== reportId));
      }

      alert("Report deleted successfully!");
    } catch (error) {
      console.error("Error deleting report:", error);
      setReportsError(error.message);
    } finally {
      setReportsLoading(false);
    }
  };

  // ─── FIX: Option A — Show ALL logs, no deduplication by username ──────
  // Sort all logs by descending time
  const sortedLogsData = [...logsData].sort((a, b) =>
    getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a))
  );

  // Show every log entry (no deduplication)
  const uniqueLogsAuditData = [...sortedLogsData];
  // ─────────────────────────────────────────────────────────────────────

  const logsAuditTotalPages = Math.max(1, Math.ceil(uniqueLogsAuditData.length / LOGS_PAGE_SIZE));
  const normalizedLogsAuditPage = Math.min(logsAuditPage, logsAuditTotalPages);
  const paginatedLogsData = uniqueLogsAuditData.slice(
    (normalizedLogsAuditPage - 1) * LOGS_PAGE_SIZE,
    normalizedLogsAuditPage * LOGS_PAGE_SIZE
  );

  const recentLogsFilteredData = recentLogsDateFilter
    ? logsData.filter((log) => getDateInputValue(getLogPrimaryDateValue(log)) === recentLogsDateFilter)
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

  // ─── FIX: Option A — Show ALL recent logs, no deduplication by username
  const onlineRecentLogs = recentLogsFilteredData.filter(isOnlineAuditLog);
  const sortedRecentLogs = [...onlineRecentLogs].sort((a, b) =>
    getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a))
  );

  // Show every log entry (no deduplication)
  const uniqueRecentLogs = [...sortedRecentLogs];
  // ─────────────────────────────────────────────────────────────────────

  const recentLogsPreviewData = recentLogsDateFilter
    ? uniqueRecentLogs
    : uniqueRecentLogs.slice(0, 5);

  const liveUserSearchTerm = liveUserSearchQuery.trim().toLowerCase();
  const filteredLiveUserActivity = liveUserSearchTerm
    ? liveUserActivity.filter((user) => {
        const searchableText = [
          user.username,
          user.userId,
          user.email,
        ].filter(Boolean).join(" ").toLowerCase();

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
    const rawUrl = String(record.rawUrl || "").trim();
    const label = String(record.label || "").trim();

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
    if (activeView !== "dashboard") return;

    setPendingLiveMonitoringUsername("");
    setSelectedLiveUser(null);
    setLiveUserSearchQuery("");
    setLiveUsersPage(1);
    setLiveActivityDateFilter("");
    setLiveActivityPage(1);
  }, [activeView]);

  useEffect(() => {
    if (!pendingLiveMonitoringUsername || activeView !== "monitoring") return;

    const matched = liveUserActivity.find(
      (user) => normalizeUsername(user.username) === normalizeUsername(pendingLiveMonitoringUsername)
    );
    if (matched) {
      setSelectedLiveUser(matched);
      setPendingLiveMonitoringUsername("");
    } else {
      setSelectedLiveUser(null);
      if (liveUserActivity.length > 0) {
        setPendingLiveMonitoringUsername("");
      }
    }

    setTimeout(() => {
      liveMonitoringSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
  }, [pendingLiveMonitoringUsername, activeView, liveUserActivity]);

  useEffect(() => {
    if (activeView !== "monitoring") return;

    setTimeout(() => {
      liveMonitoringSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 100);
  }, [activeView]);

  return (
    <div className="flex h-screen bg-[#F0F4F8] font-sans text-slate-800">
      {/* Sidebar */}
      <aside
        className={`w-64 bg-white flex flex-col border-r border-slate-200 shrink-0 transition-all duration-300 ${sidebarOpen ? "translate-x-0" : "-translate-x-full"} md:translate-x-0 fixed md:relative z-30 h-full`}
      >
        {/* Brand */}
        <div className="h-16 flex items-center px-6 bg-[#3b82f6] text-white font-bold text-xl tracking-wide shadow-md z-10">
          <span className="mr-2">⚡</span> SuperAdmin
        </div>

        {/* User Card */}
        <div className="p-4 border-b border-slate-100 bg-slate-50/50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-100 border-2 border-white shadow-sm flex items-center justify-center text-blue-600 font-bold overflow-hidden">
            </div>
            <div>
              <p className="text-sm font-bold text-slate-700">
                Hello, {currentUser.name}!
              </p>
              <p className="text-xs text-slate-500">{currentUser.designation}</p>
            </div>
          </div>
        </div>

        {/* Navigation */}
        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
          <SidebarItem
            icon={<HomeIcon />}
            label="Dashboard"
            active={activeView === "dashboard"}
            onClick={() => handleSetActiveView("dashboard")}
          />

          <div className="pt-2 pb-1 px-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Management
          </div>
          {/* Create Admin */}
          <SidebarItem
            icon={<UserPlusIcon />}
            label="Create Admins"
            active={activeView === "create-admin"}
            onClick={() => { setEditingData(null); handleSetActiveView("create-admin"); }}
          />
          {/* Create User */}
          <SidebarItem
            icon={<UserPlusIcon />}
            label="Create User"
            active={activeView === "create-user"}
            onClick={() => { setEditingData(null); handleSetActiveView("create-user"); }}
          />

          {/* Manage Users  */}
          <SidebarItem
            icon={<UsersIcon />}
            label="Manage Users"
            active={activeView === "view-users"}
            onClick={() => handleSetActiveView("view-users")}
          />
          {/* Deactivated Users  */}
          <SidebarItem
            icon={<UsersIcon />}
            label="Deactivated Users"
            active={activeView === "deactivated-users"}
            onClick={() => handleSetActiveView("deactivated-users")}
          />
          {/* Manage Admins */}
          <SidebarItem
            icon={<ShieldIcon />}
            label="Manage Admins"
            active={activeView === "view-admins"}
            onClick={() => handleSetActiveView("view-admins")}
          />
          {/* Deactivated Admins */}
          <SidebarItem
            icon={<ShieldIcon />}
            label="Deactivated Admins"
            active={activeView === "deactivated-admins"}
            onClick={() => handleSetActiveView("deactivated-admins")}
          />

          {/* ─── NEW: Task Assigning Submenu ──────────────────────────────── */}
          <SidebarItem
            icon={<TaskIcon />}
            label="Task Assigning"
            hasSubmenu
            isOpen={taskMenuOpen}
            onClick={() => setTaskMenuOpen(!taskMenuOpen)}
            active={activeView === "assign-task" || activeView === "assigned-tasks"}
          >
            <div className="ml-9 mt-1 space-y-1 border-l-2 border-blue-200 pl-2">
              <button
                onClick={() => handleSetActiveView("assign-task")}
                className={`block w-full text-left px-3 py-2 text-sm transition-colors ${activeView === "assign-task" ? "text-blue-600 font-medium" : "text-slate-600 hover:text-blue-600"}`}
              >
                Assign New Task
              </button>
              <button
                onClick={() => handleSetActiveView("assigned-tasks")}
                className={`block w-full text-left px-3 py-2 text-sm transition-colors ${activeView === "assigned-tasks" ? "text-blue-600 font-medium" : "text-slate-600 hover:text-blue-600"}`}
              >
                Assigned Tasks
              </button>
            </div>
          </SidebarItem>
          {/* ──────────────────────────────────────────────────────────────── */}

          <div className="pt-2 pb-1 px-3 text-xs font-semibold text-slate-400 uppercase tracking-wider">
            Analytics
          </div>
          {/* Reports */}
          <SidebarItem
            icon={<FileTextIcon />}
            label="Reports"
            hasSubmenu
            isOpen={reportsMenuOpen}
            onClick={() => setReportsMenuOpen(!reportsMenuOpen)}
            active={activeView === "daily-reports" || activeView === "weekly-reports"}
          >
            <div className="ml-9 mt-1 space-y-1 border-l-2 border-blue-200 pl-2">
              <button
                onClick={() => handleSetActiveView("daily-reports")}
                className={`block w-full text-left px-3 py-2 text-sm transition-colors ${activeView === "daily-reports" ? "text-blue-600 font-medium" : "text-slate-600 hover:text-blue-600"}`}
              >
                Daily Reports
              </button>
              <button
                onClick={() => handleSetActiveView("weekly-reports")}
                className={`block w-full text-left px-3 py-2 text-sm transition-colors ${activeView === "weekly-reports" ? "text-blue-600 font-medium" : "text-slate-600 hover:text-blue-600"}`}
              >
                Weekly Reports
              </button>
            </div>
          </SidebarItem>
          {/* Logs And Audit  */}
          <SidebarItem
            icon={<MonitorIcon />}
            label="Live Monitoring"
            active={activeView === "monitoring"}
            onClick={() => handleSetActiveView("monitoring")}
          />
          {/* Logs And Audit  */}
          <SidebarItem
            icon={<ActivityIcon />}
            label="Logs & Audit"
            active={activeView === "logs-audit"}
            onClick={() => handleSetActiveView("logs-audit")}
          />
          {/* System Settings  */}
          <SidebarItem
            icon={<SettingsIcon />}
            label="System Settings"
            active={activeView === "system-settings"}
            onClick={() => handleSetActiveView("system-settings")}
          />
        </nav>

        {/* Bottom User Info */}
        <div className="p-4 bg-slate-50 border-t border-slate-200">
          <div className="flex items-center gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
            <div className="w-8 h-8 rounded-full bg-indigo-100 flex items-center justify-center text-indigo-600 font-bold text-xs">
              SA
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-sm font-semibold text-slate-700 truncate">
                {currentUser.name} <br></br>{currentUser.domain}
              </p>
            </div>
          </div>
          {/* Logout */}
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
        <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-4 sm:px-6 lg:px-8 shadow-sm">
          <div className="flex items-center flex-1">
            <button
              onClick={() => setSidebarOpen(!sidebarOpen)}
              className="md:hidden mr-4 p-2 text-slate-500 hover:bg-slate-100 rounded-lg"
            >
              <MenuIcon />
            </button>
            <div className="relative w-full max-w-md">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                <SearchIcon className="h-5 w-5 text-slate-400" />
              </div>
              <input
                type="text"
                className="block w-full pl-10 pr-3 py-2 border border-slate-200 rounded-full leading-5 bg-slate-50 placeholder-slate-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-blue-500 transition-all sm:text-sm"
                placeholder="Search reports..."
              />
            </div>
          </div>

          <div className="flex items-center gap-4">
            <button className="p-2 text-slate-400 hover:text-blue-600 transition-colors relative">
              <BellIcon />
              <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full ring-2 ring-white"></span>
            </button>
            <button className="p-2 text-slate-400 hover:text-blue-600 transition-colors">
              <HelpCircleIcon />
            </button>
            <div className="h-8 w-8 rounded-full bg-blue-100 border border-blue-200 overflow-hidden">
              <img
                src="https://api.dicebear.com/7.x/avataaars/svg?seed=Felix"
                alt="Profile"
              />
            </div>
          </div>
        </header>

        {/* Heading  */}
        <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">
          {(activeView === "dashboard" || activeView === "monitoring") && (
            <>
              {activeView === "dashboard" && (
                <>
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
                <div>
                  <h1 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                    <span>Hello, <span className="text-blue-600">{currentUser.name}</span>!</span>
                    {currentUser.designation && (
                      <span className="px-3 py-1 bg-blue-50 text-blue-600 text-xs rounded-full border border-blue-100 uppercase tracking-wider shadow-sm">
                        {currentUser.designation}
                      </span>
                    )}
                  </h1>
                  <p className="text-slate-500 text-sm mt-1">
                    Here's what's happening with your projects today.
                  </p>
                </div>
                {/* Logout Button */}
                <button
                  onClick={handleLogout}
                  className="inline-flex items-center px-4 py-2 bg-white border border-slate-300 rounded-lg shadow-sm text-sm font-medium text-slate-700 hover:bg-slate-50 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-blue-500"
                >
                  <LogOutIcon size={16} className="mr-2 text-slate-500" />{" "}
                  Logout
                </button>
              </div>

              {/* System Overview Widgets */}
              <div className="mb-8">
                <h2 className="text-lg font-bold text-slate-800 mb-4 px-1">
                  System Overview
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <StatsCard
                    title="Total Users"
                    value={dashboardStats.totalUsers}
                    icon={<UsersIcon size={24} className="text-white" />}
                    color="bg-blue-600"
                    subtext="Total Users"
                  />
                  <StatsCard
                    title="Total Admins"
                    value={dashboardStats.totalAdmins}
                    icon={<ShieldIcon size={24} className="text-white" />}
                    color="bg-blue-500"
                    subtext="Total Admins"
                  />
                  <StatsCard
                    title="Average Activity"
                    value={dashboardStats.averageActivity}
                    icon={<ClockIcon size={24} className="text-white" />}
                    color="bg-blue-400"
                    subtext="Average Activity"
                  />
                </div>
              </div>
                </>
              )}

              {/* Live Monitoring Section */}
              <div ref={liveMonitoringSectionRef} className="mb-8 scroll-mt-6">
                {/* Live Monitoring Section */}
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
                              onClick={() => {
                                if (activeView === "dashboard") {
                                  handleOpenLiveMonitoringProfile(user);
                                  return;
                                }
                                setSelectedLiveUser(user);
                              }}
                              className={`rounded-3xl border p-4 text-left transition-all ${activeView === "monitoring" && selectedLiveUser && normalizeUsername(selectedLiveUser.username) === normalizeUsername(user.username) ? 'border-blue-500 bg-blue-50' : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'}`}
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

                        {activeView === "monitoring" && (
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
                                      onClick={() => setLiveActivityDateFilter("")}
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
                                    {liveActivityDateFilter ? "No app/URL entries found for this date." : "No app/URL entries recorded yet for this user."}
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
                        )}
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

              </div>

              {activeView === "dashboard" && (
                <>
              {/* Recent Log Activity Section */}
              <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden mb-8">
                <div className="px-8 py-6 border-b border-slate-100 flex flex-col gap-4 lg:flex-row lg:justify-between lg:items-center bg-white">
                  <h3 className="font-bold text-xl text-slate-800">Recent Log Activity</h3>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                    <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                      DATE
                      <input
                        type="date"
                        value={recentLogsDateFilter}
                        onChange={(e) => setRecentLogsDateFilter(e.target.value)}
                        className="h-10 w-48 px-4 border border-slate-200 rounded-lg text-base font-semibold text-slate-700 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                      />
                    </label>
                    {recentLogsDateFilter && (
                      <button
                        type="button"
                        onClick={() => setRecentLogsDateFilter("")}
                        className="h-10 px-4 border border-slate-200 rounded-lg text-xs text-slate-500 hover:bg-slate-50 font-bold uppercase tracking-wider"
                      >
                        Clear
                      </button>
                    )}
                    <button onClick={() => handleSetActiveView('logs-audit')} className="h-10 px-5 border border-slate-200 rounded-lg text-sm text-blue-600 flex items-center gap-2 hover:bg-slate-50 font-bold uppercase tracking-wide">
                      View All Logs
                    </button>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="text-[11px] text-slate-400 uppercase bg-slate-50/60 tracking-widest font-bold">
                      <tr>
                        <th className="px-8 py-6">Log ID</th>
                        <th className="px-6 py-6">Date</th>
                        <th className="px-6 py-6">Login Time</th>
                        <th className="px-6 py-6">Logout Time</th>
                        <th className="px-6 py-6 whitespace-nowrap">Username</th>
                        <th className="px-6 py-6">Designation</th>
                        <th className="px-6 py-6">Email</th>
                        <th className="px-6 py-6">Domain</th>
                        <th className="px-6 py-6">Role</th>
                        <th className="px-6 py-6">Status</th>
                        <th className="px-6 py-6">Action</th>
                        <th className="px-6 py-6">Idle Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 italic">
                      {logsData.length === 0 ? (
                        <tr>
                          <td colSpan="12" className="px-6 py-10 text-center text-slate-400 text-sm">
                            No recent log activities recorded.
                          </td>
                        </tr>
                      ) : recentLogsPreviewData.length === 0 ? (
                        <tr>
                          <td colSpan="12" className="px-6 py-10 text-center text-slate-400 text-sm">
                            {recentLogsDateFilter
                              ? "No online log activities found for the selected date."
                              : "No online user or admin log activities right now."}
                          </td>
                        </tr>
                      ) : (
                        recentLogsPreviewData.map((log) => (
                          <LogAuditRow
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

              {/* Bottom Folders */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <FolderCard
                  title="Daily Reports"
                  icon={<FileTextIcon size={24} className="text-yellow-600" />}
                  onClick={() => navigate("/superadmin/daily-reports?mode=list")}
                />
                <FolderCard
                  title="Weekly Reports"
                  icon={<FileTextIcon size={24} className="text-blue-600" />}
                  color="blue"
                  onClick={() => navigate("/superadmin/weekly-reports?mode=list")}
                />
              </div>

              {/* Monthly Progress Report Section */}
              <div className="mt-8 bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden flex flex-col">
                <div className="p-4 bg-blue-600 flex items-center justify-between text-white">
                  <div className="flex items-center gap-2">
                    <FileTextIcon size={18} />
                    <h3 className="font-bold text-base sm:text-sm">
                      Monthly Progress Report
                    </h3>
                  </div>
                  {showMonthlyReportTable && (
                    <button
                      onClick={() => setShowMonthlyReportTable(false)}
                      className="text-xs bg-white/20 hover:bg-white/30 px-2 py-1 rounded transition-colors"
                    >
                      Back to Summary
                    </button>
                  )}
                </div>

                <div className="p-6 flex-1 flex flex-col">
                  {!showMonthlyReportTable ? (
                    <>
                      <h4 className="font-bold text-lg text-slate-800 mb-4">
                        {dashboardStats.monthYear}
                      </h4>

                      <ul className="space-y-3 mb-6 flex-1 text-sm sm:text-xs">
                        <li className="flex items-center gap-3">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                          <span className="text-slate-500">
                            Total Users Monitored:
                          </span>
                          <span className="font-semibold text-slate-800 ml-auto">
                            {dashboardStats.totalUsers}
                          </span>
                        </li>
                        <li className="flex items-center gap-3">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                          <span className="text-slate-500">
                            Total Admins Monitored:
                          </span>
                          <span className="font-semibold text-slate-800 ml-auto">
                            {dashboardStats.totalAdmins}
                          </span>
                        </li>
                        <li className="flex items-center gap-3">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                          <span className="text-slate-500">
                            Average Activity:
                          </span>
                          <span className="font-semibold text-slate-800 ml-auto">
                            {dashboardStats.averageActivity}
                          </span>
                        </li>
                        <li className="flex items-center gap-3">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                          <span className="text-slate-500">
                            Top Performing Domain:
                          </span>
                          <span className="font-semibold text-slate-800 ml-auto">
                            {dashboardStats.topDomain}
                          </span>
                        </li>
                        <li className="flex items-center gap-3">
                          <span className="w-1.5 h-1.5 rounded-full bg-slate-400"></span>
                          <span className="text-slate-500">
                            Overall Productivity:
                          </span>
                          <span className="font-semibold text-green-600 ml-auto bg-green-50 px-2 py-0.5 rounded">
                            {dashboardStats.overallProductivity}
                          </span>
                        </li>
                      </ul>

                      <button
                        onClick={() => setShowMonthlyReportTable(true)}
                        className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-semibold shadow-lg shadow-blue-200 transition-all"
                      >
                        Generate Report
                      </button>
                    </>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-sm">
                        <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                          <tr>
                            <th className="px-4 py-3">User ID</th>
                            <th className="px-4 py-3 w-full whitespace-nowrap">Name</th>
                            <th className="px-4 py-3">Designation</th>
                            <th className="px-4 py-3">Domain</th>
                            <th className="px-4 py-3">Activity Score</th>
                            <th className="px-4 py-3">Productivity (%)</th>
                            <th className="px-4 py-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {monthlyReportData.length === 0 ? (
                            <tr><td colSpan="7" className="p-4 text-center text-slate-400">No data available</td></tr>
                          ) : (
                            monthlyReportData.map((user, idx) => (
                              <tr key={user.id || idx} className="hover:bg-slate-50">
                                <td className="px-4 py-3 font-mono text-xs">{user.custom_id || user.id || 'N/A'}</td>
                                <td className="px-4 py-3 font-medium text-slate-800 w-full whitespace-nowrap">{user.username}</td>
                                <td className="px-4 py-3 text-slate-600">{user.employmentType || user.role || 'N/A'}</td>
                                <td className="px-4 py-3 text-slate-600">{user.domain || 'N/A'}</td>
                                <td className="px-4 py-3 text-slate-600">{user.status === 'Online' ? Math.floor(Math.random() * (100 - 70 + 1) + 70) : 0}</td>
                                <td className="px-4 py-3 text-slate-600">{user.status === 'Online' ? Math.floor(Math.random() * (100 - 80 + 1) + 80) : 0}%</td>
                                <td className="px-4 py-3">
                                  <span className={`px-2 py-1 rounded-full text-xs font-bold ${user.status === 'Online' ? 'bg-green-100 text-green-700' : user.status === 'Deactivated' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>
                                    {user.status === 'Online' ? 'Online' : user.status === 'Deactivated' ? 'Deactivated' : 'Offline'}
                                  </span>
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </div>
                </>
              )}
            </>
          )}

          {activeView === "create-admin" && (
            <CreateAdminForm
              onViewList={() => handleSetActiveView("view-admins")}
              initialData={editingData}
            />
          )}
          {activeView === "view-admins" && (
            <AdminList
              onCreateNew={() => { setEditingData(null); handleSetActiveView("create-admin"); }}
              onEdit={(admin) => { setEditingData(admin); handleSetActiveView("create-admin"); }}
              currentUser={currentUser}
              showDeactivated={false}
            />
          )}

          {activeView === "deactivated-admins" && (
            <AdminList
              onCreateNew={() => { setEditingData(null); handleSetActiveView("create-admin"); }}
              onEdit={(admin) => { setEditingData(admin); handleSetActiveView("create-admin"); }}
              currentUser={currentUser}
              showDeactivated={true}
            />
          )}

          {activeView === "create-user" && (
            <CreateUserForm
              onViewList={() => handleSetActiveView("view-users")}
              initialData={editingData}
            />
          )}
          {activeView === "view-users" && (
            <UserList
              onCreateNew={() => { setEditingData(null); handleSetActiveView("create-user"); }}
              onEdit={(user) => { setEditingData(user); handleSetActiveView("create-user"); }}
              currentUser={currentUser}
              handleOpenUserProfile={handleOpenUserProfile}
              showDeactivated={false}
            />
          )}

          {activeView === "deactivated-users" && (
            <UserList
              onCreateNew={() => { setEditingData(null); handleSetActiveView("create-user"); }}
              onEdit={(user) => { setEditingData(user); handleSetActiveView("create-user"); }}
              currentUser={currentUser}
              handleOpenUserProfile={handleOpenUserProfile}
              showDeactivated={true}
            />
          )}

          {activeView === "user-activity" && (
            <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
              <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-slate-50/50">
                <div>
                  <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                    <button
                      onClick={handleCloseUserProfile}
                      className="p-1 hover:bg-slate-200 rounded-full transition-colors"
                    >
                      <ChevronLeftIcon size={20} />
                    </button>
                    User Activity Profile
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    {selectedUserProfile
                      ? `Daily activity summary for ${selectedUserProfile.username} on ${selectedUserProfile.dateLabel}`
                      : "Select a user from Manage Users to view activity details."}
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
          )}

          {/* Daily Reports View */}
          {activeView === "daily-reports" && (
            <ReportView
              reportType="daily"
              reports={dailyReports}
              loading={reportsLoading}
              error={reportsError}
              showForm={showReportForm === "daily"}
              onShowForm={() => navigate("/superadmin/daily-reports?mode=form")}
              onHideForm={() => navigate("/superadmin/daily-reports?mode=list")}
              formData={reportFormData}
              onFormChange={setReportFormData}
              onFormSubmit={handleReportSubmit}
              onDelete={(id) => handleDeleteReport("daily", id)}
              onViewReport={setSelectedReport}
            />
          )}

          {/* Weekly Reports View */}
          {activeView === "weekly-reports" && (
            <ReportView
              reportType="weekly"
              reports={weeklyReports}
              loading={reportsLoading}
              error={reportsError}
              showForm={showReportForm === "weekly"}
              onShowForm={() => navigate("/superadmin/weekly-reports?mode=form")}
              onHideForm={() => navigate("/superadmin/weekly-reports?mode=list")}
              formData={reportFormData}
              onFormChange={setReportFormData}
              onFormSubmit={handleReportSubmit}
              onDelete={(id) => handleDeleteReport("weekly", id)}
              onViewReport={setSelectedReport}
            />
          )}

          {/* Logs And Audit View */}
          {activeView === "logs-audit" && (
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
                        handleSetActiveView('dashboard');
                      }}
                      className="p-1 hover:bg-slate-200 rounded-full transition-colors"
                    >
                      <ChevronLeftIcon size={20} />
                    </button>
                    {selectedAuditProfile ? "User Activity Profile" : "System Audit Logs"}
                  </h2>
                  <p className="text-sm text-slate-500 mt-1">
                    {selectedAuditProfile
                      ? `Complete activity history for ${selectedAuditProfile.username}`
                      : "A detailed trail of all administrative and user activities"}
                  </p>
                </div>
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
                        <th className="px-6 py-4">Log ID</th>
                        <th className="px-6 py-4">Date</th>
                        <th className="px-6 py-4">Login Time</th>
                        <th className="px-6 py-4">Logout Time</th>
                        <th className="px-6 py-4">Username</th>
                        <th className="px-6 py-4">Designation</th>
                        <th className="px-6 py-4">Email</th>
                        <th className="px-6 py-4">Domain</th>
                        <th className="px-6 py-4">Role</th>
                        <th className="px-6 py-4">Status</th>
                        <th className="px-6 py-4">Action</th>
                        <th className="px-6 py-4">Idle Time</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {logsData.length === 0 ? (
                        <tr>
                          <td colSpan="12" className="p-12 text-center text-slate-400 italic">
                            No audit logs found.
                          </td>
                        </tr>
                      ) : (
                        paginatedLogsData.map((log) => (
                          <LogAuditRow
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
                    currentPage={normalizedLogsAuditPage}
                    totalItems={uniqueLogsAuditData.length}
                    pageSize={LOGS_PAGE_SIZE}
                    onPageChange={setLogsAuditPage}
                  />
                </div>
              )}
            </div>
          )}

          {activeView === "system-settings" && (
            <div className="space-y-6">
              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 overflow-hidden">
                <div className="p-6 border-b border-slate-100 bg-slate-50/50">
                  <h2 className="text-xl font-bold text-slate-800">System Settings</h2>
                  <p className="text-sm text-slate-500 mt-1">
                    Update your superadmin profile details and change your password.
                  </p>
                </div>

                <div className="p-6 grid grid-cols-1 xl:grid-cols-2 gap-6">
                  <form onSubmit={handleProfileSave} className="bg-slate-50 rounded-2xl border border-slate-200 p-6 space-y-5">
                    <div>
                      <h3 className="text-lg font-bold text-slate-800">Profile Information</h3>
                      <p className="text-sm text-slate-500 mt-1">Keep your account details up to date.</p>
                    </div>

                    <div className="grid grid-cols-1 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Full Name</label>
                        <input
                          type="text"
                          name="fullName"
                          value={settingsForm.fullName}
                          onChange={handleSettingsFieldChange}
                          required
                          className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                          placeholder="Enter your full name"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Email Address</label>
                        <input
                          type="email"
                          name="email"
                          value={settingsForm.email}
                          onChange={handleSettingsFieldChange}
                          required
                          className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                          placeholder="Enter your email"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Domain</label>
                        <input
                          type="text"
                          name="Domain"
                          value={settingsForm.Domain}
                          onChange={handleSettingsFieldChange}
                          className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                          placeholder="Enter your domain"
                        />
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Designation</label>
                        <input
                          type="text"
                          name="designation"
                          value={settingsForm.designation}
                          onChange={handleSettingsFieldChange}
                          className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                          placeholder="Enter your designation"
                        />
                      </div>
                    </div>

                    <div className="bg-white rounded-xl border border-slate-200 p-4 text-sm text-slate-600 space-y-1">
                      <p><span className="font-semibold text-slate-800">Role:</span> {currentUser.role || "superadmin"}</p>
                      <p><span className="font-semibold text-slate-800">Admin ID:</span> {currentUser.custom_id || currentUser.id || "—"}</p>
                    </div>

                    <button
                      type="submit"
                      disabled={isSavingProfile}
                      className="inline-flex items-center justify-center px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors text-sm font-semibold"
                    >
                      {isSavingProfile ? "Saving..." : "Save Profile"}
                    </button>
                  </form>

                  <form onSubmit={handlePasswordSave} className="bg-slate-50 rounded-2xl border border-slate-200 p-6 space-y-5">
                    <div>
                      <h3 className="text-lg font-bold text-slate-800">Change Password</h3>
                      <p className="text-sm text-slate-500 mt-1">Set a new password for your superadmin account.</p>
                    </div>

                    <div className="grid grid-cols-1 gap-4">
                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">New Password</label>
                        <div className="relative">
                          <input
                            type={showNewPassword ? "text" : "password"}
                            name="newPassword"
                            value={passwordForm.newPassword}
                            onChange={handlePasswordFieldChange}
                            required
                            minLength={6}
                            className="w-full px-4 py-2 pr-10 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                            placeholder="Minimum 6 characters"
                          />
                          <button
                            type="button"
                            onClick={() => setShowNewPassword(!showNewPassword)}
                            className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
                          >
                            {showNewPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-sm font-medium text-slate-700 mb-1">Confirm Password</label>
                        <div className="relative">
                          <input
                            type={showConfirmPassword ? "text" : "password"}
                            name="confirmPassword"
                            value={passwordForm.confirmPassword}
                            onChange={handlePasswordFieldChange}
                            required
                            minLength={6}
                            className="w-full px-4 py-2 pr-10 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                            placeholder="Re-enter new password"
                          />
                          <button
                            type="button"
                            onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                            className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-600 transition-colors"
                          >
                            {showConfirmPassword ? <EyeOffIcon size={18} /> : <EyeIcon size={18} />}
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="bg-white rounded-xl border border-amber-200 p-4 text-sm text-amber-700">
                      Your new password will be used the next time you sign in.
                    </div>

                    <button
                      type="submit"
                      disabled={isSavingPassword}
                      className="inline-flex items-center justify-center px-4 py-2 bg-slate-800 text-white rounded-lg hover:bg-slate-900 disabled:opacity-60 disabled:cursor-not-allowed transition-colors text-sm font-semibold"
                    >
                      {isSavingPassword ? "Updating..." : "Update Password"}
                    </button>
                  </form>
                </div>
              </div>
            </div>
          )}

          {/* ─── NEW: Assign Task View ──────────────────────────────────────── */}
          {activeView === "assign-task" && (
            <div className="max-w-3xl mx-auto">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                    <TaskIcon size={24} className="text-blue-600" /> Assign New Task
                  </h2>
                  <p className="text-slate-500 mt-1">Fill in the details to assign a task to a user.</p>
                </div>
                <button
                  onClick={() => handleSetActiveView("assigned-tasks")}
                  className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-semibold text-slate-600 hover:bg-slate-50 shadow-sm flex items-center gap-2"
                >
                  <TaskIcon size={16} /> View Assigned Tasks
                </button>
              </div>

              <div className="bg-white rounded-2xl shadow-sm border border-slate-200 p-8">
                <form onSubmit={handleCreateTask} className="space-y-6">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* Task Title */}
                    <div className="md:col-span-2">
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Task Title <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="text"
                        required
                        value={newTask.title}
                        onChange={(e) => setNewTask((prev) => ({ ...prev, title: e.target.value }))}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                        placeholder="e.g. Build Login Page"
                      />
                    </div>

                    {/* User ID dropdown */}
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        User ID <span className="text-red-500">*</span>
                      </label>
                      <select
                        required
                        value={newTask.userId}
                        onChange={(e) => {
                          const selected = taskUsers.find(
                            (u) => u.username === e.target.value
                          );
                          setNewTask((prev) => ({
                            ...prev,
                            userId: selected ? selected.username : e.target.value,
                            assignedTo: selected ? selected.username : prev.assignedTo,
                            domain: selected ? (selected.domain || selected.Domain || "") : prev.domain,
                            internEmail: selected ? (selected.email || "") : prev.internEmail,
                          }));
                        }}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                      >
                        <option value="">Select User ID</option>
                        {taskUsers.map((u) => (
                          <option key={u.id} value={u.username}>
                            {u.custom_id || u.id} — {u.username}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Assign To dropdown */}
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Assign To <span className="text-red-500">*</span>
                      </label>
                      <select
                        required
                        value={newTask.assignedTo}
                        onChange={(e) => {
                          const selected = taskUsers.find((u) => u.username === e.target.value);
                          setNewTask((prev) => ({
                            ...prev,
                            assignedTo: e.target.value,
                            userId: selected ? selected.username : prev.userId,
                            domain: selected ? (selected.domain || selected.Domain || "") : prev.domain,
                            internEmail: selected ? (selected.email || "") : prev.internEmail,
                          }));
                        }}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                      >
                        <option value="">Select User</option>
                        {taskUsers.map((u) => (
                          <option key={u.id} value={u.username}>
                            {u.username}
                          </option>
                        ))}
                      </select>
                    </div>

                    {/* Intern Email (readonly) */}
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Intern Email
                      </label>
                      <input
                        type="email"
                        readOnly
                        value={newTask.internEmail}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-500 cursor-not-allowed"
                        placeholder="Auto-filled from user"
                      />
                    </div>

                    {/* Domain (readonly) */}
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Domain
                      </label>
                      <input
                        type="text"
                        readOnly
                        value={newTask.domain}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-500 cursor-not-allowed"
                        placeholder="Auto-filled from user"
                      />
                    </div>

                    {/* Deadline */}
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Deadline <span className="text-red-500">*</span>
                      </label>
                      <input
                        type="date"
                        required
                        value={newTask.deadline}
                        onChange={(e) => setNewTask((prev) => ({ ...prev, deadline: e.target.value }))}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                      />
                    </div>

                    {/* Priority */}
                    <div>
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Priority <span className="text-red-500">*</span>
                      </label>
                      <select
                        required
                        value={newTask.priority}
                        onChange={(e) => setNewTask((prev) => ({ ...prev, priority: e.target.value }))}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                      >
                        <option value="Low">Low</option>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Urgent">Urgent</option>
                      </select>
                    </div>

                    {/* Task Description */}
                    <div className="md:col-span-2">
                      <label className="block text-sm font-medium text-slate-700 mb-1">
                        Task Description
                      </label>
                      <textarea
                        rows={4}
                        value={newTask.description}
                        onChange={(e) => setNewTask((prev) => ({ ...prev, description: e.target.value }))}
                        className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50 resize-y"
                        placeholder="Describe the task in detail..."
                      />
                    </div>
                  </div>

                  <div className="flex gap-4 pt-2">
                    <button
                      type="submit"
                      className="px-6 py-2.5 bg-blue-600 text-white font-semibold rounded-lg hover:bg-blue-700 transition-colors shadow-lg shadow-blue-200 flex items-center gap-2"
                    >
                      <TaskIcon size={16} /> Assign Task
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSetActiveView("assigned-tasks")}
                      className="px-6 py-2.5 bg-white border border-slate-200 text-slate-700 font-semibold rounded-lg hover:bg-slate-50 transition-colors"
                    >
                      View Assigned Tasks
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
          {/* ──────────────────────────────────────────────────────────────────── */}

          {/* ─── NEW: Assigned Tasks View ──────────────────────────────────────── */}
          {activeView === "assigned-tasks" && (
            <div className="max-w-6xl mx-auto">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                    <TaskIcon size={24} className="text-blue-600" /> Assigned Tasks
                  </h2>
                  <p className="text-slate-500 mt-1">All tasks assigned to users.</p>
                </div>
                <button
                  onClick={() => handleSetActiveView("assign-task")}
                  className="px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center gap-2 shadow-sm font-semibold text-sm"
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
                          <td colSpan="9" className="p-12 text-center text-slate-400 italic">
                            No assigned tasks found.
                          </td>
                        </tr>
                      ) : (
                        tasks.map((task, idx) => (
                          <tr key={task.id || idx} className="hover:bg-slate-50 transition-colors">
                            <td className="px-6 py-4 font-semibold text-slate-800">{task.title}</td>
                            <td className="px-6 py-4 text-slate-700">{task.assignedTo}</td>
                            <td className="px-6 py-4 text-slate-500 text-xs">{task.internEmail || task.email || "—"}</td>
                            <td className="px-6 py-4">
                              <span className="text-slate-600 text-xs font-medium bg-slate-50 px-2 py-1 rounded border border-slate-100 whitespace-nowrap">
                                {task.domain || "—"}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-700">{task.assignedBy || "—"}</td>
                            <td className="px-6 py-4 text-slate-600 text-sm whitespace-nowrap">
                              {task.assigned_at || task.createdAt ? formatIndianDateTime(task.assigned_at || task.createdAt) : "—"}
                            </td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
                                task.priority === "Urgent" ? "bg-red-100 text-red-700 border-red-200" :
                                task.priority === "High" ? "bg-orange-100 text-orange-700 border-orange-200" :
                                task.priority === "Medium" ? "bg-yellow-100 text-yellow-700 border-yellow-200" :
                                "bg-slate-100 text-slate-600 border-slate-200"
                              }`}>
                                {task.priority}
                              </span>
                            </td>
                            <td className="px-6 py-4 text-slate-600 text-sm">
                              {task.deadline ? task.deadline.split("T")[0] : "—"}
                            </td>
                            <td className="px-6 py-4">
                              <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap ${
                                task.status === "Completed" ? "bg-green-50 text-green-700 border-green-100" :
                                task.status === "In Progress" ? "bg-blue-50 text-blue-700 border-blue-100" :
                                "bg-yellow-50 text-yellow-700 border-yellow-100"
                              }`}>
                                <span className={`w-1.5 h-1.5 rounded-full ${
                                  task.status === "Completed" ? "bg-green-500" :
                                  task.status === "In Progress" ? "bg-blue-500" :
                                  "bg-yellow-500"
                                }`}></span>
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
          )}
          {/* ──────────────────────────────────────────────────────────────────── */}

        </main>

        {/* Sidebar Overlay for Mobile */}
        <button
          onClick={() => setSidebarOpen(false)}
          className={`fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-20 md:hidden transition-opacity ${sidebarOpen ? "opacity-100" : "opacity-0 pointer-events-none"}`}
        ></button>

        {/* Report Preview Modal */}
        {selectedReport && (
          <ReportDetailsModal
            report={selectedReport}
            onClose={() => setSelectedReport(null)}
          />
        )}
      </div>
    </div>
  );
};

// --- Components ---

//Admin Form (For Creating New Admin)
const CreateAdminForm = ({ onViewList, initialData }) => {
  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    password: "",
    adminId: "",
    role: "admin",
    Domain: "",
    designation: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (initialData) {
      setFormData({
        fullName: initialData.username || "",
        email: initialData.email || "",
        password: "",
        adminId: initialData.custom_id || "",
        role: initialData.role || "",
        Domain: initialData.domain || initialData.Domain || "",
        designation: initialData.designation || "",
      });
    } else {
      setFormData({
        fullName: "",
        email: "",
        password: "",
        adminId: "",
        role: "admin",
        Domain: "",
        designation: "",
      });
    }
  }, [initialData]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => {
      const updated = { ...prev, [name]: value };
      if (name === "designation" && value === "Mentor") {
        updated.role = "mentor";
      } else if (name === "designation" && value !== "Mentor") {
        updated.role = "admin";
      }
      return updated;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      const formattedData = {
        ...formData,
        fullName: toTitleCase(formData.fullName),
        Domain: toTitleCase(formData.Domain),
      };

      const url = initialData
        ? `${API_BASE_URL}/api/admins/${initialData.id}`
        : `${API_BASE_URL}/api/admins`;
      const response = await fetchWithSession(url, {
        method: initialData ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(formattedData),
      });

      if (response.ok) {
        alert(`Admin ${initialData ? 'updated' : 'created'} successfully!`);
        onViewList();
      } else {
        const errorData = await response.json();
        alert(`Error: ${errorData.error || `Failed to ${initialData ? 'update' : 'create'} admin`}`);
      }
    } catch (error) {
      console.error(`Error ${initialData ? 'updating' : 'creating'} admin:`, error);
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
          <h2 className="text-2xl font-bold text-slate-800">
            {initialData ? "Edit Admin" : "Create New Admin"}
          </h2>
          <p className="text-slate-500">
            {initialData ? "Update administrator details." : "Add a new administrator to the system."}
          </p>
        </div>
        <button
          onClick={onViewList}
          className="text-blue-600 hover:text-blue-700 font-medium flex items-center gap-2"
        >
          <UsersIcon size={18} /> View All Admins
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
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                placeholder="e.g. John Doe"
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
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                placeholder="e.g. john@company.com"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                ID
              </label>
              <input
                type="text"
                name="adminId"
                value={formData.adminId}
                onChange={handleChange}
                required
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                placeholder="e.g. NN/IN/XX/XXXX"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Designation
              </label>
              <select
                name="designation"
                value={formData.designation}
                onChange={handleChange}
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
              >
                <option value="Select Designation">Select Designation</option>
                <option value="Intern Head">Intern Head</option>
                <option value="Mentor">Mentor</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Domain
              </label>
              <input
                type="text"
                name="Domain"
                value={formData.Domain}
                onChange={handleChange}
                required
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                placeholder="e.g. IT Security"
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
              className="w-full px-4 py-2 pr-10 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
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
              className={`px-6 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-lg shadow-blue-200 ${isSubmitting ? "opacity-70 cursor-not-allowed" : ""}`}
            >
              {isSubmitting ? (initialData ? "Updating..." : "Creating...") : (initialData ? "Update Admin" : "Create Admin")}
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

//User Form (For Creating New User)
const CreateUserForm = ({ onViewList, initialData }) => {
  const [formData, setFormData] = useState({
    fullName: "",
    email: "",
    password: "",
    userId: "",
    role: "User",
    Domain: "",
    designation: "",
    status: "",
  });
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (initialData) {
      setFormData({
        fullName: initialData.username || "",
        email: initialData.email,
        password: "",
        userId: initialData.custom_id || "",
        role: initialData.role || "User",
        Domain: initialData.domain || initialData.Domain || "",
        designation: initialData.designation || "",
        status: initialData.status || "Offline",
      });
    } else {
      setFormData({
        fullName: "",
        email: "",
        password: "",
        userId: "",
        role: "User",
        Domain: "",
        designation: "",
        status: "Offline",
      });
    }
  }, [initialData]);

  const handleChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => {
      const updated = { ...prev, [name]: value };
      if (name === "designation") {
        if (value === "Mentor") {
          updated.role = "mentor";
        } else {
          updated.role = "User";
        }
      }
      return updated;
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSubmitting(true);

    try {
      const formattedData = {
        ...formData,
        fullName: toTitleCase(formData.fullName),
        Domain: toTitleCase(formData.Domain),
      };

      const url = initialData
        ? `${API_BASE_URL}/api/users/${initialData.id}`
        : `${API_BASE_URL}/api/users`;
      const response = await fetchWithSession(url, {
        method: initialData ? "PUT" : "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(formattedData),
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
          className="text-blue-600 hover:text-blue-700 font-medium flex items-center gap-2"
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
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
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
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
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
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                placeholder="e.g. NN/IN/XX/XXXX"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Designation
              </label>
              <select
                name="designation"
                value={formData.designation}
                onChange={handleChange}
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
              >
                <option value="">Select Designation</option>
                <option>Intern</option>
                <option>Trainee</option>
                <option>Employee</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium text-slate-700 mb-1">
                Domain
              </label>
              <input
                type="text"
                name="Domain"
                value={formData.Domain}
                onChange={handleChange}
                required
                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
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
              className="w-full px-4 py-2 pr-10 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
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
              className={`px-6 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-lg shadow-blue-200 ${isSubmitting ? "opacity-70 cursor-not-allowed" : ""}`}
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

// Admin List Component
const AdminList = ({ onCreateNew, onEdit, currentUser, showDeactivated }) => {
  const [admins, setAdmins] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [adminsPage, setAdminsPage] = useState(1);

  useEffect(() => {
    fetchAdmins();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  useEffect(() => {
    setAdminsPage(1);
  }, [admins.length, debouncedSearchQuery]);

  const fetchAdmins = () => {
    fetchWithSession(`${API_BASE_URL}/api/admins`)
      .then((res) => res.json())
      .then((data) => {
        const adminDomain = currentUser?.domain;
        const adminRole = currentUser?.role;
        const isSpecialDomain = !adminDomain || adminDomain === 'xyz' || adminDomain === 'Admin' || adminDomain === 'Super Admin' || adminDomain === 'Management' || (adminRole && adminRole.toLowerCase().includes('super'));
        let filtered = isSpecialDomain ? data : data.filter(a => (a.domain || a.Domain) === adminDomain);
        
        if (showDeactivated) {
          filtered = filtered.filter(a => a.status === "Deactivated");
        } else {
          filtered = filtered.filter(a => a.status !== "Deactivated");
        }
        setAdmins(filtered);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch admins:", err);
        setAdmins([]);
        setLoading(false);
      });
  };

  const handleToggleDeactivate = async (adminId, username, currentStatus) => {
    const newStatus = currentStatus === "Deactivated" ? "Offline" : "Deactivated";
    if (!confirm(`Are you sure you want to ${newStatus === "Deactivated" ? "deactivate" : "activate"} admin "${username}"?`)) {
      return;
    }

    try {
      const response = await fetchWithSession(`${API_BASE_URL}/api/admins/${adminId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });

      if (response.ok) {
        alert(`Admin ${newStatus === "Deactivated" ? "deactivated" : "activated"} successfully!`);
        fetchAdmins();
      } else {
        const errorData = await response.json();
        alert(`Error: ${errorData.error || "Failed to update admin status"}`);
      }
    } catch (error) {
      console.error("Error updating admin status:", error);
      alert("Failed to connect to the server. Please try again later.");
    }
  };

  const filteredAdmins = admins.filter(admin => {
    const query = debouncedSearchQuery.toLowerCase();
    const nameMatch = (admin.username || "").toLowerCase().includes(query);
    const emailMatch = (admin.email || "").toLowerCase().includes(query);
    const idMatch = (admin.custom_id || String(admin.id) || "").toLowerCase().includes(query);
    return nameMatch || emailMatch || idMatch;
  });

  const adminsTotalPages = Math.max(1, Math.ceil(filteredAdmins.length / USERS_PAGE_SIZE));
  const normalizedAdminsPage = Math.min(adminsPage, adminsTotalPages);
  const paginatedAdmins = filteredAdmins.slice(
    (normalizedAdminsPage - 1) * USERS_PAGE_SIZE,
    normalizedAdminsPage * USERS_PAGE_SIZE
  );

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">{showDeactivated ? "Deactivated Admins" : "Manage Admins"}</h2>
          <p className="text-slate-500">
            {showDeactivated ? "View and manage deactivated system administrators." : "View and manage system administrators."}
          </p>
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
          <div className="relative w-full sm:w-64">
            <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
              <SearchIcon size={16} className="text-slate-400" />
            </div>
            <input
              type="text"
              placeholder="Search name, email, or ID..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="block w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg leading-5 bg-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 sm:text-sm shadow-sm"
            />
          </div>
          <button
            onClick={onCreateNew}
            className="px-4 py-2 w-full sm:w-auto bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 shadow-sm whitespace-nowrap"
          >
            <UserPlusIcon size={18} /> Add New Admin
          </button>
        </div>
      </div>

      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
            <tr>
              <th className="px-6 py-4">ID</th>
              <th className="px-6 py-4 w-full whitespace-nowrap">Admin Name</th>
              <th className="px-6 py-4">Email</th>
              <th className="px-6 py-4">Role</th>
              <th className="px-6 py-4">Domain</th>
              <th className="px-6 py-4">Designation</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan="8" className="p-4 text-center">
                  Loading...
                </td>
              </tr>
            ) : filteredAdmins.length === 0 ? (
              <tr>
                <td colSpan="8" className="p-4 text-center">
                  {searchQuery ? "No matching admins found." : "No admins found."}
                </td>
              </tr>
            ) : (
              paginatedAdmins.map((admin) => (
                <AdminRow
                  key={admin.id}
                  userId={admin.custom_id}
                  name={admin.username}
                  designation={admin.designation}
                  domain={admin.domain || "N/A"}
                  status={admin.status}
                  email={admin.email}
                  role={admin.role}
                  onEdit={() => onEdit(admin)}
                  onToggleDeactivate={() => handleToggleDeactivate(admin.id, admin.username, admin.status)}
                />
              ))
            )}
          </tbody>
        </table>
    <PaginationControls
      currentPage={normalizedAdminsPage}
      totalItems={filteredAdmins.length}
      pageSize={USERS_PAGE_SIZE}
      onPageChange={setAdminsPage}
    />
      </div>
    </div>
  );
};

// User List Component
const UserList = ({ onCreateNew, onEdit, currentUser, handleOpenUserProfile, showDeactivated }) => {
  const [users, setUsers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [domainFilter, setDomainFilter] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");
  const [usersPage, setUsersPage] = useState(1);

  const uniqueDomains = Array.from(new Set(users.map(u => u.domain || u.Domain).filter(Boolean))).sort();
  const displayedUsers = domainFilter ? users.filter(u => (u.domain || u.Domain) === domainFilter) : users;

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearchQuery(searchQuery);
    }, 400);
    return () => clearTimeout(timer);
  }, [searchQuery]);

  const filteredUsers = displayedUsers.filter(user => {
    const query = debouncedSearchQuery.toLowerCase();
    const nameMatch = (user.username || "").toLowerCase().includes(query);
    const emailMatch = (user.email || "").toLowerCase().includes(query);
    const idMatch = (user.custom_id || String(user.id) || "").toLowerCase().includes(query);
    return nameMatch || emailMatch || idMatch;
  });

  useEffect(() => {
    setUsersPage(1);
  }, [users.length, debouncedSearchQuery, domainFilter]);

  const usersTotalPages = Math.max(1, Math.ceil(filteredUsers.length / USERS_PAGE_SIZE));
  const normalizedUsersPage = Math.min(usersPage, usersTotalPages);
  const paginatedUsers = filteredUsers.slice(
    (normalizedUsersPage - 1) * USERS_PAGE_SIZE,
    normalizedUsersPage * USERS_PAGE_SIZE
  );

  useEffect(() => {
    fetchUsers();
  }, []);

  const fetchUsers = () => {
    fetchWithSession(`${API_BASE_URL}/api/users?role=User`)
      .then((res) => res.json())
      .then((data) => {
        const adminDomain = currentUser?.domain;
        const adminRole = currentUser?.role;
        const isSpecialDomain = !adminDomain || adminDomain === 'xyz' || adminDomain === 'Admin' || adminDomain === 'Super Admin' || adminDomain === 'Management' || (adminRole && adminRole.toLowerCase().includes('super'));
        let filtered = isSpecialDomain ? data : data.filter(u => (u.domain || u.Domain) === adminDomain);
        
        if (showDeactivated) {
          filtered = filtered.filter(u => u.status === "Deactivated");
        } else {
          filtered = filtered.filter(u => u.status !== "Deactivated");
        }
        setUsers(filtered);
        setLoading(false);
      })
      .catch((err) => {
        console.error("Failed to fetch users:", err);
        setUsers([]);
        setLoading(false);
      });
  };

  const handleToggleDeactivate = async (userId, username, currentStatus) => {
    const newStatus = currentStatus === "Deactivated" ? "Offline" : "Deactivated";
    if (!confirm(`Are you sure you want to ${newStatus === "Deactivated" ? "deactivate" : "activate"} user "${username}"?`)) {
      return;
    }

    try {
      const response = await fetchWithSession(`${API_BASE_URL}/api/users/${userId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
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

  return (
    <div className="max-w-6xl mx-auto">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h2 className="text-2xl font-bold text-slate-800">{showDeactivated ? "Deactivated Users" : "Manage Users"}</h2>
          <p className="text-slate-500">{showDeactivated ? "View and manage deactivated system users." : "View and manage system users."}</p>
        </div>
        <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
          <select
            value={domainFilter}
            onChange={(e) => setDomainFilter(e.target.value)}
            className="w-full sm:w-auto px-3 py-2 bg-white border border-slate-200 rounded-lg text-sm text-slate-700 font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-sm"
          >
            <option value="">All Domains</option>
            {uniqueDomains.map(d => (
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
              className="block w-full pl-9 pr-3 py-2 border border-slate-200 rounded-lg leading-5 bg-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 sm:text-sm shadow-sm"
            />
          </div>
          <button
            onClick={onCreateNew}
            className="px-4 py-2 w-full sm:w-auto bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors flex items-center justify-center gap-2 shadow-sm whitespace-nowrap"
          >
            <UserPlusIcon size={18} /> Add New User
          </button>
        </div>
      </div>
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
            <tr>
              <th className="px-6 py-4">ID</th>
              <th className="px-6 py-4 w-full whitespace-nowrap">User Name</th>
              <th className="px-6 py-4">Email</th>
              <th className="px-6 py-4">Role</th>
              <th className="px-6 py-4">Domain</th>
              <th className="px-6 py-4">Designation</th>
              <th className="px-6 py-4">Status</th>
              <th className="px-6 py-4 text-center">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-sm">
            {loading ? (
              <tr>
                <td colSpan="8" className="p-4 text-center text-slate-400">
                  <div className="flex items-center justify-center gap-2">
                    <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin"></div>
                    Loading users...
                  </div>
                </td>
              </tr>
            ) : filteredUsers.length === 0 ? (
              <tr>
                <td colSpan="8" className="p-12 text-center text-slate-400 italic">
                  {searchQuery ? "No matching users found." : (showDeactivated ? "No deactivated users found." : "No users found in the system.")}
                </td>
              </tr>
            ) : (
              paginatedUsers.map((user) => (
                <UserRow
                  key={user.id}
                  id={user.id}
                  userId={user.custom_id || user.id}
                  name={user.username}
                  designation={user.designation}
                  domain={user.domain || "N/A"}
                  status={user.status}
                  email={user.email}
                  role={user.role}
                  onEdit={() => onEdit(user)}
                  onToggleDeactivate={() => handleToggleDeactivate(user.id, user.username, user.status)}
                  handleOpenUserProfile={handleOpenUserProfile}
                />
              ))
            )}
          </tbody>
        </table>
        <PaginationControls
          currentPage={normalizedUsersPage}
          totalItems={filteredUsers.length}
          pageSize={USERS_PAGE_SIZE}
          onPageChange={setUsersPage}
        />
      </div>
    </div>
  );
};

// User Row
const UserRow = ({ id, userId, name, email, role, domain, designation, status, onEdit, onToggleDeactivate, handleOpenUserProfile }) => {
  return (
  <tr className="hover:bg-slate-50 transition-colors group border-b border-slate-100 last:border-0">
    <td className="px-6 py-4 font-mono text-xs text-slate-800">
      {userId}
    </td>
    <td className="px-6 py-4 text-slate-600 font-bold w-full whitespace-nowrap">{name}</td>
    <td className="px-6 py-4 text-slate-600 text-xs font-medium">{email}</td>
    <td className="px-6 py-4">
      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${(role || "").toLowerCase().includes('mentor') ? 'bg-amber-100 text-amber-700 border-amber-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
        {role}
      </span>
    </td>
    <td className="px-6 py-4 text-slate-600 text-sm min-w-50">{domain}</td>
    <td className="px-6 py-4 text-slate-600 text-sm font-medium">{designation}</td>
    <td className="px-6 py-4">
      <div className={`flex items-center gap-2 px-2 py-1 rounded-md w-fit ${status === "Online" ? "bg-green-50 text-green-700 border border-green-100" : status === "Deactivated" ? "bg-red-50 text-red-700 border border-red-100" : "bg-slate-50 text-slate-600 border border-slate-100"}`}>
        <span className={`w-1.5 h-1.5 rounded-full ${status === 'Online' ? "bg-green-500" : status === "Deactivated" ? "bg-red-500" : "bg-slate-400"}`}></span>
        <span className="text-xs font-bold">{status === "Online" ? "Online" : status === "Deactivated" ? "Deactivated" : "Offline"}</span>
      </div>
    </td>
    <td className="px-6 py-4 text-right">
      <div className="flex items-center justify-end gap-2">
        <button
          onClick={onEdit}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 hover:text-blue-700 rounded-lg transition-all text-xs font-bold border border-blue-100 shadow-sm"
          title="Edit User"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
          Edit
        </button>
        <button
          onClick={() => handleOpenUserProfile({ username: name, email, domain, designation, role, custom_id: userId, id: id })}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-green-50 text-green-600 hover:bg-green-100 hover:text-green-700 rounded-lg transition-all text-xs font-bold border border-green-100 shadow-sm"
          title="View Activity"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline></svg>
          Activity
        </button>
        <button
          onClick={onToggleDeactivate}
          className={`flex items-center gap-1.5 px-3 py-1.5 ${status === "Deactivated" ? "bg-emerald-50 text-emerald-600 hover:bg-emerald-100 hover:text-emerald-700 border-emerald-100" : "bg-orange-50 text-orange-600 hover:bg-orange-100 hover:text-orange-700 border-orange-100"} rounded-lg transition-all text-xs font-bold border shadow-sm`}
          title={status === "Deactivated" ? "Activate User" : "Deactivate User"}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {status === "Deactivated" ? (
              <>
                <polyline points="20 6 9 17 4 12"></polyline>
              </>
            ) : (
              <>
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="15" y1="9" x2="9" y2="15"></line>
                <line x1="9" y1="9" x2="15" y2="15"></line>
              </>
            )}
          </svg>
          {status === "Deactivated" ? "Activate" : "Deactivate"}
        </button>
      </div>
    </td>
  </tr>
  );
};

// Admin Row
const AdminRow = ({ userId, name, role, designation, domain, status, email, onEdit, onToggleDeactivate }) => (
  <tr className="hover:bg-slate-50 transition-colors group border-b border-slate-100 last:border-0">
    <td className="px-6 py-4 font-mono text-xs text-slate-800">
      {userId}
    </td>
    <td className="px-6 py-4 text-slate-600 font-bold w-full whitespace-nowrap">{name}</td>
    <td className="px-6 py-4 text-slate-500 text-xs">{email}</td>
    <td className="px-6 py-4">
      <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide ${(role || '').toLowerCase().includes('super') ? 'bg-indigo-100 text-indigo-700 border border-indigo-200' :
        (role || '').toLowerCase().includes('admin') ? 'bg-blue-100 text-blue-700 border border-blue-200' :
          'bg-amber-100 text-amber-700 border border-amber-200'
        }`}>
        {role}
      </span>
    </td>
    <td className="px-6 py-4 text-slate-600 text-sm min-w-50">{domain}</td>
    <td className="px-6 py-4 text-slate-600 text-sm">{designation}</td>
    <td className="px-6 py-4">
      <div className={`flex items-center gap-2 px-2 py-1 rounded-md w-fit ${status === "Online" ? "bg-green-50 text-green-700 border border-green-100" : status === "Deactivated" ? "bg-red-50 text-red-700 border border-red-100" : "bg-slate-50 text-slate-600 border border-slate-100"}`}>
        <span className={`w-1.5 h-1.5 rounded-full ${status === "Online" ? "bg-green-500" : status === "Deactivated" ? "bg-red-500" : "bg-slate-400"}`}></span>
        <span className="text-xs font-bold">{status === "Online" ? "Online" : status === "Deactivated" ? "Deactivated" : "Offline"}</span>
      </div>
    </td>
    <td className="px-6 py-4 text-right">
      <div className="flex items-center justify-end gap-2">
        <button
          onClick={onEdit}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-50 text-blue-600 hover:bg-blue-100 hover:text-blue-700 rounded-lg transition-all text-xs font-bold border border-blue-100 shadow-sm"
          title="Edit User"
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"></path><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"></path></svg>
          Edit
        </button>
        <button
          onClick={onToggleDeactivate}
          className={`flex items-center gap-1.5 px-3 py-1.5 ${status === "Deactivated" ? "bg-emerald-50 text-emerald-600 hover:bg-emerald-100 hover:text-emerald-700 border-emerald-100" : "bg-orange-50 text-orange-600 hover:bg-orange-100 hover:text-orange-700 border-orange-100"} rounded-lg transition-all text-xs font-bold border shadow-sm`}
          title={status === "Deactivated" ? "Activate Admin" : "Deactivate Admin"}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {status === "Deactivated" ? (
              <>
                <polyline points="20 6 9 17 4 12"></polyline>
              </>
            ) : (
              <>
                <circle cx="12" cy="12" r="10"></circle>
                <line x1="15" y1="9" x2="9" y2="15"></line>
                <line x1="9" y1="9" x2="15" y2="15"></line>
              </>
            )}
          </svg>
          {status === "Deactivated" ? "Activate" : "Deactivate"}
        </button>
      </div>
    </td>
  </tr>
);

// Log Audit Row Component
const LogAuditRow = ({
  id,
  timestamp,
  login_time,
  logout_time,
  username,
  designation,
  email,
  domain,
  role,
  action,
  idle_time,
  user_status,
  onSelectUser,
  onSelectStatus,
}) => {
  const displayDate = login_time || logout_time || timestamp
    ? formatIndianDate(login_time || logout_time || timestamp)
    : "—";

  const hasLoginTime = login_time && login_time !== 'NULL' && String(login_time).trim();
  const hasLogoutTime = logout_time && logout_time !== 'NULL' && String(logout_time).trim();
  const actionText = String(action || "").trim().toLowerCase();
  const isLoginAction =
    actionText.includes("login") ||
    actionText.includes("log in") ||
    actionText.includes("logged in");
  const isLogoutAction =
    actionText.includes("logout") ||
    actionText.includes("log out") ||
    actionText.includes("logged out") ||
    actionText.includes("session completed") ||
    actionText.includes("session end");
  const isOpenLoginRow = hasLoginTime && !hasLogoutTime && (isLoginAction || !actionText);

  const displayLoginTime = hasLoginTime
    ? formatIndianDateTime(login_time)
    : null;

  const displayLogoutTime = hasLogoutTime
    ? formatIndianDateTime(logout_time)
    : null;

  const status = user_status === "Deactivated"
    ? "Deactivated"
    : user_status === "Online" || isOpenLoginRow
      ? "Online"
      : "Offline";
  const displayAction = hasLogoutTime || isLogoutAction
    ? "logout"
    : isOpenLoginRow || isLoginAction
      ? "login"
      : (action || "activity");
  const loginTimeBadgeClass = status === "Online"
    ? "bg-green-50 text-green-700 border-green-100"
    : "bg-slate-50 text-slate-600 border-slate-100";
  const loginTimeDotClass = status === "Online" ? "bg-green-500 animate-pulse" : "bg-slate-400";

  return (
    <tr className="hover:bg-slate-50 transition-colors border-b border-slate-100 last:border-0 group">
      <td className="px-8 py-5 font-mono text-xs text-slate-400 group-hover:text-slate-600 transition-colors">
        #{id}
      </td>

      <td className="px-6 py-5 text-sm text-slate-600 font-semibold">{displayDate}</td>

      <td className="px-6 py-4">
        {displayLoginTime ? (
          <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-md text-xs font-bold border whitespace-nowrap ${loginTimeBadgeClass}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${loginTimeDotClass}`}></span>
            {displayLoginTime}
          </span>
        ) : (
          <span className="text-slate-300 text-xs">—</span>
        )}
      </td>

      <td className="px-6 py-4">
        {displayLogoutTime ? (
          <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-red-50 text-red-700 text-xs font-bold border border-red-100 whitespace-nowrap">
            <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
            {displayLogoutTime}
          </span>
        ) : (
          <span className="text-slate-300 text-xs">—</span>
        )}
      </td>

      <td className="px-6 py-4">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-full bg-slate-100 flex items-center justify-center text-[11px] font-bold text-slate-500 uppercase border border-slate-200">
            {(username || '?').charAt(0)}
          </div>
          <button
            type="button"
            onClick={onSelectUser}
            disabled={!onSelectUser}
            className={`font-bold text-xs whitespace-nowrap transition-colors ${
              onSelectUser
                ? "text-slate-800 hover:text-blue-600"
                : "text-slate-800 cursor-default"
            }`}
          >
            {username || 'N/A'}
          </button>
        </div>
      </td>

      <td className="px-6 py-4 text-slate-600 text-xs font-medium">{designation || 'N/A'}</td>

      <td className="px-6 py-4 text-slate-500 text-xs">{email || '—'}</td>

      <td className="px-6 py-4">
        <span className="text-slate-600 text-xs font-medium bg-slate-50 px-3 py-1.5 rounded-md border border-slate-100 whitespace-nowrap">
          {domain || '—'}
        </span>
      </td>

      <td className="px-6 py-4">
        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${
          (role || '').toLowerCase().includes('super') ? 'bg-indigo-50 text-indigo-700 border-indigo-100' :
          (role || '').toLowerCase().includes('admin') ? 'bg-blue-50 text-blue-700 border-blue-100' :
          'bg-slate-50 text-slate-600 border-slate-100'
        }`}>
          {role || '—'}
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
        } ${onSelectStatus ? "hover:ring-2 hover:ring-blue-100 cursor-pointer" : "cursor-default"}`}
        >
          <span className={`w-1.5 h-1.5 rounded-full ${
            status === 'Online' ? 'bg-green-500' :
            'bg-red-500'
          }`}></span>
          {status}
        </button>
      </td>

      <td className="px-6 py-4">
        <span className={`text-xs font-semibold px-2 py-1 rounded border whitespace-nowrap ${displayAction.toLowerCase() === 'login' ? 'bg-green-50 text-green-700 border-green-100' : 'bg-slate-100 text-slate-700 border-slate-200'}`}>
          {displayAction}
        </span>
      </td>

      <td className="px-6 py-4">
        <span className="text-slate-700 text-xs font-semibold bg-amber-50 px-2 py-1 rounded border border-amber-100 whitespace-nowrap">
          {formatIdleTime(idle_time)}
        </span>
      </td>
  </tr>
);
};

const UserAuditProfile = ({ profile, logs, onBack }) => {
  const [timelinePage, setTimelinePage] = useState(1);
  const [auditDateFilter, setAuditDateFilter] = useState("");
  const userHistoryLogs = (logs || [])
    .filter((log) =>
      log.username?.trim().toLowerCase() === profile.username?.trim().toLowerCase()
    )
    .sort((a, b) => getIndianDateTimeMs(getLogPrimaryDateValue(b)) - getIndianDateTimeMs(getLogPrimaryDateValue(a)));
  const internId =
    profile.custom_id ||
    profile.userId ||
    userHistoryLogs.find((log) => log.custom_id)?.custom_id ||
    "—";
  const filteredHistoryLogs = auditDateFilter
    ? userHistoryLogs.filter((log) => getDateInputValue(getLogPrimaryDateValue(log)) === auditDateFilter)
    : userHistoryLogs;
  const selectedDateLabel = auditDateFilter
    ? (filteredHistoryLogs[0] ? getLogDateKey(filteredHistoryLogs[0]) : auditDateFilter)
    : "All dates";

  const loginCandidates = filteredHistoryLogs
    .map((log) => log.login_time)
    .filter((value) => value && value !== "NULL");
  const logoutCandidates = filteredHistoryLogs
    .map((log) => log.logout_time || ((log.action || "").toLowerCase().includes("logout") ? (log.timestamp || log.login_time) : null))
    .filter((value) => value && value !== "NULL");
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
          <p className="text-sm text-slate-500 mt-1">{profile.domain} • {profile.designation}  </p>
          <p className="text-sm text-slate-500">Intern ID: {internId}</p>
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
        <AuditSummaryCard title="Intern ID" value={internId} tone="slate" />
        <AuditSummaryCard title="History" value={selectedDateLabel} tone="slate" />
        <AuditSummaryCard title="First Login" value={firstLogin ? formatIndianDateTime(firstLogin) : "—"} tone="green" />
        <AuditSummaryCard title="Last Logout" value={lastLogout ? formatIndianDateTime(lastLogout) : "—"} tone="red" />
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
                      {getLogDateKey(log) || "—"}
                    </td>
                    <td className="px-6 py-4 text-xs font-semibold text-green-700">
                      {log.login_time ? formatIndianDateTime(log.login_time) : "—"}
                    </td>
                    <td className="px-6 py-4 text-xs font-semibold text-red-700">
                      {log.logout_time ? formatIndianDateTime(log.logout_time) : "—"}
                    </td>
                    <td className="px-6 py-4">
                      <span className="text-slate-700 text-xs font-semibold bg-slate-100 px-2 py-1 rounded border border-slate-200 whitespace-nowrap">
                        {log.action || "—"}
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
    tone === "green"
      ? "bg-green-50 border-green-100 text-green-700"
      : tone === "red"
        ? "bg-red-50 border-red-100 text-red-700"
        : tone === "amber"
          ? "bg-amber-50 border-amber-100 text-amber-700"
          : "bg-slate-50 border-slate-200 text-slate-700";

  return (
    <div className={`rounded-2xl border p-4 ${toneClass}`}>
      <p className="text-xs font-bold uppercase tracking-wide opacity-80">{title}</p>
      <p className="mt-2 text-sm font-bold break-words">{value}</p>
    </div>
  );
};

// Helper to capitalize first letter of each word
const toTitleCase = (str) => {
  if (!str) return "";
  return str
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
};

const SidebarItem = ({
  icon,
  label,
  active,
  activeBgColor,
  hasSubmenu,
  isOpen,
  onClick,
  children,
}) => {
  const baseClasses =
    "flex items-center justify-between px-3 py-2.5 rounded-lg transition-all duration-200 cursor-pointer group";
  const activeClasses = active
    ? (activeBgColor || "bg-blue-600 text-white shadow-lg shadow-blue-200")
    : "text-slate-600 hover:bg-blue-50 hover:text-blue-600";

  return (
    <div>
      <div className={`${baseClasses} ${activeClasses} mb-1`} onClick={onClick}>
        <div className="flex items-center gap-3">
          <span className={`${active ? "text-white" : "text-slate-500 group-hover:text-blue-600"} transition-colors`}>{icon}</span>
          <span className="text-sm">{label}</span>
        </div>
        {hasSubmenu && (
          <ChevronDownIcon
            size={14}
            className={`text-slate-400 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        )}
      </div>
      {isOpen && children}
    </div>
  );
};

const StatsCard = ({ title, value, icon, color, subtext }) => (
  <div
    className={`p-6 rounded-2xl shadow-lg ${color} text-white flex items-center justify-between relative overflow-hidden group hover:scale-[1.02] transition-transform`}
  >
    <div className="absolute -right-6 -top-6 w-24 h-24 bg-white/10 rounded-full blur-xl group-hover:bg-white/20 transition-all"></div>

    <div className="relative z-10">
      <div className="flex items-center gap-3 mb-2">
        <div className="p-2 bg-white/20 rounded-lg backdrop-blur-sm">
          {icon}
        </div>
        <span className="text-3xl font-bold">{value}</span>
      </div>
      <p className="text-blue-100 text-sm font-medium">{subtext}</p>
    </div>
  </div>
);

const FolderCard = ({ title, icon, color = "yellow", onClick }) => {
  const colors = {
    yellow: "bg-yellow-50 border-yellow-200 text-yellow-700",
    blue: "bg-blue-50 border-blue-200 text-blue-700",
    indigo: "bg-indigo-50 border-indigo-200 text-indigo-700",
  };

  return (
    <div
      onClick={onClick}
      className={`rounded-xl border-2 p-4 flex items-center gap-4 cursor-pointer hover:shadow-md transition-all ${colors[color] || colors.yellow}`}
    >
      <div className="w-12 h-12 bg-white rounded-lg flex items-center justify-center shadow-sm border border-slate-100">
        {icon}
      </div>
      <span className="font-bold text-sm">{title}</span>
    </div>
  );
};

// --- Icons (Inline SVGs) ---
const HomeIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>
    <polyline points="9 22 9 12 15 12 15 22"></polyline>
  </svg>
);
const UsersIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
    <circle cx="9" cy="7" r="4"></circle>
    <path d="M23 21v-2a4 4 0 0 0-3-3.87"></path>
    <path d="M16 3.13a4 4 0 0 1 0 7.75"></path>
  </svg>
);
const UserPlusIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path>
    <circle cx="8.5" cy="7" r="4"></circle>
    <line x1="20" y1="8" x2="20" y2="14"></line>
    <line x1="23" y1="11" x2="17" y2="11"></line>
  </svg>
);
const SettingsIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="12" cy="12" r="3"></circle>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"></path>
  </svg>
);
const FileTextIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path>
    <polyline points="14 2 14 8 20 8"></polyline>
    <line x1="16" y1="13" x2="8" y2="13"></line>
    <line x1="16" y1="17" x2="8" y2="17"></line>
    <polyline points="10 9 9 9 8 9"></polyline>
  </svg>
);
const SearchIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="11" cy="11" r="8"></circle>
    <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
  </svg>
);
const BellIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path>
    <path d="M13.73 21a2 2 0 0 1-3.46 0"></path>
  </svg>
);
const MenuIcon = ({ size = 24, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <line x1="3" y1="12" x2="21" y2="12"></line>
    <line x1="3" y1="6" x2="21" y2="6"></line>
    <line x1="3" y1="18" x2="21" y2="18"></line>
  </svg>
);
const ShieldIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
  </svg>
);
const ActivityIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="22 12 18 12 15 21 9 3 6 12 2 12"></polyline>
  </svg>
);
const LogOutIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path>
    <polyline points="16 17 21 12 16 7"></polyline>
    <line x1="21" y1="12" x2="9" y2="12"></line>
  </svg>
);
const ChevronDownIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="6 9 12 15 18 9"></polyline>
  </svg>
);
const ChevronLeftIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="15 18 9 12 15 6"></polyline>
  </svg>
);
const HelpCircleIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="12" cy="12" r="10"></circle>
    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"></path>
    <line x1="12" y1="17" x2="12.01" y2="17"></line>
  </svg>
);
const ClockIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <circle cx="12" cy="12" r="10"></circle>
    <polyline points="12 6 12 12 16 14"></polyline>
  </svg>
);
const EyeIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
);
const EyeOffIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line></svg>
);

const NovanectarLogo = ({ size = "normal", className = "" }) => {
  const isLarge = size === "large";
  return (
    <img
      src={logo}
      alt="Novanectar Logo"
      className={`${isLarge ? "h-16" : "h-10"} w-auto object-contain ${className}`}
    />
  );
};

const MonitorIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect>
    <line x1="8" y1="21" x2="16" y2="21"></line>
    <line x1="12" y1="17" x2="12" y2="21"></line>
  </svg>
);
const PaperclipIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48"></path>
  </svg>
);

const PrintIcon = ({ size = 20, className = "" }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
    <polyline points="6 9 6 2 18 2 18 9"></polyline>
    <path d="M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"></path>
    <rect x="6" y="14" width="12" height="8"></rect>
  </svg>
);

// Report Details Modal after clicking on view
const ReportDetailsModal = ({ report, onClose }) => {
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

  const isWeeklyReport = report.type?.toLowerCase() === 'weekly' || report.id?.startsWith('WR') || report.weeklySummary !== undefined;

  if (isWeeklyReport) {
    const reportDataMappings = parsedTasks || [1, 2, 3, 4, 5, 6].map((dayCode) => ({
         day: dayCode,
         dayName: ['saturday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday'][dayCode-1],
         date: 'dd/mm/yy',
         tasks: dayCode === 1 ? report.reportContent : "Task 1: \nTask 2: \nTask 3: "
    }));

    return (
        <div className="fixed inset-0 z-100 flex items-start py-4 justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
            <div className="bg-white w-full max-w-[210mm] min-h-[297mm] shadow-2xl rounded-xl relative flex flex-col my-8 origin-top scale-95 animate-in zoom-in-95 duration-300">
                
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

                <div className="flex-1 p-[20mm] bg-white print:p-0 text-slate-800 text-sm font-sans mx-auto w-full max-w-[190mm]">
                    
                    <div className="flex justify-center mb-6 mt-4">
                        <img src={logo} alt="Novanectar Logo" className="h-16 object-contain" />
                    </div>

                    <h1 className="text-center text-2xl font-normal mb-8 text-black">
                        Weekly Report Year ({currentYear})
                    </h1>

                    <div className="space-y-4 mb-6">
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Name:</span> <span className="flex-1">{report.name || report.createdBy}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Position:</span> <span className="flex-1">{report.designation}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Project Name:</span> <span className="flex-1">{report.title || report.projectName}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Contact No:</span> <span className="flex-1">{report.mobileNumber || "N/A"}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Mail:</span> <span className="flex-1">{report.email || "N/A"}</span></div>
                        <div className="flex"><span className="font-semibold w-40 shrink-0">Project Name:</span> <span className="flex-1">{report.title || report.projectName}</span></div>
                    </div>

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

                    <div className="mb-6">
                        <h2 className="font-bold mb-2">Executive Summary:</h2>
                        <div className="border border-black flex flex-col">
                            <div className="grid grid-cols-[1.5fr_2.5fr] border-b border-black font-semibold text-[13px]">
                                <div className="p-2 border-r border-black">WEEKS/ DATES</div>
                                <div className="p-2">PROJECTS/TASKS (Time Slot)</div>
                            </div>
                            
                            {reportDataMappings.map((taskItem, index) => {
                                return (
                                    <div key={index} className={`grid grid-cols-[1.5fr_2.5fr] text-[13px] ${index < 5 ? 'border-b border-black' : ''}`}>
                                        <div className="p-2 border-r border-black text-slate-700 min-w-0">
                                            Day {taskItem.day}, Date: {taskItem.date || 'dd/mm/yy'} ({taskItem.dayName})
                                        </div>
                                        <div className="p-2 whitespace-pre-wrap break-word min-w-0">
                                            {taskItem.tasks ? (
                                                <div className="italic text-blue-900 font-medium break-word">{taskItem.tasks}</div>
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

                    <div className="mb-6 mt-8">
                         <h2 className="font-bold mb-2">Future Aims:</h2>
                         <div className="grid grid-cols-2 items-stretch min-h-10 border border-black text-[13px]">
                             <div className="p-2 font-semibold min-w-0">Aim 1:</div>
                             <div className="border-l border-black p-2 whitespace-pre-wrap break-word min-w-0 flex items-center">
                                 {report.weeklySummary || ''}
                             </div>
                         </div>
                    </div>

                    <div className="mb-10">
                         <h2 className="font-bold mb-2">Challenges:</h2>
                         <div className="min-h-10 whitespace-pre-wrap break-word text-[13px]">
                            {report.challenges || ''}
                         </div>
                    </div>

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
  }

  return (
    <div className="fixed inset-0 z-100 flex items-start justify-center bg-slate-900/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="bg-white w-full max-w-[210mm] min-h-[297mm] shadow-2xl rounded-xl relative flex flex-col my-8 sm:my-10 mx-auto text-left animate-in zoom-in-95 duration-300">

        <div className="flex justify-between items-center p-4 border-b border-slate-100 sticky top-0 bg-white/80 backdrop-blur-md z-20 print:hidden rounded-t-xl">

          <div className="flex items-center "><NovanectarLogo className="h-8" /></div>
          <div className="flex items-center gap-2">

            <h4 className="font-bold text-slate-800">Report Preview</h4>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => window.print()}
              className="flex items-center gap-2 px-4 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-all font-semibold shadow-md shadow-blue-200"
            >
              <PrintIcon size={16} /> Print Report
            </button>
            <button
              onClick={onClose}
              className="p-1.5 bg-slate-100 text-slate-500 rounded-lg hover:bg-slate-200 transition-all"
            >
              <ChevronLeftIcon size={20} />
            </button>
          </div>
        </div>

        <div className="flex-1 p-[20mm] bg-white print:p-0">

          <div className="flex justify-between items-start border-b-4 border-blue-600 pb-8 mb-8">
            <NovanectarLogo size="large" />
            <div className="text-right">
              <div className="inline-block px-4 py-2 bg-blue-600 text-white rounded-lg font-black text-xl mb-2">
                {report.type ? report.type.toUpperCase() : "DAILY"} PROJECT REPORT
              </div>
              <p className="text-blue-500 text-xs italic font-bold tracking-widest">Ref ID: {report.id}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-y-6 gap-x-12 mb-10 bg-slate-50/50 p-6 rounded-2xl border border-slate-100">
            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Report ID</label>
                <p className="font-mono text-slate-600 text-sm font-bold">{report.id}</p>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Person Name</label>
                <p className="font-bold text-slate-800 text-lg border-l-4 border-blue-600 pl-3 leading-none">{report.name || report.createdBy}</p>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Designation</label>
                <p className="font-semibold text-slate-700 bg-white inline-block px-3 py-1 rounded-md border border-slate-100 shadow-sm">{report.designation}</p>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Project Name</label>
                <p className="font-bold text-blue-700 uppercase tracking-tight">{report.title || report.projectName}</p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Date</label>
                <p className="font-bold text-slate-800">{report.date ? (report.date.includes('-') && report.date.split('-').length === 3 ? report.date.split('-').reverse().join('/') : report.date) : 'N/A'}</p>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Day</label>
                <p className="text-slate-500 italic font-medium">{report.day}</p>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Contact Number</label>
                <p className="text-slate-600 text-sm font-medium">{report.mobileNumber || "N/A"}</p>
              </div>
              <div>
                <label className="text-[10px] font-black text-slate-400 uppercase tracking-widest block mb-1">Email</label>
                <p className="text-slate-500 text-xs font-medium">{report.email || "N/A"}</p>
              </div>
            </div>
          </div>

          <div className="mb-10">
            <div className="flex items-center gap-4 mb-4">
              <h2 className="text-lg font-black text-slate-900 uppercase tracking-tighter">Detailed Work Progress</h2>
              <div className="flex-1 h-1 bg-slate-100 rounded-full"></div>
            </div>
            <div className={`min-h-75 text-slate-700 leading-relaxed text-justify whitespace-pre-wrap p-6 border-2 border-slate-50 rounded-2xl bg-white shadow-inner font-mono text-sm ${parsedTasks ? '' : 'italic'}`}>
              {parsedTasks ? (
                <div className="flex flex-col gap-4">
                  {parsedTasks.map((taskItem, i) => (
                    <div key={i} className="border-b border-slate-100 pb-3 last:border-0 last:pb-0">
                      <div className="font-bold text-blue-800 mb-1">Day {taskItem.day} - {taskItem.date || 'dd/mm'} ({taskItem.dayName})</div>
                      <div className="pl-4 text-slate-600">{taskItem.tasks || 'No tasks recorded.'}</div>
                    </div>
                  ))}
                </div>
              ) : (
                report.reportContent
              )}
            </div>
          </div>

          {report.weeklySummary && (
            <div className="mb-10">
              <div className="flex items-center gap-4 mb-4">
                <h2 className="text-lg font-black uppercase tracking-tighter text-blue-600">Weekly Achievement Summary</h2>
                <div className="flex-1 h-1 bg-blue-50 rounded-full"></div>
              </div>
              <div className="p-6 border-l-4 border-blue-600 bg-blue-50/30 rounded-r-2xl text-slate-700 text-sm font-medium font-mono italic">
                {report.weeklySummary}
              </div> 
            </div>
          )}

          <div className="grid grid-cols-2 gap-20 mt-24">
            <div className="text-center pt-8 border-t border-slate-300">
              <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">Submitted By</p>
              <p className="font-bold text-slate-800 font-serif italic text-lg">{report.name || report.createdBy}</p>
            </div>
            <div className="text-center pt-8 border-t border-slate-300">
              <p className="text-xs font-black text-slate-400 uppercase tracking-widest mb-1">Verified By (Admin)</p>
              <div className="h-8"></div>
            </div>
          </div>

          <div className="mt-20 pt-8 border-t border-slate-100 flex justify-between items-center opacity-30">
            <p className="text-[10px] font-bold text-slate-400">© 2026 Admin Systems • Project Report</p>
            <div className="flex items-center gap-1">
              <span className="w-4 h-1 bg-blue-600 rounded-full"></span>
              <span className="text-[10px] font-black text-slate-900 uppercase tracking-widest italic">Official Copy</span>
            </div>
          </div>

        </div>

        <button
          onClick={onClose}
          className="absolute -right-12 top-0 p-3 bg-white/20 text-white rounded-full hover:bg-white/30 backdrop-blur-md transition-all print:hidden"
        >
          <ChevronLeftIcon size={32} />
        </button>
      </div>

      <style dangerouslySetInnerHTML={{
        __html: `
        @media print {
          body * { visibility: hidden; }
          .print\\:hidden { display: none !important; }
          .fixed { position: static !important; }
          .inset-0 { position: static !important; }
          .p-4 { padding: 0 !important; }
          .my-8 { margin: 0 !important; }
          .shadow-2xl { shadow: none !important; }
          .bg-slate-900\\/60 { background: white !important; }
          .modal-container, .modal-container * { visibility: visible; }
          .modal-container { position: absolute; left: 0; top: 0; width: 100%; }
          @page { margin: 0; size: A4; }
        }
      `}} />
    </div>
  );
};

const getWeekOfMonth = (dateString) => {
  if (!dateString) return 'N/A';
  
  try {
    let date;
    if (dateString.includes('-') && dateString.split('-').length === 3) {
      const [year, month, day] = dateString.split('-');
      date = new Date(year, month - 1, day);
    } else {
      date = new Date(dateString);
    }
    
    if (isNaN(date.getTime())) return 'N/A';
    
    const firstDay = new Date(date.getFullYear(), date.getMonth(), 1);
    const weekNumber = Math.ceil((date.getDate() + firstDay.getDay()) / 7);
    
    const ordinals = ['', '1st', '2nd', '3rd', '4th', '5th'];
    return ordinals[weekNumber] || `${weekNumber}th`;
  } catch (error) {
    return 'N/A';
  }
};

// Report View Component
const ReportView = ({
  reportType,
  reports,
  loading,
  error,
  showForm,
  onShowForm,
  onHideForm,
  formData,
  onFormChange,
  onFormSubmit,
  onDelete,
  onViewReport
}) => {
  return (
    <div className="max-w-6xl mx-auto">
      {!showForm && (
        <div className="mb-8 p-6 bg-white rounded-2xl border border-slate-200 shadow-sm flex flex-col md:flex-row items-center justify-between gap-6 transition-all hover:shadow-md">
          <NovanectarLogo size="large" />
          <div className="flex flex-col items-center md:items-end text-center md:text-right">
            <h2 className="text-3xl font-black text-slate-800 tracking-tighter uppercase">
              {reportType} <span className="text-blue-600">Reports</span>
            </h2>
            <p className="text-slate-500 font-medium italic mt-1">
              Novanectar ServicesPVT.Ltd.
            </p>
          </div>
        </div>
      )}

      {!showForm && (
        <div className="flex items-center justify-between mb-6 px-2">
          <div>
            <h3 className="text-xl font-bold text-slate-700">Recent Records</h3>
            <p className="text-xs text-slate-400">Manage and view detailed project insights</p>
          </div>
          <button
            onClick={onShowForm}
            className="px-6 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-all flex items-center gap-2 shadow-lg shadow-blue-200 font-bold text-sm"
          >
            <span>+</span> Create New Report
          </button>
        </div>
      )}

      {error && (
        <div className="mb-6 p-4 bg-red-100 border border-red-400 text-red-700 rounded-lg">
          {error}
        </div>
      )}

      {showForm ? (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-6 sm:p-10 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="mb-8">
            <div className="mb-6">
              <NovanectarLogo size="large" />
            </div>
            <h3 className="text-xl font-bold text-slate-800">Submit New Report</h3>
            <p className="text-slate-500">Fill in all the required fields to submit your report</p>
          </div>
          <form onSubmit={onFormSubmit} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.name}
                  onChange={(e) => onFormChange({ ...formData, name: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. John Doe"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  ID <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.id}
                  onChange={(e) => onFormChange({ ...formData, id: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. NN/IN/YY/XXXX"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Date <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={formData.date}
                  onChange={(e) => {
                    const selectedDate = new Date(e.target.value);
                    const dayName = new Intl.DateTimeFormat('en-US', { weekday: 'long' }).format(selectedDate);
                    if (dayName === "Sunday") {
                      alert("Daily reports cannot be submitted for Sundays.");
                      return;
                    }
                    onFormChange({ ...formData, date: e.target.value, day: dayName });
                  }}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Domain <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.domain}
                  onChange={(e) => onFormChange({ ...formData, domain: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. Full Stack Developer"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Designation <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.designation}
                  onChange={(e) => onFormChange({ ...formData, designation: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. Intern"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Project Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  value={formData.projectName}
                  onChange={(e) => onFormChange({ ...formData, projectName: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. Project Alpha"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Mobile Number <span className="text-red-500">*</span>
                </label>
                <input
                  type="tel"
                  value={formData.mobileNumber}
                  onChange={(e) => onFormChange({ ...formData, mobileNumber: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. +91 9876543210"
                  required
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Email <span className="text-red-500">*</span>
                </label>
                <input
                  type="email"
                  value={formData.email}
                  onChange={(e) => onFormChange({ ...formData, email: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="e.g. xyz@gmail.com"
                  required
                />
              </div>
            </div>

            {reportType === "weekly" ? (
              <div className="mb-6 overflow-x-auto">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Executive Summary (Tasks & Projects) <span className="text-red-500">*</span>
                </label>
                <div className="border border-slate-400 flex flex-col min-w-175 bg-white text-sm">
                  <div className="grid grid-cols-[1.5fr_2.5fr] border-b border-slate-400 font-bold text-[13px] bg-white">
                    <div className="p-3 border-r border-slate-400 text-slate-800">WEEKS/ DATES</div>
                    <div className="p-3 text-slate-800">PROJECTS/TASKS (Time Slot)</div>
                  </div>
                  {formData.weeklyTasks.map((taskItem, index) => (
                    <div key={index} className={`grid grid-cols-[1.5fr_2.5fr] text-[13px] ${index < 5 ? 'border-b border-slate-400' : ''}`}>
                      <div className="p-3 border-r border-slate-400 text-slate-800 flex flex-col justify-start">
                        <div className="flex items-center gap-1 whitespace-nowrap">
                          <span>Day {taskItem.day}, Date:</span>
                          <input 
                            type="text" 
                            className="w-20 px-1 py-0.5 border border-transparent bg-transparent placeholder-slate-400 focus:border-blue-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-100 rounded text-[13px]" 
                            placeholder="dd/mm/yy" 
                            value={taskItem.date}
                            onChange={(e) => {
                              const newTasks = [...formData.weeklyTasks];
                              newTasks[index].date = e.target.value;
                              onFormChange({ ...formData, weeklyTasks: newTasks });
                            }}
                          />
                          <span>({taskItem.dayName})</span>
                        </div>
                      </div>
                      <div className="p-0">
                        <textarea
                          className="w-full h-full min-h-17.5 p-3 border-none bg-transparent outline-none focus:ring-2 focus:ring-inset focus:ring-blue-400 resize-y text-[13px] text-slate-800 placeholder:text-slate-400"
                          placeholder={`Task 1: \nTask 2: \nTask 3: `}
                          value={taskItem.tasks}
                          onChange={(e) => {
                            const newTasks = [...formData.weeklyTasks];
                            newTasks[index].tasks = e.target.value;
                            onFormChange({ ...formData, weeklyTasks: newTasks });
                          }}
                        ></textarea>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Executive Summary (Tasks & Projects) <span className="text-red-500">*</span>
                </label>
                <textarea
                  value={formData.reportContent}
                  onChange={(e) => onFormChange({ ...formData, reportContent: e.target.value })}
                  className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                  placeholder="Day 1: Task A, Day 2: Task B..."
                  rows="6"
                  required
                ></textarea>
              </div>
            )}

            {reportType === "weekly" && (
              <>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Future Aims (Aim 1) <span className="text-red-500">*</span>
                  </label>
                  <textarea
                    value={formData.weeklySummary || ""}
                    onChange={(e) => onFormChange({ ...formData, weeklySummary: e.target.value })}
                    className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                    placeholder="E.g. Improve API performance or start new project..."
                    rows="2"
                    required
                  ></textarea>
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 mb-2">
                    Challenges
                  </label>
                  <textarea
                    value={formData.challenges || ""}
                    onChange={(e) => onFormChange({ ...formData, challenges: e.target.value })}
                    className="w-full px-4 py-2.5 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500 bg-slate-50"
                    placeholder="Any challenges faced this week..."
                    rows="2"
                  ></textarea>
                </div>
              </>
            )}

            {reportType === "weekly" && (
              <div className="p-4 bg-slate-50 rounded-xl border-2 border-dashed border-slate-200">
                <label className="block text-sm font-medium text-slate-700 mb-2">
                  Attachment (PDF, CSV, Image)
                </label>
                <div className="flex items-center gap-4">
                  <input
                    type="file"
                    onChange={(e) => onFormChange({ ...formData, attachment: e.target.files[0] })}
                    className="block w-full text-sm text-slate-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100 transition-all"
                  />
                  {formData.attachment && (
                    <span className="text-xs text-green-600 font-medium whitespace-nowrap">
                      ✓ {formData.attachment.name}
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="flex gap-4 pt-6 border-t border-slate-200">
              <button
                type="submit"
                disabled={loading}
                className="px-8 py-2.5 bg-blue-600 text-white font-medium rounded-lg hover:bg-blue-700 transition-colors shadow-lg shadow-blue-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {loading ? "Submitting..." : "Submit Report"}
              </button>
              <button
                type="button"
                onClick={onHideForm}
                className="px-8 py-2.5 bg-white border border-slate-200 text-slate-700 font-medium rounded-lg hover:bg-slate-50 transition-colors"
              >
                Cancel
              </button>
            </div>
          </form>
        </div>
      ) : (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
          <table className="w-full text-left border-collapse">
            <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
              <tr>
                <th className="px-6 py-4">ID</th>
                <th className="px-6 py-4">Project Name</th>
                <th className="px-6 py-4">Designation</th>
                <th className="px-6 py-4">Submitted By</th>
                <th className="px-6 py-4">{reportType === 'weekly' ? 'Week' : 'Date'}</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {loading ? (
                <tr>
                  <td colSpan="8" className="p-12 text-center text-slate-400">
                    Loading reports...
                  </td>
                </tr>
              ) : reports.length === 0 ? (
                <tr>
                  <td colSpan="8" className="p-12 text-center text-slate-400">
                    No reports found. Click "Create New Report" to get started.
                  </td>
                </tr>
              ) : (
                reports.map((report) => (
                  <tr key={report.id} className="hover:bg-slate-50 transition-colors group">
                    <td className="px-6 py-4 font-mono text-xs text-blue-600 font-bold bg-blue-50/50">
                      {String(report.id)}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2">
                        <p className="font-bold text-slate-800">{report.title || report.projectName}</p>
                        {report.attachmentName && (
                          <span className="p-1 bg-green-50 text-green-600 rounded" title={`Attachment: ${report.attachmentName}`}>
                            <PaperclipIcon size={12} />
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-slate-600">
                      {report.designation}
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-slate-800 font-medium">{report.name || report.createdBy}</p>
                    </td>
                    <td className="px-6 py-4 text-slate-600">
                      {reportType === 'weekly' ? 
                        getWeekOfMonth(report.date) :
                        (report.date ? (report.date.includes('-') && report.date.split('-').length === 3 ? report.date.split('-').reverse().join('/') : report.date) : 'N/A')
                      }
                    </td>
                    <td className="px-6 py-4">
                      <span className={`px-2 py-1 rounded-full text-xs font-bold ${report.status === "Completed" ? "bg-green-100 text-green-700" :
                        report.status === "Pending" ? "bg-yellow-100 text-yellow-700" :
                          "bg-slate-100 text-slate-600"
                        }`}>
                        {report.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <button
                        onClick={() => onViewReport(report)}
                        className="text-blue-600 hover:text-blue-800 font-medium text-xs px-3 py-1 bg-blue-50 rounded hover:bg-blue-100 transition-colors mr-2"
                      >
                        View
                      </button>
                      <button
                        onClick={() => onDelete(report.id)}
                        className="text-red-500 hover:text-red-700 font-medium text-xs px-3 py-1 bg-red-50 rounded hover:bg-red-100 transition-colors"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default SuperAdmin;
