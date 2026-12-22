
import http.server
import json
import os
import uuid
import threading
import urllib.request
import urllib.error
import traceback
import math
import re
import time

from datetime import datetime, timedelta, timezone
from http.cookies import SimpleCookie
from urllib.parse import urlsplit


# ============================================================
# FOLDERS
# ============================================================

WEB_ROOT = r"C:\MyWebsite"
DATA_FOLDER = r"C:\MyWebsite"

DATA_FILE = os.path.join(DATA_FOLDER, "visitors.txt")
JSON_FILE = os.path.join(DATA_FOLDER, "visitors.json")

os.makedirs(DATA_FOLDER, exist_ok=True)

# Prevent simultaneous local visitor-data writes from interfering.
data_lock = threading.Lock()
navigation_lock = threading.Lock()
navigation_history = {}

EST = timezone(timedelta(hours=-5), "EST")


# ============================================================
# CLOUDFLARE D1 CONNECTION
# ============================================================

CLOUDFLARE_URL = os.environ.get(
    "CF_VISITOR_API_URL",
    ""
)

CLOUDFLARE_TOKEN = os.environ.get(
    "CF_VISITOR_API_TOKEN",
    ""
)

CLOUDFLARE_GEOLOCATION_URL = os.environ.get(
    "CF_VISITOR_GEOLOCATION_API_URL",
    ""
)

# Read-only statistics endpoint.
CLOUDFLARE_STATS_URL = (
    "https://get.windows11now.workers.dev/api/visitor-stats"
)
CLOUDFLARE_LANGUAGE_STATS_URL = (
    "https://get.windows11now.workers.dev/api/language-stats"
)
CLOUDFLARE_GLOBE_URL = (
    "https://get.windows11now.workers.dev/api/visitor-globe"
)
CLOUDFLARE_BOT_SCORE_STATS_URL = (
    "https://get.windows11now.workers.dev/api/bot-score-stats"
)


def save_to_d1(visitor):
    """Send a visitor record to Cloudflare D1 through the Worker."""

    if not CLOUDFLARE_URL or not CLOUDFLARE_TOKEN:
        print("WARNING: Cloudflare D1 credentials are not configured.")
        return None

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
                print("Visitor visit recorded in Cloudflare D1.")
                return result
            else:
                print("Cloudflare D1 rejected visitor:", result)
                return None

    except urllib.error.HTTPError as error:
        print("[D1 HTTP ERROR]", error.code)
        print("Response headers:", dict(error.headers))
        print("Response body:", error.read().decode(
            "utf-8", errors="replace"
        ))
        return None

    except urllib.error.URLError as error:
        print("[D1 CONNECTION ERROR]", error.reason)
        return None

    except Exception as error:
        print("[D1 OTHER ERROR]", repr(error))
        return None


def update_geolocation_in_d1(visitor_id, geolocation, geo_accuracy):
    """Update an existing visitor's geolocation through the Worker."""

    if not CLOUDFLARE_TOKEN:
        raise RuntimeError("Cloudflare D1 credentials are not configured.")

    endpoint = CLOUDFLARE_GEOLOCATION_URL
    if not endpoint and CLOUDFLARE_URL:
        parsed_url = urlsplit(CLOUDFLARE_URL)
        if parsed_url.path.endswith("/api/add-visitor"):
            endpoint = parsed_url._replace(
                path=parsed_url.path[:-len("add-visitor")] +
                "update-geolocation",
                query="",
                fragment=""
            ).geturl()

    if not endpoint:
        raise RuntimeError(
            "Cloudflare geolocation API URL is not configured. "
            "Set CF_VISITOR_GEOLOCATION_API_URL or use an "
            "CF_VISITOR_API_URL ending in /api/add-visitor."
        )

    data = json.dumps({
        "visitor_id": visitor_id,
        "geolocation": geolocation,
        "geo_accuracy": geo_accuracy
    }).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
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

    if not result.get("success"):
        raise RuntimeError(f"Cloudflare D1 rejected geolocation: {result}")


