# Online Status Display Fix

## Problem
The superadmin panel was showing users as "Offline" in the logs and audit section even when they were actively online.

## Root Cause
The issue was in how the backend determined user online/offline status:

1. **In `auth_routes.py`**: The `get_dynamic_status()` function was incorrectly defined to accept a `user` object and simply returned the static `status` field from the database, which wasn't being updated in real-time.

2. **In `user_routes.py` and `admin_routes.py`**: Both endpoints were fetching `last_seen` timestamps from the database but the status determination logic was inconsistent:
   - `user_routes.py` was calling `get_dynamic_status(last_seen)` but the function wasn't using the timestamp
   - `admin_routes.py` had inline logic that checked if `last_seen` was within 300 seconds

3. **The `last_seen` field** is updated regularly through:
   - Login operations
   - Heartbeat operations (every 60 seconds from frontend)
   - Logout operations

## Solution

### 1. Updated `get_dynamic_status()` function in `auth_routes.py`
Changed the function to properly analyze the `last_seen` timestamp:
- Returns "Online" if `last_seen` is within 5 minutes (300 seconds)
- Returns "Offline" if `last_seen` is older than 5 minutes or null
- Returns "Deactivated" if the user is deactivated (handled separately)

### 2. Updated `user_routes.py`
- Now properly passes the `last_seen` timestamp to `get_dynamic_status()`
- Added handling for deactivated users
- Removed unused imports

### 3. Updated `admin_routes.py`
- Now uses the same `get_dynamic_status()` function from `auth_routes.py` for consistency
- Removed duplicate inline logic
- Added handling for deactivated users
- Removed unused imports

## How It Works Now

1. When the frontend calls `/api/users` or `/api/admins`:
   - Backend fetches all users/admins from the database
   - Backend fetches the `last_seen` map (username → last_seen timestamp)
   - For each user/admin, backend calls `get_dynamic_status(last_seen)`
   - The function checks if the user was active within the last 5 minutes
   - Returns real-time status: "Online", "Offline", or "Deactivated"

2. The frontend's `fetchLogsData()` function in `SuperAdmin.jsx`:
   - Calls both `/api/logs`, `/api/users`, and `/api/admins`
   - Uses the dynamically calculated status from users/admins
   - Displays accurate online/offline status in the logs and audit section

## Testing
To verify the fix:
1. Log in as a user
2. Open the superadmin panel
3. Navigate to "Logs & Audit" section
4. The user should show as "Online" (green status)
5. Wait for 5+ minutes without any activity
6. The user should now show as "Offline" (gray status)

## Benefits
- ✅ Real-time accurate status display
- ✅ Consistent logic across all endpoints
- ✅ Centralized status determination in one function
- ✅ Proper handling of edge cases (null timestamps, deactivated users)
- ✅ Cleaner, more maintainable code