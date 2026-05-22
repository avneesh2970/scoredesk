import os
import re

directory = r'c:\Users\naman\OneDrive\Desktop\ISMS\frontend\templates'

files_to_fix = ['Admin.jsx', 'SubAdmin.jsx', 'Dashboard.jsx']

for filename in files_to_fix:
    filepath = os.path.join(directory, filename)
    if not os.path.exists(filepath):
        continue
        
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    # We will use regex to find the useEffect block that contains beforeunload
    # and replace it with a simple heartbeat useEffect
    
    # Regex to match the whole useEffect that has beforeunload
    pattern = re.compile(r'useEffect\(\(\)\s*=>\s*\{[^}]*handleBeforeUnload[\s\S]*?window\.removeEventListener\([\'"]beforeunload[\'"][\s\S]*?\}\s*,\s*\[.*?\]\);', re.MULTILINE)
    
    replacement = """useEffect(() => {
    const heartbeatInterval = setInterval(() => {
      fetchWithSession(`${API_BASE_URL}/api/session/heartbeat`, { method: "POST" })
        .catch(err => console.warn("Heartbeat failed:", err));
    }, 60000);
    return () => clearInterval(heartbeatInterval);
  }, []);"""

    new_content = pattern.sub(replacement, content)
    
    # If Dashboard.jsx uses handlePageHide instead of handleBeforeUnload:
    pattern2 = re.compile(r'useEffect\(\(\)\s*=>\s*\{[^}]*handlePageHide[\s\S]*?window\.removeEventListener\([\'"]beforeunload[\'"][\s\S]*?\}\s*,\s*\[.*?\]\);', re.MULTILINE)
    new_content = pattern2.sub(replacement, new_content)

    if new_content != content:
        with open(filepath, 'w', encoding='utf-8') as f:
            f.write(new_content)
        print(f"Successfully fixed {filename}")
    else:
        print(f"No match found in {filename}")

