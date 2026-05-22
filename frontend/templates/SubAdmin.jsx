//Mentor Dashboard 
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { API_BASE_URL } from './config';
import { formatIndianDate, formatIndianDateTime, formatIndianTime, getLatestLoginTime, getLatestLogoutTime, getIndianDateTimeMs } from './dateTime';

const isEndUserRole = (role) => {
    const normalized = String(role || '').trim().toLowerCase();
    return normalized === 'user' || normalized === 'intern';
};
const normalizeDomain = (value) => String(value || '').trim().toLowerCase();
const isDeactivatedUser = (user) => String(user?.status || '').trim().toLowerCase() === 'deactivated';
const USERS_POLL_MS = 15000;
const DASHBOARD_POLL_MS = 15000;
const REPORTS_POLL_MS = 15000;
const ACTIVITY_PAGE_SIZE = 10;
const USERS_PAGE_SIZE = 10;

const deriveUserStatus = (user, userLogs = []) => {
    if (user?.status === 'Deactivated') {
        return 'Deactivated';
    }

    const latestLogin = getLatestLoginTime(userLogs);
    const latestLogout = getLatestLogoutTime(userLogs);
    const loginMs = getIndianDateTimeMs(latestLogin);
    const logoutMs = getIndianDateTimeMs(latestLogout);

    if (latestLogin && (!latestLogout || loginMs > logoutMs)) {
        return 'Online';
    }

    return user?.status === 'Online' ? 'Online' : 'Offline';
};

