
import http.server
import json
import os
import uuid
import threading
import urllib.request
import urllib.error
from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from urllib.parse import urlsplit
from http.server import SimpleHTTPRequestHandler


# Folders
WEB_ROOT = r"C:\MyWebsite"
DATA_FOLDER = r"C:\MyWebsite"

DATA_FILE = os.path.join(DATA_FOLDER, "visitors.txt")
JSON_FILE = os.path.join(DATA_FOLDER, "visitors.json")

os.makedirs(DATA_FOLDER, exist_ok=True)

# Prevent simultaneous local file writes from interfering
data_lock = threading.Lock()
EST = timezone(timedelta(hours=-5), "EST")


# Cloudflare D1 connection
CLOUDFLARE_URL = os.environ.get(
    "CF_VISITOR_API_URL",
    ""
)

CLOUDFLARE_TOKEN = os.environ.get(
    "CF_VISITOR_API_TOKEN",
    ""
)

# Read-only statistics endpoint used by the local data page.
CLOUDFLARE_STATS_URL = "https://get.windows11now.workers.dev/api/visitor-stats"


def save_to_d1(visitor):
    """Send a visitor record to Cloudflare D1 through the Worker."""

    if not CLOUDFLARE_URL or not CLOUDFLARE_TOKEN:
        print("WARNING: Cloudflare D1 credentials are not configured.")
        return

    try:
        data = json.dumps(visitor).encode("utf-8")

        request = urllib.request.Request(
            CLOUDFLARE_URL,
            data=data,
            headers={
                "Content-Type": "application/json",
                "Authorization": f"Bearer {CLOUDFLARE_TOKEN}",
                "User-Agent": "MyWebsite-Visitor-Collector/1.0"
            },
            method="POST"
        )

        with urllib.request.urlopen(request, timeout=10) as response:
            result = json.loads(response.read().decode("utf-8"))

            if result.get("success"):
                print("Visitor saved to Cloudflare D1.")
            else:
                print("Cloudflare D1 rejected visitor:", result)

    except urllib.error.HTTPError as error:
        print("[D1 HTTP ERROR]", error.code)
        print("Response headers:", dict(error.headers))
        print("Response body:", error.read().decode("utf-8", errors="replace"))

    except urllib.error.URLError as error:
        print("[D1 CONNECTION ERROR]", error.reason)

    except Exception as error:
        print("[D1 OTHER ERROR]", repr(error))


def current_time():
    return datetime.now(timezone.utc).astimezone(EST).strftime(
        "%Y-%m-%d %H:%M:%S %Z"
    )


def load_visitors():
    if not os.path.exists(JSON_FILE):
        return []

    with open(JSON_FILE, "r", encoding="utf-8") as file:
        return json.load(file)


def save_visitors(visitors):
    with open(JSON_FILE, "w", encoding="utf-8") as file:
        json.dump(visitors, file, indent=4, ensure_ascii=False)


def visitor_category(value):
    return "Unknown (bot)" if value == "Unknown" else value


def identify_browser(ua):

    if "Edg/" in ua:
        browser = "Microsoft Edge"
        version = ua.split("Edg/")[1].split()[0]

    elif "OPR/" in ua:
        browser = "Opera"
        version = ua.split("OPR/")[1].split()[0]

    elif "Firefox/" in ua:
        browser = "Firefox"
        version = ua.split("Firefox/")[1].split()[0]

    elif "Chrome/" in ua:
        browser = "G***le Chrome"
        version = ua.split("Chrome/")[1].split()[0]

    elif "Safari/" in ua:
        browser = "Safari"
        version = (
            ua.split("Version/")[1].split()[0]
            if "Version/" in ua else "Unknown"
        )

    else:
        browser = "Unknown"
        version = "Unknown"

    if "Windows NT 10.0" in ua:
        os_name = "Windows 10/11"
    elif "Windows NT 6.3" in ua:
        os_name = "Windows 8.1"
    elif "Windows NT 6.2" in ua:
        os_name = "Windows 8"
    elif "Windows NT 6.1" in ua:
        os_name = "Windows 7"
    elif "Android" in ua:
        os_name = "Android"
    elif "iPhone" in ua or "iPad" in ua:
        os_name = "iOS"
    elif "Mac OS X" in ua:
        os_name = "macOS"
    elif "Linux" in ua:
        os_name = "Linux"
    else:
        os_name = "Unknown"

    if "Win64" in ua or "x86_64" in ua or "x64" in ua:
        architecture = "64-bit"
    elif "Win32" in ua or "i686" in ua:
        architecture = "32-bit"
    else:
        architecture = "Unknown"

    return browser, version, os_name, architecture


