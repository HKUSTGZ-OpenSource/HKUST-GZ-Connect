//! Production-engine building blocks.
//!
//! Protocol observation and compatibility probes live outside this module.
//! Runtime concerns are split by responsibility so a vendor protocol change
//! does not require modifying the local proxy or userspace TCP/IP stack.

// Cross-owner consumers enter through this façade. These are the same types and
// functions as the Gateway leaves; no wrapper or alternate runtime is created.
pub use crate::gateway_auth::AuthenticatedSessionId;
pub use crate::gateway_connector::GatewayConnectorGeneration;
pub use crate::gateway_http::{DEFAULT_TIMEOUT_SECONDS, GatewaySession, endpoint_url};
pub use crate::gateway_tls::GatewayTlsTrust;
pub(crate) use crate::gateway_tls::{client_config, client_config_builder};
pub use crate::modern::{
    MODERN_CONTROL_REQUEST_LEN, MODERN_TOKEN_LEN, parse_sha256_pin, probe_modern_empty_channels,
    probe_special_tls_contract, request_modern_token,
};

pub mod auth_control;
pub mod auth_lifecycle;
pub mod auth_transaction;
pub mod config_binding;
pub mod control;
pub mod control_mux;
pub mod data_plane;
pub mod destination_policy;
pub mod dns;
pub mod event;
pub mod ip_packet;
pub mod netstack;
pub mod provider;
pub mod provider_composition;
pub mod proxy;
pub mod session;
pub mod socks;
pub mod socks_auth;