def update_bot_in_d1(visitor_id, bot_score, detection_reasons,
                      webdriver=False, javascript_confirmed=False):
    if not CLOUDFLARE_URL or not CLOUDFLARE_TOKEN:
        raise RuntimeError("Cloudflare D1 credentials are not configured.")

    parsed_url = urlsplit(CLOUDFLARE_URL)
    endpoint = parsed_url._replace(
        path="/api/update-bot-detection",
        query="",
        fragment=""
    ).geturl()
    data = json.dumps({
        "visitor_id": visitor_id,
        "bot_score": bot_score,
        "detection_reasons": detection_reasons,
        "webdriver": webdriver,
        "javascript_confirmed": javascript_confirmed
    }).encode("utf-8")
    request = urllib.request.Request(
        endpoint,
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
    if not result.get("success"):
        raise RuntimeError(f"Cloudflare D1 rejected bot update: {result}")


def update_bot_in_json(visitor_id, bot_score, detection_reasons):
    with data_lock:
        event = {
            "event": "bot_detection_update",
            "visitor_id": visitor_id,
            "bot_score": bot_score,
            "detection_reasons": detection_reasons
        }
        with open(JSON_FILE, "a", encoding="utf-8") as file:
            file.write(json.dumps(event, ensure_ascii=False) + "\n")


# ============================================================
# TIME AND VISITOR DATA
# ============================================================

def current_time():
    return datetime.now(timezone.utc).astimezone(EST).strftime(
        "%Y-%m-%d %H:%M:%S %Z"
    )


def save_visitor_locally(visitor, visits):
    """Append a visitor record using the visit count returned by D1."""
    with data_lock:
        archived = dict(visitor)
        archived["visits"] = visits
        with open(JSON_FILE, "a", encoding="utf-8") as file:
            file.write(json.dumps(archived, ensure_ascii=False) + "\n")


def update_geolocation_in_json(visitor_id, geolocation, geo_accuracy):
    """Append a geolocation update to the local write-only archive."""
    with data_lock:
        event = {
            "event": "geolocation_update",
            "visitor_id": visitor_id,
            "geolocation": geolocation,
            "geo_accuracy": geo_accuracy
        }
        with open(JSON_FILE, "a", encoding="utf-8") as file:
            file.write(json.dumps(event, ensure_ascii=False) + "\n")
        with open(DATA_FILE, "a", encoding="utf-8") as file:
            file.write("\nGEOLOCATION UPDATED\n")
            file.write(f"Visitor ID: {visitor_id}\n")
            file.write(
                "Geolocation: "
                f"{json.dumps(geolocation, ensure_ascii=False)}\n"
            )
            file.write(f"Geo Accuracy: {geo_accuracy}\n")
    return True


def visitor_category(value):
    return "Unknown (bot)" if value == "Unknown" else value


def detect_explicit_bot(user_agent):
    ua = (user_agent or "").strip()
    if not ua or ua.lower() in ("unknown", "not provided"):
        return 30, ["missing_user_agent"]

    patterns = [
        (r"(googlebot|bingbot|slurp|duckduckbot|baiduspider|yandexbot|"
         r"applebot|facebookexternalhit|twitterbot|crawler|spider|"
         r"headlesschrome|phantomjs)", "user_agent=crawler"),
        (r"(python-requests|curl|wget|scrapy|httpclient|libwww-perl)",
         "user_agent=automated_client")
    ]
    for pattern, reason in patterns:
        if re.search(pattern, ua, re.I):
            return 100, [reason]
    return 0, []


def detect_header_consistency(headers):
    ua = headers.get("User-Agent", "")
    accept = headers.get("Accept", "")
    sec_ch_ua = headers.get("Sec-CH-UA", "")
    reasons = []
    if ua and not ua.lower().startswith("mozilla/") and not accept:
        reasons.append("strongly_inconsistent_headers")
    if sec_ch_ua and "Mozilla/" not in ua:
        reasons.append("strongly_inconsistent_headers")
    return reasons


def record_navigation(visitor_id, now):
    with navigation_lock:
        timestamps = navigation_history.setdefault(visitor_id, [])
        timestamps.append(now)
        cutoff = now - 10.0
        timestamps[:] = [stamp for stamp in timestamps if stamp >= cutoff]
        recent_2 = sum(stamp >= now - 2.0 for stamp in timestamps)
        if recent_2 >= 20:
            return 100, ["high_navigation_frequency"]
        if len(timestamps) >= 10:
            return 30, ["repeated_scraping_pattern"]
    return 0, []


def combine_bot_score(signals):
    for signal in signals:
        if signal["score"] == 100:
            return 100, [signal["reason"]]
    score = sum(signal["score"] for signal in signals)
    reasons = [signal["reason"] for signal in signals if signal["score"] > 0]
    return max(0, min(100, score)), reasons


def calculate_initial_bot_score(headers, visitor_id):
    user_agent = headers.get("User-Agent", "")
    score, reasons = detect_explicit_bot(user_agent)
    if score == 100:
        return score, "; ".join(reasons)

    combined = []
    if score:
        combined.append({"score": score, "reason": reasons[0]})
    combined.extend(
        {"score": 15, "reason": reason}
        for reason in detect_header_consistency(headers)
    )
    nav_score, nav_reasons = record_navigation(visitor_id, time.monotonic())
    combined.extend(
        {"score": nav_score, "reason": reason}
        for reason in nav_reasons
    )
    final_score, final_reasons = combine_bot_score(combined)
    return final_score, "; ".join(final_reasons)


# ============================================================
# BROWSER AND OPERATING SYSTEM IDENTIFICATION
# ============================================================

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


def is_page_request(path):
    if path.startswith("/api/"):
        return False

    static_extensions = {
        ".css", ".js", ".mjs", ".json", ".xml", ".txt", ".ico",
        ".png", ".jpg", ".jpeg", ".gif", ".svg", ".webp", ".avif",
        ".woff", ".woff2", ".ttf", ".otf", ".eot", ".mp4", ".webm",
        ".mp3", ".pdf", ".zip", ".map"
    }
    return os.path.splitext(path)[1].lower() not in static_extensions


# ============================================================
# HTTP REQUEST HANDLER
# ============================================================

class MyHandler(http.server.SimpleHTTPRequestHandler):

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=WEB_ROOT, **kwargs)

    # Print every incoming request and its response status.
    def log_message(self, format, *args):
        print(
            "[HTTP]",
            self.address_string(),
            "-",
            format % args,
            flush=True
        )

    def get_visitor_id(self):
        cookies = SimpleCookie()
        cookies.load(self.headers.get("Cookie", ""))

        visitor_id = cookies.get("visitor_id")
        if visitor_id and len(visitor_id.value) == 32 and all(
            character in "0123456789abcdefABCDEF"
            for character in visitor_id.value
        ):
            return visitor_id.value, False

        return uuid.uuid4().hex, True

    # Clean URLs: automatically append .html.
    def translate_path(self, path):
        path = super().translate_path(path)

        if not os.path.exists(path):
            if os.path.isfile(path + ".html"):
                path += ".html"

        return path

    def serve_d1_visitor_stats(self):
        return serve_d1_stats(self, CLOUDFLARE_STATS_URL)

    def serve_d1_language_stats(self):
        return serve_d1_stats(self, CLOUDFLARE_LANGUAGE_STATS_URL)

    def serve_d1_visitor_globe(self):
        return serve_d1_stats(self, CLOUDFLARE_GLOBE_URL)

    def serve_d1_bot_score_stats(self):
        return serve_d1_stats(self, CLOUDFLARE_BOT_SCORE_STATS_URL)

    # --------------------------------------------------------
    # GET REQUESTS
    # --------------------------------------------------------

    def do_GET(self):

        print(
            "[REQUEST RECEIVED]",
            self.client_address[0],
            self.path,
            flush=True
        )

        # Handle statistics requests separately.
        # These requests must not count as website visits.
        stats_path = urlsplit(self.path).path
        if stats_path == "/api/visitor-stats":
            self.serve_d1_visitor_stats()
            return
        if stats_path == "/api/language-stats":
            self.serve_d1_language_stats()
            return
        if stats_path == "/api/visitor-globe":
            self.serve_d1_visitor_globe()
            return
        if stats_path == "/api/bot-score-stats":
            self.serve_d1_bot_score_stats()
            return
        if stats_path == "/api/geolocation":
            self.send_json(405, {"error": "Use POST."})
            return

        # Visitor tracking must never prevent HTML pages
        # from being served if something goes wrong.
        try:
            self.visitor_id, self.new_visitor = self.get_visitor_id()
            page_path = urlsplit(self.path).path

            if is_page_request(page_path):
                ua = self.headers.get("User-Agent", "Unknown")
                bot_score, detection_reasons = calculate_initial_bot_score(
                    self.headers, self.visitor_id
                )

                browser, version, os_name, architecture = (
                    identify_browser(ua)
                )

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
                    "language": self.headers.get(
                        "Accept-Language", "Unknown"
                    ),
                    "referer": self.headers.get("Referer", "Direct"),
                    "page": page_path,
                    "date": current_time(),
                    "location": None,
                    "geolocation": None,
                    "geo_accuracy": None,
                    "platform": "local",
                    "bot_score": bot_score,
                    "detection_reasons": detection_reasons
                }

                result = save_to_d1(visitor)
                visits = result.get("visits", 1) if result else 1
                if type(visits) is not int or visits < 1:
                    visits = 1

                try:
                    save_visitor_locally(visitor, visits)
                except Exception as error:
                    print("[LOCAL JSON SAVE ERROR]", repr(error))
                    traceback.print_exc()

                if result and result.get("inserted"):
                    with data_lock:
                        with open(DATA_FILE, "a", encoding="utf-8") as file:
                            file.write("\n")
                            file.write("=" * 55 + "\n")
                            file.write("NEW VISITOR\n")
                            file.write("=" * 55 + "\n")

                            for key, value in visitor.items():
                                file.write(
                                    f"{key.replace('_', ' ').title()}: "
                                    f"{value}\n"
                                )
                            file.write("=" * 55 + "\n")

                if result and result.get("inserted"):
                    print(
                        "New visitor:",
                        browser,
                        "-",
                        self.client_address[0],
                        flush=True
                    )

        except Exception as error:
            print("\n[VISITOR TRACKING ERROR]", repr(error))
            traceback.print_exc()

        # Always attempt to serve the requested page.
        super().do_GET()

    def send_json(self, status, payload):
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header(
            "Content-Type",
            "application/json; charset=utf-8"
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        request_path = urlsplit(self.path).path
        if request_path == "/api/bot-detection":
            origin = urlsplit(self.headers.get("Origin", ""))
            host = self.headers.get("Host", "").lower()
            if origin.scheme != "http" or origin.netloc.lower() != host:
                self.send_json(403, {"error": "Same-origin requests only."})
                return
            try:
                content_length = int(self.headers.get("Content-Length", "0"))
                body = json.loads(self.rfile.read(content_length).decode("utf-8"))
            except (ValueError, UnicodeDecodeError, json.JSONDecodeError):
                self.send_json(400, {"error": "Invalid JSON."})
                return
            cookies = SimpleCookie()
            cookies.load(self.headers.get("Cookie", ""))
            if "visitor_id" not in cookies:
                self.send_json(401, {"error": "Visitor cookie is missing."})
                return
            visitor_id = cookies["visitor_id"].value
            webdriver = body.get("webdriver") is True
            javascript_confirmed = body.get("javascript_confirmed") is True
            score = 100 if webdriver else 0
            reasons = ["webdriver=true"] if webdriver else []
            if javascript_confirmed and not webdriver:
                score = 0
            # Preserve the page-navigation and UA signals already calculated
            # for this record; the browser report only adds webdriver evidence.
            try:
                update_bot_in_json(visitor_id, score, "; ".join(reasons))
            except Exception as error:
                print("[LOCAL JSON BOT UPDATE ERROR]", repr(error))
            try:
                update_bot_in_d1(
                    visitor_id,
                    score,
                    "; ".join(reasons),
                    webdriver=webdriver,
                    javascript_confirmed=javascript_confirmed
                )
            except Exception as error:
                print("[D1 BOT UPDATE ERROR]", repr(error))
                self.send_json(502, {"error": "Bot signal could not be saved to D1."})
                return
            self.send_json(200, {"success": True, "bot_score": score})
            return

        if request_path != "/api/geolocation":
            self.send_json(404, {"error": "Not found."})
            return

        origin = urlsplit(self.headers.get("Origin", ""))
        host = self.headers.get("Host", "").lower()
        if (
            origin.scheme != "http" or
            origin.netloc.lower() != host or
            origin.path
        ):
            self.send_json(403, {"error": "Same-origin requests only."})
            return

        content_type = self.headers.get("Content-Type", "")
        if content_type.split(";", 1)[0].strip().lower() != "application/json":
            self.send_json(415, {"error": "Use application/json."})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self.send_json(400, {"error": "Invalid Content-Length."})
            return

        if content_length <= 0 or content_length > 4096:
            self.send_json(400, {"error": "Invalid request size."})
            return

        try:
            body = json.loads(self.rfile.read(content_length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self.send_json(400, {"error": "Invalid JSON."})
            return

        if (
            not isinstance(body, dict) or
            not isinstance(body.get("geolocation"), dict)
        ):
            self.send_json(400, {"error": "Invalid geolocation data."})
            return

        requested_geolocation = body["geolocation"]
        latitude = requested_geolocation.get("latitude")
        longitude = requested_geolocation.get("longitude")
        geo_accuracy = body.get(
            "geo_accuracy",
            requested_geolocation.get("accuracy")
        )

        if (
            type(latitude) not in (int, float) or
            not math.isfinite(latitude) or
            not -90 <= latitude <= 90 or
            type(longitude) not in (int, float) or
            not math.isfinite(longitude) or
            not -180 <= longitude <= 180 or
            type(geo_accuracy) not in (int, float) or
            not math.isfinite(geo_accuracy) or
            geo_accuracy < 0
        ):
            self.send_json(400, {"error": "Invalid geolocation coordinates."})
            return

        cookies = SimpleCookie()
        cookies.load(self.headers.get("Cookie", ""))
        if "visitor_id" not in cookies:
            self.send_json(401, {"error": "Visitor cookie is missing."})
            return

        visitor_id = cookies["visitor_id"].value
        geolocation = {
            "latitude": latitude,
            "longitude": longitude
        }

        try:
            if not update_geolocation_in_json(
                visitor_id,
                geolocation,
                geo_accuracy
            ):
                self.send_json(404, {"error": "Visitor record was not found."})
                return
        except Exception as error:
            print("[LOCAL JSON GEOLOCATION UPDATE ERROR]", repr(error))
            self.send_json(500, {
                "error": "Unable to save geolocation locally."
            })
            return

        try:
            update_geolocation_in_d1(
                visitor_id,
                geolocation,
                geo_accuracy
            )
        except Exception as error:
            print("[D1 GEOLOCATION UPDATE ERROR]", repr(error))
            self.send_json(502, {
                "error": "Geolocation was saved locally but could not be saved to D1."
            })
            return

        self.send_json(200, {"success": True})

    # --------------------------------------------------------
    # RESPONSE HEADERS
    # --------------------------------------------------------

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


# ============================================================
# CLOUDFLARE D1 STATISTICS PROXY
# ============================================================

def serve_d1_stats(self, stats_url):
    """Proxy a statistics endpoint backed by Cloudflare D1."""

    if not stats_url:

        payload = json.dumps({
            "error": "Cloudflare statistics URL is not configured."
        }).encode("utf-8")

        self.send_response(503)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)
        return

    try:
        request = urllib.request.Request(
            stats_url,
            headers={
                "Accept": "application/json",
                "User-Agent": "MyWebsite-Visitor-Collector/1.0"
            },
            method="GET"
        )

        with urllib.request.urlopen(request, timeout=20) as response:
            payload = response.read()

        # Verify JSON before forwarding it.
        json.loads(payload.decode("utf-8"))

        self.send_response(200)
        self.send_header(
            "Content-Type",
            "application/json; charset=utf-8"
        )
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
        print("Requested URL:", stats_url)

        payload = json.dumps({
            "error": f"Cloudflare returned HTTP {error.code}.",
            "details": body
        }).encode("utf-8")

        self.send_response(502)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    except Exception as error:

        print("[STATS CONNECTION ERROR]", repr(error))
        traceback.print_exc()

        payload = json.dumps({
            "error": str(error)
        }).encode("utf-8")

        self.send_response(502)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


# ============================================================
# START SERVER
# ============================================================

# 0.0.0.0 means listen on ALL network interfaces.
# This includes localhost and your LAN connection.

HOST = "0.0.0.0"
PORT = 55555

if not os.path.isdir(WEB_ROOT):
    raise FileNotFoundError(
        f"Website folder does not exist: {WEB_ROOT}"
    )

server = http.server.ThreadingHTTPServer(
    (HOST, PORT),
    MyHandler
)

print("\n" + "=" * 55)
print("LOCAL WEBSITE SERVER STARTED")
print("=" * 55)
print("Listening address:", server.server_address)
print("Local URL: http://127.0.0.1:55555")
print("LAN URL:   http://192.168.1.208:55555")
print("Website folder:", WEB_ROOT)
print("Visitor log:", DATA_FILE)
print("Visitor JSON:", JSON_FILE)
print(
    "Cloudflare D1 writes:",
    "Configured" if CLOUDFLARE_URL and CLOUDFLARE_TOKEN
    else "Not configured"
)
print("Cloudflare D1 statistics:", CLOUDFLARE_STATS_URL)
print("=" * 55)
print("Waiting for incoming requests...\n", flush=True)

try:
    server.serve_forever()

except KeyboardInterrupt:
    print("\nServer shutdown requested.")

finally:
    server.server_close()
    print("Server stopped.")