class MyHandler(http.server.SimpleHTTPRequestHandler):

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_ROOT, **kwargs)

    def get_visitor_id(self):
        cookies = SimpleCookie()
        cookies.load(self.headers.get("Cookie", ""))

        if "visitor_id" in cookies:
            return cookies["visitor_id"].value, False

        return uuid.uuid4().hex, True


    # Clean URLs: automatically append .html
    def translate_path(self, path):
        path = super().translate_path(path)

        if not os.path.exists(path):
            if os.path.isfile(path + ".html"):
                path += ".html"

        return path

    def serve_d1_visitor_stats(self):
        return serve_d1_visitor_stats(self)

    def do_GET(self):
        if urlsplit(self.path).path == "/api/visitor-stats":
            self.serve_d1_visitor_stats()
            return

        self.visitor_id, self.new_visitor = self.get_visitor_id()

        if self.new_visitor:
            ua = self.headers.get("User-Agent", "Unknown")
            browser, version, os_name, architecture = identify_browser(ua)

            visitor = {
                "visitor_id": self.visitor_id,
                "ip": self.client_address[0],
                "browser": visitor_category(browser),
                "browser_version": version,
                "operating_system": visitor_category(os_name),
                "architecture": visitor_category(architecture),
                "platform_version_hint": self.headers.get(
                    "Sec-CH-UA-Platform-Version", "Not provided"
                ),
                "language": self.headers.get("Accept-Language", "Unknown"),
                "referer": self.headers.get("Referer", "Direct"),
                "page": urlsplit(self.path).path,
                "date": current_time(),
                "location": None
            }

            with data_lock:
                visitors = load_visitors()
                visitors.append(visitor)
                save_visitors(visitors)

                with open(DATA_FILE, "a", encoding="utf-8") as file:
                    file.write("\n")
                    file.write("=" * 55 + "\n")
                    file.write("NEW VISITOR\n")
                    file.write("=" * 55 + "\n")
                    for key, value in visitor.items():
                        file.write(
                            f"{key.replace('_', ' ').title()}: {value}\n"
                        )
                    file.write("=" * 55 + "\n")

            save_to_d1(visitor)
            print("New visitor:", browser, "-", self.client_address[0])

        super().do_GET()

    def end_headers(self):
        self.send_header(
            "Accept-CH",
            "Sec-CH-UA-Platform-Version, Sec-CH-UA-Arch, Sec-CH-UA-Bitness"
        )

        if getattr(self, "new_visitor", False):
            self.send_header(
                "Set-Cookie",
                f"visitor_id={self.visitor_id}; Max-Age=31536000; "
                "Path=/; HttpOnly; SameSite=Lax"
            )

        super().end_headers()


