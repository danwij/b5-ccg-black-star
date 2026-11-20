use std::{env, path::PathBuf, process::Command};

fn main() {
    println!("cargo:rerun-if-changed=node.def");
    if env::var_os("CARGO_FEATURE_NODE").is_none() {
        return;
    }
    let target = env::var("TARGET").expect("Cargo target");
    println!("cargo:rerun-if-env-changed=LIB");
    if target == "x86_64-pc-windows-msvc" {
        let out = PathBuf::from(env::var_os("OUT_DIR").expect("Cargo output directory"));
        let lib = out.join("node.lib");
        let status = Command::new("lib.exe")
            .args(["/nologo", "/def:node.def", "/machine:x64"])
            .arg(format!("/out:{}", lib.display()))
            .status()
            .expect("load the Visual Studio x64 developer environment before building");
        assert!(status.success(), "could not create Node-API import library");
        println!("cargo:rustc-link-search=native={}", out.display());
        println!("cargo:rustc-link-lib=dylib=node");
    } else if target.contains("apple-darwin") {
        println!("cargo:rustc-cdylib-link-arg=-Wl,-undefined,dynamic_lookup");
    } else if !target.contains("linux") {
        panic!("unsupported Node-API build target: {target}");
    }
}
