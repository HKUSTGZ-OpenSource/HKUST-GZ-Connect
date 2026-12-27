//! The APK and desktop use the same reviewed, byte-bound deployment.
//! No mutable profile path, URL or routing rules cross the Android pipe.
use crate::wire::{Failure, Result};
use ec_compat::engine::config_binding::ExpectedConfigBinding;
use ec_compat::engine::dns::select_vpn_dns_servers;
use ec_compat::engine::proxy::validate_domain;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{collections::HashMap, net::Ipv4Addr};
use url::Url;

const MANIFEST: &[u8] = include_bytes!("../../../desktop/assets/profiles/manifest.json");
const SCHOOL: &[u8] =
    include_bytes!("../../../desktop/assets/profiles/hkustgz/school-profile.json");
const RESOURCES: &[u8] =
    include_bytes!("../../../desktop/assets/profiles/hkustgz/builtin-resources.json");
const ENGINE: &[u8] = include_bytes!("../../../desktop/assets/profiles/hkustgz/engine-config.json");

pub struct Profile {
    pub binding: ExpectedConfigBinding,
    pub config: Value,
    pub dns: Vec<Ipv4Addr>,
    pub routes: Routes,
}

pub struct Routes {
    exact: HashMap<String, bool>,
    direct: Vec<String>,
    campus: Vec<String>,
}

fn checked_asset(bytes: &[u8], entry: &Value) -> Result<Value> {
    if entry["sha256"] != hex::encode(Sha256::digest(bytes)) {
        return Err(Failure::Engine);
    }
    serde_json::from_slice(bytes).map_err(|_| Failure::Engine)
}

fn array(value: &Value) -> Result<&[Value]> {
    value
        .as_array()
        .filter(|v| !v.is_empty())
        .map(Vec::as_slice)
        .ok_or(Failure::Engine)
}

fn text(value: &Value) -> Result<&str> {
    value
        .as_str()
        .filter(|v| !v.is_empty())
        .ok_or(Failure::Engine)
}

impl Profile {
    pub fn load() -> Result<Self> {
        let manifest: Value = serde_json::from_slice(MANIFEST).map_err(|_| Failure::Engine)?;
        let row = array(&manifest["profiles"])?
            .iter()
            .find(|v| v["profileId"] == "hkustgz")
            .ok_or(Failure::Engine)?;
        let school = checked_asset(SCHOOL, &row["document"])?;
        let assets = array(&row["assets"])?;
        let asset = |key: &Value, kind: &str| {
            assets
                .iter()
                .find(|v| v["key"] == *key && v["kind"] == kind)
                .ok_or(Failure::Engine)
        };
        let gateway = &school["gateway"];
        let browser = &school["browser"];
        let engine = asset(&gateway["engineConfigRef"], "engine-config")?;
        let config = checked_asset(ENGINE, engine)?;
        let resources = checked_asset(
            RESOURCES,
            asset(&browser["builtinResourcesRef"], "builtin-resources")?,
        )?;
        if manifest["schemaVersion"] != 1
            || school["schemaVersion"] != 1
            || resources["schemaVersion"] != 1
            || school["profileId"] != row["profileId"]
            || school["evidenceClass"] != "builtin-reviewed"
            || config["base_url"] != gateway["origin"]
            || config["gateway_connector"]["reviewed_private_gateway_allowed"]
                != school["policy"]["reviewedPrivateGatewayAllowed"]
            || config["proxy"]["allow_system_dns_fallback"] != false
            || config["proxy"]["vpn_dns_servers"] != school["policy"]["reviewedDnsFallback"]
        {
            return Err(Failure::Engine);
        }
        let binding = ExpectedConfigBinding::new(
            text(&engine["sha256"])?,
            text(&gateway["origin"])?,
            text(&row["profileId"])?,
            school["profileRevision"].as_u64().ok_or(Failure::Engine)?,
            text(&gateway["protocolFamily"])?,
        )
        .map_err(|_| Failure::Engine)?;
        let dns = array(&config["proxy"]["vpn_dns_servers"])?
            .iter()
            .map(|v| text(v)?.parse().map_err(|_| Failure::Engine))
            .collect::<Result<Vec<Ipv4Addr>>>()?;
        select_vpn_dns_servers(&[], &dns)
            .map_err(|_| Failure::Engine)?
            .ok_or(Failure::Engine)?;
        Ok(Self {
            binding,
            config,
            dns,
            routes: Routes::new(browser, &resources)?,
        })
    }
}

impl Routes {
    fn new(browser: &Value, resources: &Value) -> Result<Self> {
        let domains = |v: &Value| {
            array(v)?
                .iter()
                .map(|v| {
                    let name = text(v)?;
                    validate_domain(name).map_err(|_| Failure::Engine)?;
                    Ok(name.to_ascii_lowercase())
                })
                .collect::<Result<Vec<_>>>()
        };
        let mut exact = HashMap::new();
        for resource in array(&resources["resources"])? {
            let url = Url::parse(text(&resource["url"])?).map_err(|_| Failure::Engine)?;
            if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
                return Err(Failure::Engine);
            }
            let host = url.domain().ok_or(Failure::Engine)?;
            validate_domain(host).map_err(|_| Failure::Engine)?;
            let campus = match text(&resource["route"])? {
                "campus" => true,
                "direct" => false,
                _ => return Err(Failure::Engine),
            };
            if exact
                .insert(host.to_owned(), campus)
                .is_some_and(|old| old != campus)
            {
                return Err(Failure::Engine);
            }
        }
        Ok(Self {
            exact,
            direct: domains(&browser["directPartnerDomains"])?,
            campus: domains(&browser["campusDomains"])?,
        })
    }

    // The DNS parser supplies canonical lower-case labels, without a trailing dot.
    pub fn campus(&self, name: &str) -> bool {
        let matches = |suffix: &String| {
            name == suffix
                || name
                    .strip_suffix(suffix)
                    .is_some_and(|prefix| prefix.ends_with('.'))
        };
        self.exact
            .get(name)
            .copied()
            .unwrap_or_else(|| !self.direct.iter().any(matches) && self.campus.iter().any(matches))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_reviewed_resource_and_direct_exception_is_preserved() {
        let routes = Profile::load().unwrap().routes;
        let resources: Value = serde_json::from_slice(RESOURCES).unwrap();
        for resource in resources["resources"].as_array().unwrap() {
            let url = Url::parse(resource["url"].as_str().unwrap()).unwrap();
            assert_eq!(
                routes.campus(url.domain().unwrap()),
                resource["route"] == "campus"
            );
        }
        for direct in [
            "sso.hkust-gz.edu.cn",
            "sub.gzcas.hkust-gz.edu.cn",
            "nothkust-gz.edu.cn",
            "hkust.edu.hk.example",
            "public.example",
        ] {
            assert!(!routes.campus(direct));
        }
        for campus in ["hkust.edu.hk", "a.hkust.edu.hk", "new.hkust-gz.edu.cn"] {
            assert!(routes.campus(campus));
        }
    }

    #[test]
    fn wrong_digest_unknown_routes_and_conflicts_are_rejected() {
        use serde_json::json;
        assert!(checked_asset(ENGINE, &json!({"sha256":"wrong"})).is_err());
        let browser =
            json!({"campusDomains":["example.edu"], "directPartnerDomains":["login.example.edu"]});
        for route in ["direct", "unknown"] {
            let resources = json!({"resources":[
                {"url":"https://a.example.edu/", "route":"campus"},
                {"url":"https://a.example.edu/b","route":route}
            ]});
            assert!(Routes::new(&browser, &resources).is_err());
        }
    }
}