def serve_d1_visitor_stats(self):
    """Retrieve shared visitor statistics from Cloudflare D1."""

    if not CLOUDFLARE_STATS_URL:
        payload = json.dumps({
            "error": "Cloudflare statistics URL is not configured."
        }).encode("utf-8")

        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(payload)
        return

    try:
        request = urllib.request.Request(
            CLOUDFLARE_STATS_URL,
            headers={
                "Accept": "application/json",
                "User-Agent": "MyWebsite-Visitor-Collector/1.0"
            },
            method="GET"
        )

        with urllib.request.urlopen(request, timeout=20) as response:
            payload = response.read()

        # Verify JSON before forwarding it
        json.loads(payload.decode("utf-8"))

        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    except urllib.error.HTTPError as error:
        body = error.read().decode("utf-8", errors="replace")

        print("\n[CLOUDFLARE STATS ERROR]")
        print("HTTP status:", error.code)
        print("Response headers:", dict(error.headers))
        print("Response body:", body)
        print("Requested URL:", CLOUDFLARE_STATS_URL)

        payload = json.dumps({
            "error": f"Cloudflare returned HTTP {error.code}.",
            "details": body
        }).encode("utf-8")

        self.send_response(502)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

    except Exception as error:
        print("[STATS CONNECTION ERROR]", repr(error))

        payload = json.dumps({
            "error": str(error)
        }).encode("utf-8")

        self.send_response(502)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(payload)

        """Proxy chart data from the Cloudflare Worker so local and hosted
        data.html pages read the exact same D1 database."""
        if not CLOUDFLARE_STATS_URL:
            payload = json.dumps({
                "error": "CF_VISITOR_STATS_URL or CF_VISITOR_API_URL is not configured."
            }).encode("utf-8")
            self.send_response(503)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return

        try:
            request = urllib.request.Request(
                CLOUDFLARE_STATS_URL,
                headers={"Accept": "application/json"},
                method="GET"
            )
            with urllib.request.urlopen(request, timeout=15) as response:
                payload = response.read()

            # Validate that the Worker returned JSON before forwarding it.
            json.loads(payload.decode("utf-8"))

            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        except urllib.error.HTTPError as error:
            payload = json.dumps({
                "error": f"Cloudflare statistics endpoint returned HTTP {error.code}."
            }).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        except Exception as error:
            payload = json.dumps({
                "error": f"Could not retrieve D1 statistics: {error}"
            }).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    def do_GET(self):
                # Handle D1 statistics API requests
        if urlsplit(self.path).path == "/api/visitor-stats":
            self.serve_d1_visitor_stats()
            return
        # This API request must not itself be counted as a website visit.
        if urlsplit(self.path).path == "/api/visitor-stats":
            self.serve_d1_visitor_stats()
            return

        self.visitor_id, self.new_visitor = self.get_visitor_id()

        if self.new_visitor:

            ua = self.headers.get("User-Agent", "Unknown")

            browser, version, os_name, architecture = identify_browser(ua)

            visitor = {
                "visitor_id": self.visitor_id,
                "ip": self.client_address[0],
                "browser": visitor_category(browser),
                "browser_version": version,
                "operating_system": visitor_category(os_name),
                "architecture": visitor_category(architecture),
                "platform_version_hint": self.headers.get(
                    "Sec-CH-UA-Platform-Version", "Not provided"
                ),
                "language": self.headers.get("Accept-Language", "Unknown"),
                "referer": self.headers.get("Referer", "Direct"),
                "page": urlsplit(self.path).path,
                "date": current_time(),
                "location": None
            }

            # Save to JSON
            with data_lock:
                visitors = load_visitors()
                visitors.append(visitor)
                save_visitors(visitors)

                # Save to human-readable text
                with open(DATA_FILE, "a", encoding="utf-8") as file:

                    file.write("\n")
                    file.write("=" * 55 + "\n")
                    file.write("NEW VISITOR\n")
                    file.write("=" * 55 + "\n")

                    for key, value in visitor.items():
                        file.write(
                            f"{key.replace('_', ' ').title()}: {value}\n"
                        )

                    file.write("=" * 55 + "\n")

            # Save to Cloudflare D1
            save_to_d1(visitor)

            print("New visitor:", browser, "-", self.client_address[0])

        super().do_GET()


    def end_headers(self):

        self.send_header(
            "Accept-CH",
            "Sec-CH-UA-Platform-Version, Sec-CH-UA-Arch, Sec-CH-UA-Bitness"
        )

        if getattr(self, "new_visitor", False):
            self.send_header(
                "Set-Cookie",
                f"visitor_id={self.visitor_id}; Max-Age=31536000; "
                "Path=/; HttpOnly; SameSite=Lax"
            )

        super().end_headers()


server = http.server.ThreadingHTTPServer(
    ("192.168.1.208", 55555), MyHandler
)

print("Website running at http://192.168.1.208:55555")
print("Visitor data saved to:", DATA_FILE)
print("JSON data saved to:", JSON_FILE)
print("Cloudflare D1 writes:", "Configured" if CLOUDFLARE_URL and CLOUDFLARE_TOKEN else "Not configured")
print("Cloudflare D1 statistics:", CLOUDFLARE_STATS_URL or "Not configured")

server.serve_forever()
