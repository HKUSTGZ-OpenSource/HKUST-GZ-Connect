"""One offline Markdown document derived from the same profile as the VPN."""
from hashlib import sha256
import json
import re
from urllib.parse import urlsplit

from package_contract import ANDROID, CATALOG, ROOT, require

NAME = "network-integration.md"
TEMPLATE = ANDROID / NAME
SCHOOL = CATALOG.with_name("school-profile.json")
MANIFEST = CATALOG.parents[1] / "manifest.json"


def checked(path, record):
    data = path.read_bytes()
    require(record["path"] == path.relative_to(ROOT / "desktop").as_posix()
            and record["sha256"] == sha256(data).hexdigest(), "guide profile mismatch")
    doc = json.loads(data)
    require(doc["schemaVersion"] == 1, "unsupported guide input")
    return doc


def host(name):
    require(isinstance(name, str) and 0 < len(name) <= 253 and "." in name
            and all(re.fullmatch("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label)
                    for label in name.split(".")), "invalid public domain")
    return name


def label(value):
    require(isinstance(value, str) and 0 < len(value) <= 128 and value.isprintable()
            and not any(ch in value for ch in "<>[]\\") and "://" not in value, "unsafe service label")
    return value


def directory(school, catalog):
    entries = catalog["resources"]
    require(1 <= len(entries) <= 128, "invalid guide service count")
    lines = ["## 公开服务目录 / Public services", "",
             "DIRECT · 直连 / Direct", "", "CAMPUS · 校内 / Campus VPN", ""]
    routes = {}
    for item in entries:
        url = urlsplit(item["url"])
        name = host(url.hostname)
        require(url.scheme == "https" and url.netloc == name, "invalid service URL")
        route = item["route"]
        require(route in ("direct", "campus") and routes.setdefault(name, route) == route,
                "unknown or conflicting service route")
        names = item["localizedName"]
        lines.append(f'- {label(names["zh"])} / {label(names["en"])} · {name} · {route.upper()}')
    for key, heading in [("directPartnerDomains", "直连例外 / Direct exceptions"),
                         ("campusDomains", "校园域名 / Campus domains")]:
        domains = school["browser"][key]
        require(isinstance(domains, list) and domains, "missing public domain rules")
        lines += ["", "## " + heading, ""]
        lines += ["- " + host(domain) for domain in domains]
    return "\n".join(lines) + "\n"


def document():
    manifest = json.loads(MANIFEST.read_bytes())
    require(manifest["schemaVersion"] == 1, "invalid profile manifest")
    profile, = [v for v in manifest["profiles"] if v["profileId"] == "hkustgz"]
    school = checked(SCHOOL, profile["document"])
    require(school["profileId"] == profile["profileId"] and school["evidenceClass"] == "builtin-reviewed",
            "unexpected guide authority")
    catalog, = [v for v in profile["assets"] if v["kind"] == "builtin-resources"
                and v["key"] == school["browser"]["builtinResourcesRef"]]
    body = TEMPLATE.read_text(encoding="utf-8").rstrip()
    data = (body + "\n\n" + directory(school, checked(CATALOG, catalog))).encode("utf-8")
    require(data.startswith(b"# ") and len(data) <= 64 * 1024, "invalid guide size or title")
    return data
