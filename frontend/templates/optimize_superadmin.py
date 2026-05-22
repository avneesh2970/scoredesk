import re

file_path = r'c:\Users\naman\OneDrive\Desktop\ISMS\frontend\templates\SuperAdmin.jsx'

with open(file_path, 'r', encoding='utf-8') as f:
    content = f.read()

# Replace the Promise.all array
new_content = content.replace(
    """      const [logsResponse, activityResponse, usersResponse, adminsResponse] = await Promise.all([
        fetchWithSession(`${API_BASE_URL}/api/logs?latest=1`),
        fetchWithSession(`${API_BASE_URL}/api/activity`),
        fetchWithSession(`${API_BASE_URL}/api/users`),
        fetchWithSession(`${API_BASE_URL}/api/admins`),
      ]);""",
    """      const [logsResponse, usersResponse, adminsResponse] = await Promise.all([
        fetchWithSession(`${API_BASE_URL}/api/logs?latest=1`),
        fetchWithSession(`${API_BASE_URL}/api/users`),
        fetchWithSession(`${API_BASE_URL}/api/admins`),
      ]);"""
)

# Replace the payload parsing
new_content = new_content.replace(
    """      const logsPayload = await logsResponse.json();
      const activityPayload = activityResponse.ok ? await activityResponse.json() : [];
      const logsArray = Array.isArray(logsPayload) ? logsPayload : [];
      const activitiesArray = Array.isArray(activityPayload) ? activityPayload : [];""",
    """      const logsPayload = await logsResponse.json();
      const logsArray = Array.isArray(logsPayload) ? logsPayload : [];"""
)

# Replace the scoping for activities
new_content = new_content.replace(
    """      const { adminDomain, isSpecialDomain } = getUserAccessScope(currentUser);
      const scopedActivities = isSpecialDomain
        ? activitiesArray
        : activitiesArray.filter((activity) => (activity.domain || activity.Domain || "") === adminDomain);
      const scopedLogs = isSpecialDomain
        ? logsArray
        : logsArray.filter((log) => (log.domain || "") === adminDomain);""",
    """      const { adminDomain, isSpecialDomain } = getUserAccessScope(currentUser);
      const scopedLogs = isSpecialDomain
        ? logsArray
        : logsArray.filter((log) => (log.domain || "") === adminDomain);"""
)

# Replace the merge function usage
new_content = new_content.replace(
    """      const filteredLogs = mergeLogsWithActivityIdle(
        scopedLogs,
        scopedActivities
      ).map((log) => {""",
    """      const filteredLogs = scopedLogs.map((log) => {"""
)

with open(file_path, 'w', encoding='utf-8') as f:
    f.write(new_content)

print("SuperAdmin.jsx optimized")
