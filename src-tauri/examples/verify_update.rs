// Release preparation: verifies only public artifacts; never reads the signing secret.
use base64::Engine;
use minisign_verify::{PublicKey, Signature};
use std::{error::Error, path::Path};
fn main() -> Result<(), Box<dyn Error>> {
    let directory = std::env::args()
        .nth(1)
        .ok_or("Pass the artifact directory")?;
    let config: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))?;
    let decode = |s: &str| -> Result<String, Box<dyn Error>> {
        Ok(String::from_utf8(
            base64::engine::general_purpose::STANDARD.decode(s.trim())?,
        )?)
    };
    let key = PublicKey::decode(&decode(
        config["plugins"]["updater"]["pubkey"]
            .as_str()
            .ok_or("Missing public key")?,
    )?)?;
    let version = config["version"].as_str().ok_or("Missing version")?;
    let mut count = 0;
    for entry in std::fs::read_dir(directory)? {
        let file = entry?.path();
        if file.extension().is_none_or(|s| s != "sig") {
            continue;
        }
        let signature = Signature::decode(&decode(&std::fs::read_to_string(&file)?)?)?;
        let artifact = Path::new(
            file.to_str()
                .ok_or("Invalid path")?
                .strip_suffix(".sig")
                .ok_or("Invalid signature path")?,
        );
        let bytes = std::fs::read(artifact)?;
        key.verify(&bytes, &signature, true)?;
        let marker = format!("version:{version}");
        if !signature
            .trusted_comment()
            .split_whitespace()
            .any(|s| s == marker)
        {
            return Err("Signed version mismatch".into());
        }
        let mut modified = bytes.clone();
        modified[0] ^= 1;
        if key.verify(&modified, &signature, true).is_ok() {
            return Err("Modified artifact was accepted".into());
        }
        count += 1;
    }
    if count == 0 {
        return Err("No signed artifacts found".into());
    }
    println!("Verified {count} artifact(s), signed version {version}; modified bytes rejected.");
    Ok(())
}
