use std::{env, fs, path::PathBuf};

fn main() {
    println!("cargo:rerun-if-env-changed=SETUP_MSI");
    println!("cargo:rerun-if-changed=setup.rc");
    println!("cargo:rerun-if-changed=setup.manifest");

    // Checks and tests build without an MSI. That exe shows the failure screen.
    let msi = env::var_os("SETUP_MSI")
        .map(PathBuf::from)
        .unwrap_or_else(|| {
            let empty = PathBuf::from(env::var_os("OUT_DIR").unwrap()).join("empty.msi");
            fs::write(&empty, []).unwrap();
            empty
        });
    let msi = fs::canonicalize(&msi).unwrap_or_else(|e| panic!("SETUP_MSI {}: {e}", msi.display()));
    println!("cargo:rerun-if-changed={}", msi.display());
    println!("cargo:rustc-env=SETUP_MSI_PATH={}", msi.display());

    if env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc") {
        embed_resource::compile("setup.rc", embed_resource::NONE)
            .manifest_required()
            .unwrap();
    }
}
