import sys

file_path = r'c:\Users\naman\OneDrive\Desktop\ISMS\frontend\templates\SuperAdmin.jsx'

with open(file_path, 'r', encoding='utf-8') as f:
    lines = f.readlines()

new_content = """  useEffect(() => {
    const heartbeatInterval = setInterval(() => {
      fetchWithSession(`${API_BASE_URL}/api/session/heartbeat`, { method: "POST" })
        .catch(err => console.warn("Heartbeat failed:", err));
    }, 60000);

    return () => clearInterval(heartbeatInterval);
  }, []);
"""

with open(file_path, 'w', encoding='utf-8') as f:
    f.writelines(lines[:860])
    f.write(new_content)
    f.writelines(lines[902:])

print("Successfully replaced SuperAdmin.jsx beforeunload logic.")
