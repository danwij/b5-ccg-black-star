//! The computer players: option ranking, turn planning and their settings, on the rules engine
//! `b5-kernel`. Also the resident match host that runs them for `engine-service` and the servers.

#![forbid(unsafe_code)]

pub mod agent;
pub mod match_host;
pub mod planner;
pub mod planner_agent;
pub mod service;
