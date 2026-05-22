import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getApiUrl } from './config';
import { formatIndianDateTime } from './dateTime';

const getStoredUser = () => {
    try {
        const stored = localStorage.getItem('currentUser');
        return stored ? JSON.parse(stored) : null;
    } catch {
        return null;
    }
};

const normalize = (value) => String(value || '').trim().toLowerCase();
const HEARTBEAT_MS = 60000;

const Dashboard = () => {
    const navigate = useNavigate();
    const [currentUser, setCurrentUser] = useState(getStoredUser);
    const [tasks, setTasks] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const closeSentRef = useRef(false);

    const assignedTasks = useMemo(() => {
        const username = normalize(currentUser?.username);
        const email = normalize(currentUser?.email);
        const userId = String(currentUser?.id || '').trim();
        const customId = String(currentUser?.custom_id || '').trim();

        return tasks.filter((task) => {
            const taskAssignee = normalize(task.assignedTo);
            const taskEmail = normalize(task.email || task.internEmail);
            const taskUserId = String(task.userId || '').trim();
            return (
                (username && taskAssignee === username) ||
                (email && taskEmail === email) ||
                (userId && taskUserId === userId) ||
                (customId && taskUserId === customId)
            );
        });
    }, [tasks, currentUser]);

    useEffect(() => {
        let isMounted = true;

        const fetchDashboard = async () => {
            setLoading(true);
            setError('');

            try {
                const [sessionRes, tasksRes] = await Promise.all([
                    fetch(getApiUrl('/api/session'), { credentials: 'include' }),
                    fetch(getApiUrl('/api/tasks'), { credentials: 'include' }),
                ]);

                if (!sessionRes.ok) {
                    localStorage.removeItem('currentUser');
                    navigate('/', { replace: true });
                    return;
                }

                const sessionData = await sessionRes.json();
                const storedUser = getStoredUser();
                const activeUser = storedUser?.username
                    ? { ...sessionData?.user, ...storedUser, email: storedUser.email || sessionData?.user?.email }
                    : sessionData?.user;
                if (isMounted && activeUser) {
                    setCurrentUser(activeUser);
                    localStorage.setItem('currentUser', JSON.stringify(activeUser));
                }

                if (!tasksRes.ok) {
                    throw new Error('Failed to fetch assigned tasks.');
                }

                const tasksData = await tasksRes.json();
                if (isMounted) {
                    setTasks(Array.isArray(tasksData) ? tasksData : []);
                }
            } catch (err) {
                if (isMounted) {
                    setError(err.message || 'Unable to load assigned tasks.');
                }
            } finally {
                if (isMounted) {
                    setLoading(false);
                }
            }
        };

        fetchDashboard();

        return () => {
            isMounted = false;
        };
    }, [navigate]);

    useEffect(() => {
        const getActiveUsername = () => {
            const storedUser = getStoredUser();
            return currentUser?.username || storedUser?.username;
        };

        const sendSessionEvent = (path, timeKey) => {
            const username = getActiveUsername();
            if (!username) return false;

            const payload = new URLSearchParams({
                username,
                role: currentUser?.role || getStoredUser()?.role || 'User',
                [timeKey]: new Date().toISOString(),
            });

            fetch(getApiUrl(path), {
                method: 'POST',
                credentials: 'include',
                keepalive: true,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                body: payload,
            }).catch(() => {});

            return true;
        };

        const sendHeartbeat = () => sendSessionEvent('/api/heartbeat', 'seenAt');

        const notifyCloseSession = () => {
            const username = getActiveUsername();
            if (!username || closeSentRef.current) return;

            closeSentRef.current = true;
            const payload = new URLSearchParams({
                username,
                role: currentUser?.role || getStoredUser()?.role || 'User',
                closedAt: new Date().toISOString(),
                reason: 'window_closed',
            });

            navigator.sendBeacon?.(getApiUrl('/api/session/close'), payload);

            fetch(getApiUrl('/api/session/close'), {
                method: 'POST',
                credentials: 'include',
                keepalive: true,
                headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
                body: payload,
            }).catch(() => {});
        };

                sendHeartbeat();
        const heartbeatTimer = window.setInterval(sendHeartbeat, HEARTBEAT_MS);

                
        return () => {
            window.clearInterval(heartbeatTimer);
                                };
    }, [currentUser]);

    const handleLogout = async () => {
        closeSentRef.current = true;
        try {
            await fetch(getApiUrl('/api/logout'), {
                method: 'POST',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ username: currentUser?.username, role: currentUser?.role || 'User' }),
            });
        } finally {
            localStorage.removeItem('currentUser');
            localStorage.removeItem('token');
            navigate('/', { replace: true });
        }
    };

    const handleUpdateTaskStatus = async (taskId, newStatus) => {
        try {
            const res = await fetch(getApiUrl(`/api/tasks/${taskId}`), {
                method: 'PUT',
                credentials: 'include',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ status: newStatus }),
            });
            if (res.ok) {
                setTasks((prev) => prev.map(t => t.id === taskId ? { ...t, status: newStatus } : t));
            } else {
                const err = await res.json();
                alert(`Failed to update task status: ${err.error || 'Unknown error'}`);
            }
        } catch (err) {
            console.error('Error updating task status:', err);
            alert('Failed to connect to the server');
        }
    };

    return (
        <div className="min-h-screen bg-slate-50 text-slate-800">
            <header className="bg-white border-b border-slate-200">
                <div className="max-w-6xl mx-auto px-6 py-5 flex items-center justify-between">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">User Dashboard</p>
                        <h1 className="text-2xl font-bold">Welcome, {currentUser?.username || 'User'}</h1>
                    </div>
                    <button
                        type="button"
                        onClick={handleLogout}
                        className="px-4 py-2 bg-white border border-slate-200 rounded-lg text-sm font-semibold text-slate-700 hover:bg-slate-50"
                    >
                        Logout
                    </button>
                </div>
            </header>

            <main className="max-w-6xl mx-auto px-6 py-8">
                <div className="mb-6 flex items-end justify-between gap-4">
                    <div>
                        <h2 className="text-xl font-bold">Assigned Tasks</h2>
                        <p className="text-sm text-slate-500 mt-1">Tasks assigned to you in the software.</p>
                    </div>
                    <span className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-100 text-xs font-bold">
                        {assignedTasks.length} Assigned
                    </span>
                </div>

                {error && (
                    <div className="mb-4 rounded-lg border border-red-100 bg-red-50 px-4 py-3 text-sm font-medium text-red-700">
                        {error}
                    </div>
                )}

                <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead className="bg-slate-50 text-slate-500 uppercase text-xs font-semibold">
                                <tr>
                                    <th className="px-6 py-4">Task</th>
                                    <th className="px-6 py-4">Assigned To</th>
                                    <th className="px-6 py-4">Assigned By</th>
                                    <th className="px-6 py-4">Assigned On</th>
                                    <th className="px-6 py-4">Priority</th>
                                    <th className="px-6 py-4">Deadline</th>
                                    <th className="px-6 py-4">Status</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {loading ? (
                                    <tr>
                                        <td colSpan="7" className="p-12 text-center text-slate-400 font-medium">Loading assigned tasks...</td>
                                    </tr>
                                ) : assignedTasks.length === 0 ? (
                                    <tr>
                                        <td colSpan="7" className="p-12 text-center text-slate-400 italic">No tasks assigned to you yet.</td>
                                    </tr>
                                ) : (
                                    assignedTasks.map((task) => (
                                        <tr key={task.id} className="hover:bg-slate-50 transition-colors align-top">
                                            <td className="px-6 py-4 min-w-64">
                                                <p className="font-bold text-slate-800">{task.title || 'Untitled Task'}</p>
                                                <p className="text-sm text-slate-500 mt-1">{task.description || 'No description provided.'}</p>
                                            </td>
                                            <td className="px-6 py-4 text-slate-700 whitespace-nowrap">{task.assignedTo || currentUser?.username || '-'}</td>
                                            <td className="px-6 py-4 text-slate-700 whitespace-nowrap">{task.assignedBy || '-'}</td>
                                            <td className="px-6 py-4 text-slate-600 text-sm whitespace-nowrap">
                                                {task.assigned_at || task.createdAt ? formatIndianDateTime(task.assigned_at || task.createdAt) : '-'}
                                            </td>
                                            <td className="px-6 py-4">
                                                <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wide border ${task.priority === 'Urgent' ? 'bg-red-100 text-red-700 border-red-200' : task.priority === 'High' ? 'bg-amber-100 text-amber-700 border-amber-200' : task.priority === 'Medium' ? 'bg-yellow-100 text-yellow-700 border-yellow-200' : 'bg-slate-100 text-slate-600 border-slate-200'}`}>
                                                    {task.priority || '-'}
                                                </span>
                                            </td>
                                            <td className="px-6 py-4 text-slate-600 text-sm whitespace-nowrap">{task.deadline ? String(task.deadline).split('T')[0] : '-'}</td>
                                            <td className="px-6 py-4">
                                                <select
                                                    value={task.status || 'Pending'}
                                                    onChange={(e) => handleUpdateTaskStatus(task.id, e.target.value)}
                                                    className={`text-xs font-bold border rounded-md px-2.5 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500 cursor-pointer ${task.status === 'Completed' ? 'bg-green-50 text-green-700 border-green-100' : task.status === 'In Progress' ? 'bg-blue-50 text-blue-700 border-blue-100' : 'bg-yellow-50 text-yellow-700 border-yellow-100'}`}
                                                >
                                                    <option value="Pending">Pending</option>
                                                    <option value="In Progress">In Progress</option>
                                                    <option value="Completed">Completed</option>
                                                </select>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </main>
        </div>
    );
};

export default Dashboard;