const SubAdmin = () => {
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [currentView, setCurrentView] = useState('dashboard');
    const [reportsData, setReportsData] = useState([]);
    const [activities, setActivities] = useState([]);
    const [activitiesPage, setActivitiesPage] = useState(1);
    const [usersPage, setUsersPage] = useState(1);
    const [usersList, setUsersList] = useState([]);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState(null);
    const [currentUser, setCurrentUser] = useState(() => {
        try {
            const stored = localStorage.getItem('currentUser');
            if (stored) {
                const parsed = JSON.parse(stored);
                if (parsed) {
                    return {
                        name: parsed.username || 'Mentor',
                        username: parsed.username || 'Mentor',
                        domain: parsed.domain || '',
                        role: parsed.role || '',
                        designation: parsed.designation || 'Mentor'
                    };
                }
            }
        } catch (e) {
            console.error('Failed to parse user', e);
        }
        return { name: 'Mentor', username: 'Mentor', domain: '', role: '', designation: 'Mentor' };
    });
    const [domainStats, setDomainStats] = useState({ newUsers: '--', activity: '--' });
    const [tasks, setTasks] = useState([]);
    const [taskUsers, setTaskUsers] = useState([]);
    const [taskMenuOpen, setTaskMenuOpen] = useState(false);
    const [showTaskForm, setShowTaskForm] = useState(false);
    const [newTask, setNewTask] = useState({
        title: '',
        domain: '',
        assignedTo: '',
        userId: '',
        deadline: '',
        priority: 'Medium',
        description: '',
        internEmail: ''
    });

    const [searchQuery, setSearchQuery] = useState("");
    const [debouncedSearchQuery, setDebouncedSearchQuery] = useState("");

    useEffect(() => {
        const timer = setTimeout(() => {
            setDebouncedSearchQuery(searchQuery);
        }, 400); // Wait 400ms after user stops typing
        return () => clearTimeout(timer);
    }, [searchQuery]);

    const filteredUsersList = usersList.filter(user => {
        if (!debouncedSearchQuery) return true;
        const query = debouncedSearchQuery.toLowerCase();
        const nameMatch = (user.username || "").toLowerCase().includes(query);
        const emailMatch = (user.email || "").toLowerCase().includes(query);
        const idMatch = (user.custom_id || String(user.id) || "").toLowerCase().includes(query);
        return nameMatch || emailMatch || idMatch;
    });

    const pollingIntervalRef = useRef(null);
    const usersRequestInFlightRef = useRef(false);
    const dashboardRequestInFlightRef = useRef(false);
    const reportsRequestInFlightRef = useRef(false);
    const navigate = useNavigate();
    const location = useLocation();

    const clearPolling = () => {
        if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
        }
    };

    const getCurrentDomain = () => {
        let storedDomain = '';
        try {
            const stored = localStorage.getItem('currentUser');
            if (stored) {
                storedDomain = JSON.parse(stored)?.domain || '';
            }
        } catch (e) {}
        return normalizeDomain(currentUser.domain || storedDomain);
    };

    const filterUsersByDomain = (users) => {
        const mentorDomain = getCurrentDomain();
        if (!mentorDomain) return [];
        return (users || []).filter(user =>
            normalizeDomain(user.domain || user.Domain) === mentorDomain && !isDeactivatedUser(user)
        );
    };

    const filterReportsByDomain = (reports) => {
        const mentorDomain = getCurrentDomain();
        if (!mentorDomain) return [];
        return (reports || []).filter(report => normalizeDomain(report.domain || report.Domain) === mentorDomain);
    };

    const filterLogsByDomain = (logs) => {
        const mentorDomain = getCurrentDomain();
        if (!mentorDomain) return [];
        return (logs || []).filter(log => normalizeDomain(log.domain || log.Domain) === mentorDomain);
    };


    // Fetch daily reports for the "Daily Reports" view with backend integration, polling, and error handling
    const handleReportClick = async (reportType = 'daily') => {
        if (reportsRequestInFlightRef.current) return;

        try {
            reportsRequestInFlightRef.current = true;
            setIsLoading(true);
            setError(null);
            const endpoint = reportType === 'weekly' ? 'weekly-reports' : 'daily-reports';
            console.log(`Opening SubAdmin ${reportType} reports`);

            clearPolling();

            const response = await fetch(`${API_BASE_URL}/api/${endpoint}`, {
                method: 'GET',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include'
            });

            if (!response.ok) throw new Error(`Failed to fetch reports`);

            const rawData = await response.json();
            const data = Array.isArray(rawData) ? rawData : [];
            const domainReports = filterReportsByDomain(data);

            setReportsData(domainReports);
            setCurrentView(reportType === 'weekly' ? 'weekly-reports' : 'daily-reports');

            pollingIntervalRef.current = setInterval(async () => {
                if (reportsRequestInFlightRef.current) return;

                try {
                    reportsRequestInFlightRef.current = true;
                    const res = await fetch(`${API_BASE_URL}/api/${endpoint}`, { credentials: "include" });
                    if (res.ok) {
                        const rawUpdated = await res.json();
                        const updatedReports = Array.isArray(rawUpdated) ? rawUpdated : [];
                        setReportsData(filterReportsByDomain(updatedReports));
                    }
                } catch (err) {
                    console.warn(err);
                } finally {
                    reportsRequestInFlightRef.current = false;
                }
            }, REPORTS_POLL_MS);

        } catch (err) {
            console.error(err);
            setError(err.message);
        } finally {
            reportsRequestInFlightRef.current = false;
            setIsLoading(false);
        }
    };
    // Fetch users for the "Users" view with backend integration and error handling
    const fetchUsers = async () => {
        if (usersRequestInFlightRef.current) return;

        try {
            usersRequestInFlightRef.current = true;
            const [uRes, lRes] = await Promise.all([
                fetch(`${API_BASE_URL}/api/users`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/logs`, { credentials: "include" })
            ]);

            if (uRes.ok && lRes.ok) {
                const rawData = await uRes.json();
                const data = Array.isArray(rawData) ? rawData : [];
                const rawLogs = await lRes.json();
                const allLogs = filterLogsByDomain(Array.isArray(rawLogs) ? rawLogs : []);
                const domainUsers = filterUsersByDomain(data);

                const usersWithActivity = domainUsers.map(user => {
                    const userLogs = allLogs.filter(log => log.username?.trim().toLowerCase() === user.username?.trim().toLowerCase());

                    return {
                        ...user,
                        login_time: getLatestLoginTime(userLogs),
                        logout_time: getLatestLogoutTime(userLogs),
                        status: deriveUserStatus(user, userLogs)
                    };
                });

                setUsersList(usersWithActivity);
            }
        } catch (err) {
            console.warn("Real-time polling error for users:", err);
        } finally {
            usersRequestInFlightRef.current = false;
        }
    };



    const handleUsersClick = async () => {
        try {
            setIsLoading(true);
            setError(null);
            await fetchUsers();
            setCurrentView('users');
        } catch (err) {
            console.error("Failed to fetch users:", err);
            setError("Could not load user data.");
            setCurrentView('users');
        } finally {
            setIsLoading(false);
        }
    };

    const fetchDashboardData = async () => {
        if (dashboardRequestInFlightRef.current) return;

        try {
            dashboardRequestInFlightRef.current = true;
            const [uRes, rRes, lRes] = await Promise.all([
                fetch(`${API_BASE_URL}/api/users`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/daily-reports`, { credentials: "include" }),
                fetch(`${API_BASE_URL}/api/logs`, { credentials: "include" })
            ]);

            let usersWithActivity = [];
            if (uRes.ok && lRes.ok) {
                const rawUsers = await uRes.json();
                const allUsers = Array.isArray(rawUsers) ? rawUsers : [];
                const domainUsers = filterUsersByDomain(allUsers);
                const rawLogs = await lRes.json();
                const allLogs = filterLogsByDomain(Array.isArray(rawLogs) ? rawLogs : []);

                usersWithActivity = domainUsers.map(user => {
                    const userLogs = allLogs.filter(log => log.username?.trim().toLowerCase() === user.username?.trim().toLowerCase());

                    return {
                        ...user,
                        login_time: getLatestLoginTime(userLogs),
                        logout_time: getLatestLogoutTime(userLogs),
                        status: deriveUserStatus(user, userLogs)
                    };
                });

                setUsersList(usersWithActivity);

                const activeCount = usersWithActivity.filter(u => u.status === 'Online').length;
                const activityPercentage = domainUsers.length > 0 ? Math.round((activeCount / domainUsers.length) * 100) : 0;

                setDomainStats({
                    newUsers: activeCount,
                    activity: `${activityPercentage}%`
                });
            } else if (uRes.ok) {
                const rawUsers = await uRes.json();
                const allUsers = Array.isArray(rawUsers) ? rawUsers : [];
                const domainUsers = filterUsersByDomain(allUsers);
                setUsersList(domainUsers);
            }

            if (rRes.ok) {
                const rawReports = await rRes.json();
                const reports = Array.isArray(rawReports) ? rawReports : [];
                setReportsData(filterReportsByDomain(reports));
            }
        } catch (err) {
            console.warn("Dashboard polling error:", err);
        } finally {
            dashboardRequestInFlightRef.current = false;
        }
    };
    // Centralized navigation handler for sidebar items
    const handleSidebarNav = (label) => {
        clearPolling();

        if (label === 'Dashboard') {
            navigate('/mentor');
        } else if (label === 'Daily Reports') {
            navigate('/mentor/daily-reports');
        } else if (label === 'Weekly Reports') {
            navigate('/mentor/weekly-reports');
        } else if (label === 'Users') {
            navigate('/mentor/users');
        } else if (label === 'Send Credentials') {
            navigate('/mentor/credentials');
        } else if (label === 'Assign New Task') {
            navigate('/mentor/assign-task');
        } else if (label === 'Assigned Tasks') {
            navigate('/mentor/assigned-tasks');
        } else if (label === 'Task Assigning') {
            navigate('/mentor/assigned-tasks');
        }
    };

    // Handle logout with backend integration
    const handleLogout = async () => {
        try {
            // Call backend logout API to record logout time
            const response = await fetch(`${API_BASE_URL}/api/logout`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                },
                credentials: 'include',
                body: JSON.stringify({
                    username: currentUser.username
                })
            });

            if (response.ok) {
                console.log('Logout recorded successfully');
            }
        } catch (error) {
            console.error('Error recording logout:', error);
        } finally {
            // Clear local data and redirect to login
            localStorage.removeItem('currentUser');
            localStorage.removeItem('token');
            navigate('/');
        }
    };
    // Task creation handler with backend integration and frontend fallback
    const handleCreateTask = async (e) => {
        e.preventDefault();
        setIsLoading(true);

        const taskData = {
            ...newTask,
            userId: newTask.userId.trim(),
            username: newTask.userId.trim(),
            status: 'Pending',
            createdAt: new Date().toISOString(),
            assignedBy: currentUser.username || currentUser.name || 'Mentor'
        };

        try {
            const response = await fetch(`${API_BASE_URL}/api/tasks`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify(taskData)
            });

            if (response.ok) {
                const savedTask = await response.json();
                setTasks([savedTask, ...tasks]);
                alert("Task assigned successfully!");
                setNewTask({ title: '', domain: '', assignedTo: '', userId: '', deadline: '', priority: 'Medium', description: '', internEmail: '' });
                setCurrentView('task-assigning');
                navigate('/mentor/assigned-tasks');
            } else {
                const errorData = await response.json();
                throw new Error(errorData.error || errorData.message || "Failed to save task to backend");
            }
        } catch (err) {
            console.error("Error creating task:", err);
            setError(`Error creating task: ${err.message}`);
        } finally {
            setIsLoading(false);
        }
    };

    const handleCheckTask = async (taskId) => {
        setTasks(prevTasks => prevTasks.map(task =>
            task.id === taskId ? { ...task, isChecked: true } : task
        ));

        // Send notification to Super Admin
        try {
            await fetch(`${API_BASE_URL}/api/notifications/superadmin`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                credentials: 'include',
                body: JSON.stringify({ taskId, message: "Task checked by Mentor" })
            });
            console.log(`Notification sent to Super Admin for task ${taskId}`);
        } catch (err) { console.error("Failed to send notification:", err); }
    };

    const handleDeleteTask = async (taskId, taskTitle) => {
        const confirmed = window.confirm(`Delete task "${taskTitle}"?`);
        if (!confirmed) return;

        try {
            const response = await fetch(`${API_BASE_URL}/api/tasks/${taskId}`, {
                method: 'DELETE',
                credentials: 'include'
            });

            const result = await response.json().catch(() => ({}));

            if (!response.ok) {
                throw new Error(result.error || result.message || 'Failed to delete task');
            }

            setTasks(prevTasks => prevTasks.filter(task => task.id !== taskId));
        } catch (err) {
            console.error('Failed to delete task:', err);
            setError(err.message || 'Failed to delete task.');
        }
    };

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
                        designation: parsedUser.designation || prev.designation
                    }));
                }
            }
        } catch (e) {
            console.error(e);
        }
    }, []);

    // Handle window close/tab close
    useEffect(() => {
    const heartbeatInterval = setInterval(() => {
      fetchWithSession(`${API_BASE_URL}/api/session/heartbeat`, { method: "POST" })
        .catch(err => console.warn("Heartbeat failed:", err));
    }, 60000);
    return () => clearInterval(heartbeatInterval);
  }, []);

    useEffect(() => {
        try {
            const storedUser = localStorage.getItem('currentUser');
            if (storedUser && usersList.length > 0) {
                const parsedUser = JSON.parse(storedUser);
                if (parsedUser) {
                    const foundUser = usersList.find(u => u.username?.trim() === parsedUser.username?.trim());
                    if (foundUser) {
                        setCurrentUser(prev => ({
                            ...prev,
                            domain: foundUser.domain || prev.domain,
                            designation: foundUser.designation || prev.designation
                        }));
                    }
                }
            }
        } catch (e) {
            console.error(e);
        }
    }, [usersList]);

    const fetchTaskUsers = async () => {
        try {
            const res = await fetch(`${API_BASE_URL}/api/users`, { credentials: "include" });
            if (!res.ok) return;
            const data = await res.json();
            setTaskUsers(Array.isArray(data) ? filterUsersByDomain(data) : []);
        } catch (err) {
            console.warn("Failed to fetch task users:", err);
            setTaskUsers([]);
        }
    };

    useEffect(() => {
        const path = location.pathname;
        clearPolling();

        if (path.endsWith('/users')) {
            handleUsersClick();
            pollingIntervalRef.current = setInterval(fetchUsers, USERS_POLL_MS);
        } else if (path.endsWith('/daily-reports')) {
            handleReportClick('daily');
        } else if (path.endsWith('/weekly-reports')) {
            handleReportClick('weekly');
        } else if (path.endsWith('/credentials')) {
            setCurrentView('credentials');
            setTaskMenuOpen(false);
        } else if (path.endsWith('/assign-task')) {
            setCurrentView('assign-task');
            setTaskMenuOpen(true);
            fetchTaskUsers();
        } else if (path.endsWith('/assigned-tasks') || path.endsWith('/task-assigning')) {
            setCurrentView('task-assigning');
            if (usersList.length === 0) {
                fetchUsers();
            }
            setTaskMenuOpen(true);

            // Fetch tasks from backend
            fetch(`${API_BASE_URL}/api/tasks`, { credentials: "include" })
                .then(res => res.ok ? res.json() : Promise.resolve([]))
                .then(data => Array.isArray(data) ? data : [])
                .then(data => setTasks(data))
                .catch(err => console.error("Failed to fetch tasks:", err));
        } else {
            setCurrentView('dashboard');
            fetchDashboardData();
            pollingIntervalRef.current = setInterval(fetchDashboardData, DASHBOARD_POLL_MS);
        }

        return () => { clearPolling(); };
    }, [location.pathname]);

    useEffect(() => {
        setActivitiesPage(1);
    }, [activities.length, currentView]);

    useEffect(() => {
        setUsersPage(1);
    }, [usersList.length, currentView, debouncedSearchQuery]);

    const uniqueActivities = [];
    const seenActivityUsers = new Set();
    for (const log of activities) {
        const uname = (log.username || "").toLowerCase();
        if (!seenActivityUsers.has(uname)) {
            seenActivityUsers.add(uname);
            uniqueActivities.push(log);
        }
    }

    const activitiesTotalPages = Math.max(1, Math.ceil(uniqueActivities.length / ACTIVITY_PAGE_SIZE));
    const normalizedActivitiesPage = Math.min(activitiesPage, activitiesTotalPages);
    const paginatedActivities = uniqueActivities.slice(
        (normalizedActivitiesPage - 1) * ACTIVITY_PAGE_SIZE,
        normalizedActivitiesPage * ACTIVITY_PAGE_SIZE
    );

    const usersTotalPages = Math.max(1, Math.ceil(filteredUsersList.length / USERS_PAGE_SIZE));
    const normalizedUsersPage = Math.min(usersPage, usersTotalPages);
    const paginatedUsersList = filteredUsersList.slice(
        (normalizedUsersPage - 1) * USERS_PAGE_SIZE,
        normalizedUsersPage * USERS_PAGE_SIZE
    );

    return (
        <div className="flex h-screen bg-[#F8F9FA] font-sans text-slate-800">


            {/* Sidebar */}
            <aside className={`w-64 bg-white flex flex-col border-r border-slate-200 shrink-0 transition-all duration-300 ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0 fixed md:relative z-30 h-full`}>
                {/* Brand */}
                <div className="h-16 flex items-center px-6 bg-orange-500 text-white font-bold text-xl tracking-wide shadow-md z-10">
                    <span className="mr-2">⚡</span> Mentor
                </div>

                {/* User Card */}
                <div className="p-4 border-b border-slate-100 bg-orange-50/30">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full border-2 border-white shadow-sm overflow-hidden">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=Robert" alt="Mentor" className="w-full h-full bg-orange-100" />
                        </div>
                        <div>
                            <p className="text-sm font-bold text-slate-700">Hello, {currentUser.name}!</p>
                            <p className="text-xs text-slate-500">{currentUser.designation}</p>
                        </div>
                    </div>
                </div>

                {/* Navigation */}
                <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
                    <SidebarItem icon={<HomeIcon />} label="Dashboard" active={currentView === 'dashboard'} onClick={() => handleSidebarNav('Dashboard')} />

                    <SidebarItem icon={<UsersIcon />} label="Users" active={currentView === 'users'} onClick={() => handleSidebarNav('Users')} />
                    <SidebarItem icon={<SendIcon />} label="Send Credentials" active={currentView === 'credentials'} onClick={() => handleSidebarNav('Send Credentials')} />
                    <SidebarItem
                        icon={<TaskIcon />}
                        label="Task Assigning"
                        active={currentView === 'task-assigning' || currentView === 'assign-task'}
                        onClick={() => setTaskMenuOpen(!taskMenuOpen)}
                        hasSubmenu
                        isOpen={taskMenuOpen}
                    >
                        <div className="ml-9 mt-1 space-y-1 border-l-2 border-orange-200 pl-2">
                            <button
                                onClick={() => handleSidebarNav('Assign New Task')}
                                className={`block w-full text-left px-3 py-2 text-sm transition-colors ${currentView === "assign-task" ? "text-orange-600 font-medium" : "text-slate-600 hover:text-orange-600"}`}
                            >Assign New Task</button>
                        </div>
                        <div className="ml-9 mt-1 space-y-1 border-l-2 border-orange-200 pl-2">
                            <button
                                onClick={() => handleSidebarNav('Assigned Tasks')}
                                className={`block w-full text-left px-3 py-2 text-sm transition-colors ${currentView === "task-assigning" ? "text-orange-600 font-medium" : "text-slate-600 hover:text-orange-600"}`}
                            >Assigned Tasks</button>
                        </div>
                    </SidebarItem>
                    <SidebarItem icon={<FileTextIcon />} label="Daily Reports" active={currentView === 'daily-reports'} onClick={() => handleSidebarNav('Daily Reports')} />
                    <SidebarItem icon={<FileTextIcon />} label="Weekly Reports" active={currentView === 'weekly-reports'} onClick={() => handleSidebarNav('Weekly Reports')} />

                </nav>

                {/* Bottom User Info */}
                <div className="p-4 bg-slate-50 border-t border-slate-200">
                    <div className="flex items-center gap-3 bg-white p-3 rounded-xl border border-slate-200 shadow-sm">
                        <div className="w-8 h-8 rounded-full bg-orange-100 flex items-center justify-center text-orange-600 font-bold text-xs overflow-hidden">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=Robert" alt="User" />
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-sm font-semibold text-slate-700 truncate">{currentUser.name} <br></br>{currentUser.domain}</p>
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
                                <SearchIcon className="h-5 w-5 text-orange-200" />
                            </div>
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="block w-full pl-10 pr-3 py-2 border border-transparent rounded-lg leading-5 bg-white/20 text-white placeholder-orange-100 focus:outline-none focus:bg-white/30 focus:ring-0 transition-all sm:text-sm"
                                placeholder="Search Users..."
                            />
                        </div>
                    </div>

                    <div className="flex items-center gap-4">
                        <button className="p-2 text-white/80 hover:text-white transition-colors relative">
                            <BellIcon size={20} />
                            <span className="absolute top-1.5 right-1.5 w-2 h-2 bg-red-500 rounded-full border border-white"></span>
                        </button>
                        <div className="h-8 w-8 rounded-full border border-white/50 overflow-hidden bg-white">
                            <img src="https://api.dicebear.com/7.x/avataaars/svg?seed=Robert" alt="Profile" />
                        </div>
                    </div>
                </header>

                {/* Scrollable Content */}
                <main className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">

                    {isLoading && (
                        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
                            <div className="bg-white rounded-lg p-6 flex flex-col items-center gap-3">
                                <div className="w-8 h-8 border-4 border-orange-200 border-t-orange-500 rounded-full animate-spin"></div>
                                <p className="text-slate-700 font-medium">Loading...</p>
                            </div>
                        </div>
                    )}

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

                            {/* Domain Overview */}
                            <div className="mb-8">
                                <div className="flex justify-between items-center mb-4">
                                    <h2 className="text-xl font-bold text-slate-800">Domain Overview</h2>
                                    <button className="text-slate-400 hover:text-slate-600"><XCircleIcon size={20} /></button>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                                    {/* Total Users Card */}
                                    <div
                                        onClick={handleUsersClick}
                                        className="bg-orange-500 rounded-xl p-4 text-white shadow-lg shadow-orange-200 cursor-pointer hover:scale-[1.02] transition-transform"
                                    >
                                        <div className="flex justify-between items-start">
                                            <div className="flex gap-3">
                                                <div className="p-2 bg-white/20 rounded-lg h-fit"><UsersIcon size={24} /></div>
                                                <div>
                                                    <p className="font-semibold text-white/90">Total Users</p>
                                                    <p className="text-xs text-white/70">Users in {currentUser.domain}</p>
                                                </div>
                                            </div>
                                            <div className="bg-orange-600 text-white font-bold px-3 py-1 rounded-lg">{usersList.length || '0'}</div>
                                        </div>
                                    </div>

                                    {/* New Users/Admins Card */}
                                    <div className="bg-orange-500 rounded-xl p-4 text-white shadow-lg shadow-orange-200">
                                        <div className="flex justify-between items-center">
                                            <div className="flex gap-3">
                                                <div className="p-2 bg-white/20 rounded-lg"><ClockIcon size={24} /></div>
                                                <div>
                                                    <p className="font-semibold">New Users</p>
                                                    <p className="text-xs text-white/70">Activity</p>
                                                </div>
                                            </div>
                                            <span className="font-bold text-xl bg-orange-600 text-white px-3 py-1 rounded-lg">{domainStats.activity}</span>
                                        </div>
                                        <div className="mt-3 flex items-center gap-2 text-sm text-white/80">
                                            <span className="text-2xl font-bold text-white">{domainStats.newUsers}</span>
                                            <div>
                                                <p className="font-semibold leading-tight">New user activity</p>
                                                <p className="text-xs leading-tight">as {currentUser.domain}</p>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* My Domain Users Table */}
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto mb-8">
                                <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/30">
                                    <h3 className="font-bold text-lg text-slate-800">My Domain Users</h3>
                                    <button className="p-2 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors text-slate-600">
                                        <FilterIcon size={18} />
                                    </button>
                                </div>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left">
                                        <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-200">
                                            <tr>
                                                <th className="px-6 py-4 whitespace-nowrap">ID</th>
                                                <th className="px-6 py-4 whitespace-nowrap">Name</th>
                                                <th className="px-6 py-4">Email</th>
                                                <th className="px-6 py-4">Domain</th>
                                                <th className="px-6 py-4">Login Time</th>
                                                <th className="px-6 py-4">Logout Time</th>
                                                <th className="px-6 py-4 text-center">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {filteredUsersList.length === 0 ? (
                                                <tr>
                                                    <td colSpan="7" className="px-6 py-8 text-center text-slate-400">
                                                        {searchQuery ? "No matching users found." : `No users found in your domain (${currentUser.domain}).`}
                                                    </td>
                                                </tr>
                                            ) : (
                                                filteredUsersList.slice(0, 5).map((user) => (
                                                    <UserRow
                                                        key={user.id}
                                                        id={user.custom_id || user.id}
                                                        name={user.username}
                                                        email={user.email || 'No email'}
                                                        domain={user.domain || user.Domain || 'No domain'}
                                                        loginTime={user.login_time}
                                                        logoutTime={user.logout_time}
                                                        status={user.status === 'Online' ? 'online' : user.status === 'Deactivated' ? 'deactivated' : 'offline'}
                                                    />
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            {/* Recent Activities */}
                            <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                                <div className="p-5 border-b border-slate-100 bg-slate-50/30">
                                    <h3 className="font-bold text-lg text-slate-800">Recent Activities</h3>
                                </div>

                                <div className="overflow-x-auto">
                                    <table className="w-full text-sm text-left">
                                        <thead className="bg-slate-50 text-slate-500 font-medium border-b border-slate-200">
                                            <tr>
                                                <th className="px-6 py-4">{new Date().toLocaleString('default', { month: 'long', year: 'numeric' })}</th>
                                                <th className="px-6 py-4">Activity</th>
                                                <th className="px-6 py-4">Status</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {paginatedActivities.map((log) => {
                                                const displayAction = (log.logout_time && String(log.logout_time).trim() !== '' && String(log.logout_time).trim().toLowerCase() !== 'null') ? "logout" : (log.action || "logout");
                                                const actionText = displayAction.toLowerCase();
                                                const isLogin = actionText.includes('login') || actionText.includes('log in') || actionText.includes('logged in');
                                                const isLogout = actionText.includes('logout') || actionText.includes('log out') || actionText.includes('logged out') || actionText.includes('session completed');
                                                const isActive = actionText.includes('screenshot') || actionText.includes('app_usage') || actionText.includes('app usage') || actionText.includes('idle') || actionText.includes('heartbeat');
                                                const status = (isLogin || isActive) && !log.logout_time ? 'Online' : 'Offline';
                                                return (
                                                    <ActivityRow
                                                        key={log.id}
                                                        date={formatIndianDate(log.login_time)}
                                                        time={formatIndianTime(log.login_time) || 'N/A'}
                                                        activity={`${log.username}: ${displayAction}`}
                                                        status={status}
                                                    />
                                                );
                                            })}
                                            {uniqueActivities.length === 0 && (
                                                <tr>
                                                    <td colSpan="3" className="px-6 py-8 text-center text-slate-400">
                                                        No recent activities found in your domain ({currentUser.domain}).
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                    <PaginationControls
                                        currentPage={normalizedActivitiesPage}
                                        totalItems={uniqueActivities.length}
                                        pageSize={ACTIVITY_PAGE_SIZE}
                                        onPageChange={setActivitiesPage}
                                    />
                                </div>
                            </div>
                        </>
                    ) : currentView === 'users' ? (
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-x-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-orange-50/30">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={() => navigate('/mentor')} className="p-1 hover:bg-orange-100 rounded-full transition-colors text-orange-600">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        System Users
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1 ml-8">Viewing users from your domain only</p>
                                </div>
                                <div className="flex gap-2">
                                    <span className="px-3 py-1 bg-orange-100 text-orange-700 rounded-full text-xs font-bold ring-1 ring-orange-200">
                                        {usersList.length} Total Users
                                    </span>
                                </div>
                            </div>
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                        <tr>
                                            <th className="px-6 py-4">ID</th>
                                            <th className="px-6 py-4 whitespace-nowrap">Username</th>
                                            <th className="px-6 py-4">Role</th>
                                            <th className="px-6 py-4">Domain</th>
                                            <th className="px-6 py-4 text-center">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-100">
                                        {filteredUsersList.length === 0 ? (
                                            <tr>
                                                <td colSpan="5" className="p-12 text-center text-slate-400">
                                                    {searchQuery ? "No matching users found." : `No users found in your domain (${currentUser.domain}).`}
                                                </td>
                                            </tr>
                                        ) : (
                                    paginatedUsersList.map((user) => (
                                                <tr key={user.id} className="hover:bg-slate-50 transition-colors">
                                                    <td className="px-6 py-4 font-mono text-xs text-slate-500">{user.custom_id || user.id}</td>
                                                    <td className="px-6 py-4">
                                                        <div className="flex items-center gap-3">
                                                            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-500 font-bold text-xs">
                                                                {(user.username || 'U').charAt(0)}
                                                            </div>
                                                            <div>
                                                                <p className="font-bold text-slate-800 whitespace-nowrap">{user.username}</p>
                                                                <p className="text-slate-400 text-xs">{user.email || 'No email'}</p>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td className="px-6 py-4 text-slate-600 font-medium">{user.designation}</td>
                                                    <td className="px-6 py-4 text-slate-500 font-medium">{user.domain}</td>
                                                    <td className="px-6 py-4 text-center">
                                                        <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium ${user.status === 'Online' ? 'bg-green-100 text-green-800' : user.status === 'Deactivated' ? 'bg-red-100 text-red-800' : 'bg-slate-100 text-slate-800'}`}>
                                                            {user.status === 'Online' ? 'Online' : user.status === 'Deactivated' ? 'Deactivated' : 'Offline'}
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))
                                        )}
                                    </tbody>
                                </table>
                        <PaginationControls
                            currentPage={normalizedUsersPage}
                            totalItems={filteredUsersList.length}
                            pageSize={USERS_PAGE_SIZE}
                            onPageChange={setUsersPage}
                        />
                            </div>
                        </div>
                    ) : currentView === 'credentials' ? (
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-12 text-center animate-in fade-in slide-in-from-bottom-4 duration-300">
                            <div className="max-w-md mx-auto">
                                <div className="w-20 h-20 bg-orange-100 rounded-full flex items-center justify-center text-orange-600 mx-auto mb-6">
                                    <SendIcon size={40} />
                                </div>
                                <h2 className="text-2xl font-bold text-slate-800 mb-4">Send Credentials</h2>
                                <p className="text-slate-500 mb-8">
                                    This module is ready for credential management and communication tools.
                                </p>
                                <div className="p-6 border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50">
                                    <p className="text-sm text-slate-400 font-medium italic">
                                        [ Developer Note: Custom data and functionality for sending user credentials can be implemented here. ]
                                    </p>
                                </div>
                                <button
                                    onClick={() => navigate('/mentor')}
                                    className="mt-8 text-orange-600 font-bold hover:underline flex items-center gap-2 mx-auto"
                                >
                                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                    Back to Dashboard
                                </button>
                            </div>
                        </div>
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
                                    onClick={() => { setCurrentView('task-assigning'); navigate('/mentor/assigned-tasks'); }}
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
                                                    const selected = (taskUsers.length > 0 ? taskUsers : usersList).find(u => u.username === e.target.value);
                                                    setNewTask((prev) => ({
                                                        ...prev,
                                                        userId: e.target.value,
                                                        assignedTo: selected?.username || selected?.email || '',
                                                        domain: selected?.domain || selected?.Domain || prev.domain || currentUser.domain || '',
                                                        internEmail: selected?.email || prev.internEmail || ''
                                                    }));
                                                }}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                            >
                                                <option value="">Select a user</option>
                                                {(taskUsers.length > 0 ? taskUsers : usersList).map((user) => (
                                                    <option key={user.id || user.custom_id || user.username} value={user.username}>
                                                        {user.username || user.email || `User ${user.id || user.custom_id}`}
                                                    </option>
                                                ))}
                                            </select>
                                        </div>

                                        <div>
                                            <label className="block text-sm font-medium text-slate-700 mb-1">Domain</label>
                                            <input
                                                type="text"
                                                value={newTask.domain}
                                                readOnly
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg bg-slate-100 text-slate-500 cursor-not-allowed"
                                                placeholder="Domain will be auto-filled from selected user"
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
                                            <label className="block text-sm font-medium text-slate-700 mb-1">Priority</label>
                                            <select
                                                required
                                                value={newTask.priority}
                                                onChange={(e) => setNewTask((prev) => ({ ...prev, priority: e.target.value }))}
                                                className="w-full px-4 py-2 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-orange-500 bg-slate-50"
                                            >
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
                                        <button type="submit" disabled={isLoading} className="px-6 py-2.5 bg-orange-500 text-white font-semibold rounded-lg hover:bg-orange-600 transition-colors shadow-lg shadow-orange-200 flex items-center gap-2 disabled:opacity-70 disabled:cursor-not-allowed">
                                            <TaskIcon size={16} /> {isLoading ? "Assigning..." : "Assign Task"}
                                        </button>
                                        <button type="button" onClick={() => { setCurrentView('task-assigning'); navigate('/mentor/assigned-tasks'); }} className="px-6 py-2.5 bg-white border border-slate-200 text-slate-700 font-semibold rounded-lg hover:bg-slate-50 transition-colors">
                                            View Assigned Tasks
                                        </button>
                                    </div>
                                </form>
                            </div>
                        </div>
                    ) : currentView === 'task-assigning' ? (
                        <div className="max-w-6xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
                            <div className="flex items-center justify-between mb-6">
                                <div>
                                    <h2 className="text-2xl font-bold text-slate-800 flex items-center gap-2">
                                        <TaskIcon size={24} className="text-orange-600" /> Assigned Tasks
                                    </h2>
                                    <p className="text-slate-500 mt-1">Assign and monitor domain-specific tasks.</p>
                                </div>
                                <button
                                    onClick={() => { setCurrentView('assign-task'); navigate('/mentor/assign-task'); }}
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
                                                <th className="px-6 py-4 text-right">Actions</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {tasks.length === 0 ? (
                                                <tr>
                                                    <td colSpan="10" className="p-12 text-center text-slate-400 italic">No tasks assigned yet.</td>
                                                </tr>
                                            ) : (
                                                tasks.map((task, idx) => (
                                                    <tr key={task.id || idx} className="hover:bg-slate-50 transition-colors">
                                                        <td className="px-6 py-4 font-semibold text-slate-800">{task.title}</td>
                                                        <td className="px-6 py-4 text-slate-700">
                                                            <div className="flex items-center gap-2">
                                                                <div className="w-6 h-6 rounded-full bg-orange-100 text-orange-600 flex items-center justify-center text-xs font-bold">
                                                                    {(task.assignedTo || 'U').charAt(0)}
                                                                </div>
                                                                {task.assignedTo}
                                                            </div>
                                                        </td>
                                                        <td className="px-6 py-4 text-slate-500 text-xs">{task.internEmail || task.email || "—"}</td>
                                                        <td className="px-6 py-4"><span className="text-slate-600 text-xs font-medium bg-slate-50 px-2 py-1 rounded border border-slate-100 whitespace-nowrap">{task.domain || "—"}</span></td>
                                                        <td className="px-6 py-4 text-slate-700">{task.assignedBy || "—"}</td>
                                                        <td className="px-6 py-4 text-slate-600 text-sm whitespace-nowrap">{task.assigned_at || task.createdAt ? formatIndianDateTime(task.assigned_at || task.createdAt) : "—"}</td>
                                                        <td className="px-6 py-4"><span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${task.priority === "Urgent" ? "bg-red-100 text-red-700 border-red-200" : task.priority === "High" ? "bg-orange-100 text-orange-700 border-orange-200" : task.priority === "Medium" ? "bg-yellow-100 text-yellow-700 border-yellow-200" : "bg-slate-100 text-slate-600 border-slate-200"}`}>{task.priority}</span></td>
                                                        <td className="px-6 py-4 text-slate-600 text-sm">{task.deadline ? task.deadline.split("T")[0] : "—"}</td>
                                                        <td className="px-6 py-4">
                                                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap ${task.status === "Completed" ? "bg-green-50 text-green-700 border-green-100" : task.status === "In Progress" ? "bg-blue-50 text-blue-700 border-blue-100" : "bg-yellow-50 text-yellow-700 border-yellow-100"}`}>
                                                                <span className={`w-1.5 h-1.5 rounded-full ${task.status === "Completed" ? "bg-green-500" : task.status === "In Progress" ? "bg-blue-500" : "bg-yellow-500"}`}></span>
                                                                {task.status || "Pending"}
                                                            </span>
                                                        </td>
                                                        <td className="px-6 py-4 text-right">
                                                            <button
                                                                onClick={() => handleCheckTask(task.id)}
                                                                disabled={task.isChecked}
                                                                className={`mr-3 px-3 py-1 rounded-md text-xs font-bold transition-colors ${task.isChecked
                                                                    ? 'bg-green-100 text-green-700 cursor-default'
                                                                    : 'bg-slate-100 text-slate-600 hover:bg-green-50 hover:text-green-600'
                                                                    }`}
                                                            >
                                                                {task.isChecked ? 'Checked' : 'Unchecked'}
                                                            </button>
                                                            <button
                                                                onClick={() => handleDeleteTask(task.id, task.title)}
                                                                className="text-slate-400 hover:text-red-500 transition-colors"
                                                                title="Delete Task"
                                                            >
                                                                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
                                                            </button>
                                                        </td>
                                                    </tr>
                                                ))
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        </div>
                    ) : (
                        <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden animate-in fade-in slide-in-from-bottom-4 duration-300">
                            <div className="p-6 border-b border-slate-100 flex justify-between items-center bg-orange-50/30">
                                <div>
                                    <h2 className="text-xl font-bold text-slate-800 flex items-center gap-2">
                                        <button onClick={() => navigate('/mentor')} className="p-1 hover:bg-orange-100 rounded-full transition-colors text-orange-600">
                                            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="19" y1="12" x2="5" y2="12"></line><polyline points="12 19 5 12 12 5"></polyline></svg>
                                        </button>
                                        {currentView === 'weekly-reports' ? 'Weekly Reports' : 'Daily Reports'}
                                    </h2>
                                    <p className="text-sm text-slate-500 mt-1 ml-8">System-wide {currentView === 'weekly-reports' ? 'weekly' : 'daily'} progress tracking</p>
                                </div>
                                <div className="flex gap-2">
                                    <span className="px-3 py-1 bg-orange-100 text-orange-700 rounded-full text-xs font-bold ring-1 ring-orange-200">
                                        {reportsData.length} New Reports
                                    </span>
                                </div>
                            </div>

                            {/* User Reports Table */}
                            <div className="overflow-x-auto">
                                <table className="w-full text-sm text-left border-collapse">
                                    <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                        <tr>
                                            <th className="px-6 py-4">ID</th>
                                            <th className="px-6 py-4">Project Name</th>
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
                                                    <div className="flex flex-col items-center gap-2">
                                                        <FileTextIcon size={40} />
                                                        <p>No daily reports found.</p>
                                                    </div>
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
                                                        {report.designation || 'Staff'}
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <p className="text-slate-700 font-medium">{report.name || report.createdBy}</p>
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <div className="text-slate-600 font-medium">{currentView === 'weekly-reports' ? getWeekOfMonth(report.date) : (report.date ? (report.date.includes('-') && report.date.split('-').length === 3 ? report.date.split('-').reverse().join('/') : report.date) : 'N/A')}</div>
                                                    </td>
                                                    <td className="px-6 py-4 text-slate-400 italic text-xs">
                                                        {report.day}
                                                    </td>
                                                    <td className="px-6 py-4">
                                                        <span className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider ${report.status === 'Completed' ? 'bg-green-100 text-green-700' :
                                                            report.status === 'Pending' ? 'bg-orange-100 text-orange-700' : 'bg-slate-100 text-slate-600'
                                                            }`}>
                                                            {report.status}
                                                        </span>
                                                    </td>
                                                    <td className="px-6 py-4 text-right">
                                                        <button
                                                            onClick={() => alert(`Report Details:\n${report.reportContent || 'No details content.'}`)}
                                                            className="text-orange-600 hover:text-orange-800 font-bold text-xs bg-orange-50 px-3 py-1.5 rounded-lg border border-orange-100 transition-colors"
                                                        >
                                                            VIEW CONTENT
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

                </main>
            </div>
        </div>
    );
};

// --- Components ---

const SidebarItem = ({ icon, label, active, onClick, hasSubmenu, isOpen, children }) => {
    const baseClasses = "flex items-center justify-between px-4 py-3 rounded-lg transition-all duration-200 cursor-pointer font-medium";
    const activeClasses = active
        ? "bg-orange-500 text-white shadow-md shadow-orange-200"
        : "text-slate-600 hover:bg-orange-50 hover:text-orange-600";

    return (
        <div>
            <div className={`${baseClasses} ${activeClasses} mb-1`} onClick={onClick}>
                <div className="flex items-center gap-3">
                    <span>{icon}</span>
                    <span className="text-sm">{label}</span>
                </div>
                {hasSubmenu && (
                    <ChevronDownIcon
                        size={14}
                        className={`transition-transform ${isOpen ? "rotate-180" : ""} ${active ? 'text-white' : 'text-slate-400'}`}
                    />
                )}
            </div>
            {isOpen && children}
        </div>
    );
};

const UserRow = ({ id, name, email, domain, loginTime, logoutTime, status }) => {
    return (
        <tr className="hover:bg-slate-50 transition-colors">
            <td className="px-6 py-4 font-mono text-xs text-slate-500">{id}</td>
            <td className="px-6 py-4 font-semibold text-slate-700 whitespace-nowrap">{name}</td>
            <td className="px-6 py-4 text-slate-500">{email}</td>
            <td className="px-6 py-4 text-slate-500">{domain}</td>
            <td className="px-6 py-4 text-slate-500 text-xs">{loginTime ? formatIndianDateTime(loginTime) : 'N/A'}</td>
            <td className="px-6 py-4 text-slate-500 text-xs">{logoutTime ? formatIndianDateTime(logoutTime) : 'N/A'}</td>
            <td className="px-6 py-4 text-center">
                <span className={`inline-block w-3 h-3 rounded-full ${status === 'online' ? 'bg-green-500 shadow-sm shadow-green-300' : status === 'deactivated' ? 'bg-red-500 shadow-sm shadow-red-300' : 'bg-slate-300'}`}></span>
            </td>
        </tr>
    );
};

const ActivityRow = ({ date, time, activity, status }) => (
    <tr className="hover:bg-slate-50 transition-colors">
        <td className="px-6 py-4 font-medium text-slate-700">
            {date} <span className="text-slate-400 text-xs ml-2"> - {time}</span>
        </td>
        <td className="px-6 py-4 flex items-center gap-2">
            <div className="p-1.5 bg-orange-100 text-orange-600 rounded-full"><InfoIcon size={12} /></div>
            <span className="text-slate-600">{activity}</span>
        </td>
        <td className="px-6 py-4">
            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-bold border whitespace-nowrap ${
                status === 'Online' ? 'bg-green-50 text-green-700 border-green-100' :
                status === 'Offline' ? 'bg-red-50 text-red-700 border-red-100' :
                'bg-yellow-50 text-yellow-700 border-yellow-100'
            }`}>
                <span className={`w-1.5 h-1.5 rounded-full ${
                    status === 'Online' ? 'bg-green-500' :
                    status === 'Offline' ? 'bg-red-500' :
                    'bg-yellow-500'
                }`}></span>
                {status}
            </span>
        </td>
    </tr>
);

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

// --- Icons ---
const HomeIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path><polyline points="9 22 9 12 15 12 15 22"></polyline></svg>
);
const UsersIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
);
const FileTextIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"></path><polyline points="14 2 14 8 20 8"></polyline><line x1="16" y1="13" x2="8" y2="13"></line><line x1="16" y1="17" x2="8" y2="17"></line><polyline points="10 9 9 9 8 9"></polyline></svg>
);
const SendIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
);
const LogOutIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>
);
const SearchIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><circle cx="11" cy="11" r="8"></circle><line x1="21" y1="21" x2="16.65" y2="16.65"></line></svg>
);
const MenuIcon = ({ size = 24 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="3" y1="12" x2="21" y2="12"></line><line x1="3" y1="6" x2="21" y2="6"></line><line x1="3" y1="18" x2="21" y2="18"></line></svg>
);
const BellIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"></path><path d="M13.73 21a2 2 0 0 1-3.46 0"></path></svg>
);
const XCircleIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>
);
const FilterIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"></polygon></svg>
);
const CheckCircleIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>
);
const ClockIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>
);
const InfoIcon = ({ size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
);
const TaskIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"></path><rect x="9" y="3" width="6" height="4" rx="2"></rect><path d="M9 14l2 2 4-4"></path></svg>
);
const ChevronDownIcon = ({ size = 20, className = "" }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}><polyline points="6 9 12 15 18 9"></polyline></svg>
);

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
    
    // Convert to ordinal (1st, 2nd, 3rd, 4th, 5th)
    const ordinals = ['', '1st', '2nd', '3rd', '4th', '5th'];
    return ordinals[weekNumber] || `${weekNumber}th`;
  } catch (error) {
    return 'N/A';
  }
};

export default SubAdmin;
