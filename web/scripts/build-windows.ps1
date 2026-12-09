# Builds the Hello Music Windows installer (NSIS) with Tauri.
#
# Usage, from the repo root:  powershell -File web\scripts\build-windows.ps1
# Output: <TargetDir>\release\bundle\nsis\Hello Music_<version>_x64-setup.exe
#
# Needs Node 22+, Rust (stable-x86_64-pc-windows-gnu) with tauri-cli, and the
# Android NDK's LLVM tools. This machine has no MSVC or MinGW toolchain, so the
# NDK's clang, llvm-dlltool, llvm-windres and ld.lld stand in for them:
#  - GNU ld from Rust's self-contained toolchain produces a Tauri build script
#    that crashes (0xc0000005), so everything links with ld.lld through
#    lldwrap.exe, which adds crt2.o or dllcrt2.o (and the DLL entry point).
#  - The target dir must have no spaces in its path (dlltool).
param(
  [string]$Ndk = "$env:LOCALAPPDATA\Android\Sdk\ndk\27.0.12077973",
  [string]$TargetDir = 'C:\hmbuild\target',
  [string]$ToolDir = "$env:TEMP\hellomusic-toolbin"
)
$ErrorActionPreference = 'Stop'
$root = Resolve-Path "$PSScriptRoot\..\.."
$llvm = "$Ndk\toolchains\llvm\prebuilt\windows-x86_64\bin"
$gnu = "$env:USERPROFILE\.rustup\toolchains\stable-x86_64-pc-windows-gnu\lib\rustlib\x86_64-pc-windows-gnu"
$crt = "$gnu\lib\self-contained"
$env:PATH = "$env:USERPROFILE\.cargo\bin;$gnu\bin\self-contained;$env:PATH"

# LLVM tools pick their mode from their file name.
New-Item -ItemType Directory -Force $ToolDir | Out-Null
Copy-Item "$llvm\llvm-dlltool.exe" "$ToolDir\dlltool.exe" -Force
Copy-Item "$llvm\llvm-windres.exe" "$ToolDir\windres.exe" -Force
Copy-Item "$llvm\llvm-windres.exe" "$ToolDir\x86_64-w64-mingw32-windres.exe" -Force

# lldwrap: ld.lld plus the right MinGW CRT object.
$wrap = "$ToolDir\lldwrap"
New-Item -ItemType Directory -Force "$wrap\src" | Out-Null
Set-Content "$wrap\Cargo.toml" "[package]`nname='lldwrap'`nversion='0.1.0'`nedition='2021'`n" -Encoding ascii
@'
use std::process::{exit, Command};
fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let mut shared = args.iter().any(|a| a == "-shared");
    for a in &args {
        if let Some(p) = a.strip_prefix('@') {
            if let Ok(s) = std::fs::read_to_string(p) {
                if s.lines().any(|l| l.trim().trim_matches('"') == "-shared") { shared = true; }
            }
        }
    }
    let crt = std::env::var("HM_CRTDIR").expect("HM_CRTDIR");
    let mut cmd = Command::new(std::env::var("HM_LLD").expect("HM_LLD"));
    cmd.args(&args);
    if shared { cmd.arg("--entry=DllMainCRTStartup"); }
    cmd.arg(format!("{crt}\\{}", if shared { "dllcrt2.o" } else { "crt2.o" }));
    exit(cmd.status().expect("run ld.lld").code().unwrap_or(1));
}
'@ | Set-Content "$wrap\src\main.rs" -Encoding ascii
Push-Location $wrap; cargo build --release -q; Pop-Location
Copy-Item "$wrap\target\release\lldwrap.exe" "$ToolDir\lldwrap.exe" -Force

# Frontend and the bundled Chrome extension. The installer needs the release
# server (for "Check for updates" and the update popup) and the party server
# (vite build requires it). Both are the same backend on Render.
$server = if ($env:HM_SERVER_URL) { $env:HM_SERVER_URL } else { 'https://hello-music-server.onrender.com' }
$env:VITE_PARTY_SERVER_URL = $server
$env:VITE_UPDATE_SERVER_URL = $server
npx -y pnpm@12.11.2 --dir "$root\web" install
npx -y pnpm@12.11.2 --dir "$root\web\app" build
npx -y pnpm@12.11.2 --dir "$root\web\extension" build
Copy-Item "$root\web\extension\.output\chrome-mv3\*" "$root\web\src-tauri\resources\chrome-extension" -Recurse -Force

$env:PATH = "$ToolDir;$env:PATH;$llvm"
$env:CARGO_TARGET_DIR = $TargetDir
$env:CC_x86_64_pc_windows_gnu = "$llvm\clang.exe"
$env:HM_LLD = "$llvm\ld.lld.exe"
$env:HM_CRTDIR = $crt
$env:RUSTFLAGS = "-C linker-flavor=ld.lld -C linker=$ToolDir\lldwrap.exe -C link-arg=-L$crt"
Push-Location "$root\web\src-tauri"
try {
  # The sidecar native host first, so the installer ships the release build.
  cargo build --release --bin hellomusic-native-host
  Copy-Item "$TargetDir\release\hellomusic-native-host.exe" 'binaries\hellomusic-native-host-x86_64-pc-windows-gnu.exe' -Force
  cargo tauri build --bundles nsis
} finally { Pop-Location }
